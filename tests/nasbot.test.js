'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const BOT = require('../nasbot.js');
const DATEN = require('../daten.js');
const { backtest } = require('../backtest.js');
const { adresse, holen } = require('../kurse_holen.js');

const beispiel = DATEN.beispielKurse(500, 7);

// ---------- Daten ----------

test('CSV von Alpha Vantage wird gelesen, sortiert und Fehler fliegen raus', () => {
  const csv = 'timestamp,open,high,low,close,volume\n' +
    '2026-12-11,633.6,645.3,631.7,640.6,100\n' +
    '2026-12-10,630,640,628,635,100\n' +
    'kaputt,1,1,1,1,1\n' +
    '2026-12-09,0,640,628,635,100\n';
  const b = BOT.saeubern(DATEN.leseCSV(csv));
  assert.deepEqual(b.map((k) => k.t), ['2026-12-10', '2026-12-11']);
  assert.equal(b[1].c, 640.6);
});

test('CSV ohne Pflichtspalten wird abgelehnt', () => {
  assert.throws(() => DATEN.leseCSV('datum,preis\n2026-12-10,5\n'), /Spalten/);
});

test('Doppelte Tage zählen nur einmal', () => {
  const k = { t: '2026-12-10', o: 1, h: 2, l: 0.5, c: 1.5 };
  assert.equal(BOT.saeubern([k, { ...k, c: 1.8 }]).length, 1);
});

test('Beispieldaten sind bei gleichem Startwert immer gleich', () => {
  assert.deepEqual(DATEN.beispielKurse(50, 3), DATEN.beispielKurse(50, 3));
  assert.notDeepEqual(DATEN.beispielKurse(50, 3), DATEN.beispielKurse(50, 4));
});

// ---------- Indikatoren ----------

function reihe(schluesse) {
  return schluesse.map((c, i) => ({ t: 'x' + i, o: c, h: c + 1, l: c - 1, c }));
}

test('EMA einer konstanten Reihe ist die Konstante', () => {
  const ind = BOT.indikatoren(reihe(Array(80).fill(100)));
  assert.equal(ind.emaK[79], 100);
  assert.equal(ind.emaL[79], 100);
});

test('RSI: nur steigende Kurse ergeben 100, nur fallende 0', () => {
  const hoch = BOT.indikatoren(reihe(Array.from({ length: 30 }, (_, i) => 100 + i)));
  const runter = BOT.indikatoren(reihe(Array.from({ length: 30 }, (_, i) => 100 - i)));
  assert.equal(hoch.rsi[29], 100);
  assert.equal(runter.rsi[29], 0);
});

test('Long-Signal nur bei Aufwärtstrend, passendem RSI und Ausbruch', () => {
  const b = BOT.saeubern(beispiel);
  const ind = BOT.indikatoren(b);
  let signale = 0;
  for (let i = BOT.WARMUP; i < b.length; i++) {
    const bw = BOT.bewerte(b, ind, i);
    if (!bw.long) continue;
    signale++;
    assert.ok(bw.emaK > bw.emaL);
    assert.ok(bw.rsi >= 55 && bw.rsi <= 75);
    assert.ok(b[i].c > bw.hoch);
  }
  assert.ok(signale > 0);
});

// ---------- Regeln ----------

test('Ohne genug Vorlauf handelt der Bot nicht', () => {
  const { bilanz } = backtest(beispiel.slice(0, BOT.WARMUP));
  assert.equal(bilanz, null);
});

test('Risiko: Kein Stop-Verlust ist größer als 1 % vom Konto (plus Gebühren)', () => {
  const { trades } = backtest(beispiel);
  const stops = trades.filter((t) => t.grund === 'Stop');
  assert.ok(stops.length > 0, 'Beispieldaten sollten Stops enthalten');
  for (const t of stops) {
    // Beispieldaten haben keine Kurslücken, der Stop greift also genau
    assert.ok(t.ergebnis_pct >= -1.05, `Trade ${t.nr} verliert ${t.ergebnis_pct} %`);
  }
});

test('Kein Trade läuft länger als 10 Handelstage', () => {
  for (const t of backtest(beispiel).trades) assert.ok(t.kerzen <= BOT.CFG.maxHaltetage);
});

test('Kein Blick in die Zukunft: Spätere Kurse ändern frühere Trades nicht', () => {
  const schnitt = 300;
  const vorher = backtest(beispiel).trades.filter((t) => t.ausstieg_t < beispiel[schnitt].t);
  // Alles ab dem Schnitt wird durch einen Absturz ersetzt
  const verfaelscht = beispiel.map((k, i) => (i < schnitt ? k : { ...k, o: k.o * 0.5, h: k.h * 0.5, l: k.l * 0.5, c: k.c * 0.5 }));
  const nachher = backtest(verfaelscht).trades.filter((t) => t.ausstieg_t < beispiel[schnitt].t);
  assert.deepEqual(nachher, vorher);
});

test('Einstieg immer zum Eröffnungskurs der nächsten Kerze', () => {
  const nachDatum = Object.fromEntries(beispiel.map((k) => [k.t, k]));
  for (const t of backtest(beispiel).trades) {
    assert.equal(t.einstieg, Math.round(nachDatum[t.einstieg_t].o * 100) / 100);
  }
});

test('Das Konto kommt nie unter null und die Bilanz geht auf', () => {
  const { bilanz, trades } = backtest(beispiel);
  assert.ok(bilanz.konto > 0);
  assert.equal(bilanz.trades, trades.length);
  assert.equal(bilanz.gewinner + bilanz.verlierer, trades.length);
});

// ---------- Kurse holen ----------

test('Ohne API-Schlüssel wird nichts abgefragt', async () => {
  await assert.rejects(holen('', 'QQQ', () => assert.fail('darf nicht abfragen')), /Schlüssel/);
});

test('Fehlermeldung von Alpha Vantage wird erkannt', async () => {
  const falsch = async () => ({ text: async () => '{"Note": "Limit erreicht"}' });
  await assert.rejects(holen('demo', 'QQQ', falsch), /keine Kurse/);
});

test('Abfrage-Adresse enthält Symbol und Schlüssel', () => {
  const u = new URL(adresse('abc', 'QQQ'));
  assert.equal(u.searchParams.get('symbol'), 'QQQ');
  assert.equal(u.searchParams.get('apikey'), 'abc');
  assert.equal(u.searchParams.get('datatype'), 'csv');
});
