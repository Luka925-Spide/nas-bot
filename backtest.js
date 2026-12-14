#!/usr/bin/env node
/* Backtest des NAS-Bots über alle Kerzen einer CSV-Datei.
   Aufruf:  node backtest.js                 (Beispieldaten)
            node backtest.js kurse.csv       (echte Tageskerzen)
            node backtest.js kurse.csv --trades   (zusätzlich jeden Trade) */
'use strict';
const fs = require('fs');
const BOT = require('./nasbot.js');
const DATEN = require('./daten.js');

function backtest(kerzen) {
  // Im Dashboard trennt der Bot Probelauf und Live-Betrieb.
  // Hier zählt alles als Probelauf: Live-Start weit in der Zukunft.
  const alterStart = BOT.CFG.liveStart;
  BOT.CFG.liveStart = '9999-12-31';
  try {
    const b = BOT.saeubern(kerzen);
    const erg = BOT.berechne(b);
    const bilanz = erg.probe_summary[0] || null;
    // Datum mit Jahr statt der kurzen Anzeige aus dem Dashboard
    if (bilanz) Object.assign(bilanz, { von: b[BOT.WARMUP].t, bis: b[b.length - 1].t });
    return { bilanz, trades: erg.probe_trades.slice().reverse() };
  } finally {
    BOT.CFG.liveStart = alterStart;
  }
}

function zahl(x, stellen) {
  return x == null ? 'n/a' : x.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
}

function main(argv) {
  const datei = argv.find((a) => !a.startsWith('--'));
  const kerzen = datei ? DATEN.leseCSV(fs.readFileSync(datei, 'utf8')) : DATEN.beispielKurse(500, 7);
  const { bilanz, trades } = backtest(kerzen);
  console.log(datei ? `Kurse aus ${datei}` : 'Erfundene Beispieldaten (nur zum Ausprobieren, keine echten Kurse)');
  if (!bilanz) {
    console.log(`Zu wenige Kerzen: Der Bot braucht mehr als ${BOT.WARMUP} Kerzen Vorlauf.`);
    return 1;
  }
  console.log(`Zeitraum:          ${bilanz.von} bis ${bilanz.bis}`);
  console.log(`Startkapital:      ${zahl(bilanz.startkapital, 0)} $ (Spielgeld)`);
  console.log(`Konto am Ende:     ${zahl(bilanz.konto, 2)} $ (${bilanz.gewinn_pct >= 0 ? '+' : ''}${zahl(bilanz.gewinn_pct, 2)} %)`);
  console.log(`Nasdaq im Vergleich: ${bilanz.markt_pct >= 0 ? '+' : ''}${zahl(bilanz.markt_pct, 2)} %`);
  console.log(`Trades:            ${bilanz.trades} (${bilanz.gewinner} Gewinner, ${bilanz.verlierer} Verlierer)`);
  console.log(`Trefferquote:      ${bilanz.trefferquote == null ? 'n/a' : bilanz.trefferquote + ' %'}`);
  console.log(`Profitfaktor:      ${zahl(bilanz.profitfaktor, 2)}`);
  console.log(`Max. Drawdown:     ${zahl(bilanz.max_dd_pct, 2)} %`);
  if (argv.includes('--trades')) {
    console.log('\nNr  Richtung  Einstieg       Ausstieg       Grund       Ergebnis');
    for (const t of trades) {
      console.log(`${String(t.nr).padEnd(3)} ${t.richtung.padEnd(9)} ${t.einstieg_t.padEnd(14)} ${t.ausstieg_t.padEnd(14)} ${t.grund.padEnd(11)} ${zahl(t.ergebnis, 2)} $`);
    }
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { backtest };
