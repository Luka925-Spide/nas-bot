/* NAS-Bot: Papertrading-Bot für den Nasdaq 100 (über den ETF QQQ).
   Feste Regeln, Kerze für Kerze, ohne Blick in die Zukunft:
   Was der Bot bei Kerze i entscheidet, hängt nur von Kerzen bis i ab,
   und ausgeführt wird erst zum Eröffnungskurs der nächsten Kerze. */
(function (root) {
  'use strict';

  var CFG = {
    startkapital: 140000,
    risiko: 0.01,          // höchstens 1 % vom Konto pro Trade
    stopATR: 1.5,          // Stop 1,5 ATR vom Einstieg
    zielATR: 3,            // Ziel 3 ATR vom Einstieg (Chance:Risiko 2:1)
    einstandATR: 1.5,      // ab +1,5 ATR Stop auf Einstand
    maxVerlusteTag: 2,
    maxTradesTag: 3,
    kosten: 0.0002,        // 0,02 % pro Seite für Spread und Gebühren
    emaKurz: 20,
    emaLang: 50,
    rsiLen: 14,
    atrLen: 14,
    atrSchnitt: 50,
    ausbruch: 3,           // Ausbruch über Hoch / unter Tief der letzten 3 Kerzen
    rsiLong: [55, 75],
    rsiShort: [25, 45],
    panik: 2,              // ATR über dem Doppelten des Schnitts: keine neuen Trades
    liveStart: '2026-12-01',
    maxHaltetage: 10,      // nur bei Tageskerzen
    schlussZeit: '15:00'   // ohne Folgekerze gilt eine Kerze ab 15:00 New York als letzte des Tages
  };
  var WARMUP = CFG.atrLen + CFG.atrSchnitt; // 64 Kerzen Vorlauf für alle Indikatoren

  /* ---------- Hilfen ---------- */
  function num(x) {
    var n = typeof x === 'number' ? x : parseFloat(String(x == null ? '' : x).replace(',', '.'));
    return isFinite(n) ? n : NaN;
  }
  function datum(t) { return t.slice(0, 10); }
  function zeit(t) { return t.length > 10 ? t.slice(11, 16) : ''; }
  function leer(n) { var a = []; for (var i = 0; i < n; i++) a.push(NaN); return a; }
  function runde(x, n) { var f = Math.pow(10, n == null ? 2 : n); return Math.round(x * f) / f; }

  var nf2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var nf1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var nf0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
  function usd(x) { return nf2.format(x) + ' $'; }
  function usd0(x) { return nf0.format(x) + ' $'; }
  function pct(x) { return (x > 0 ? '+' : '') + nf2.format(x * 100) + ' %'; }

  var fmtNY = null, fmtBerlinZeit = null, fmtBerlinTag = null;
  function teileNY(ms) {
    fmtNY = fmtNY || new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    var p = {};
    fmtNY.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    return Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute);
  }
  // "2026-12-01 10:00" (New Yorker Zeit) -> Millisekunden UTC
  function nyMs(t) {
    var Y = +t.slice(0, 4), M = +t.slice(5, 7), D = +t.slice(8, 10);
    var h = t.length > 10 ? +t.slice(11, 13) : 12, mi = t.length > 10 ? +t.slice(14, 16) : 0;
    var soll = Date.UTC(Y, M - 1, D, h, mi), g = soll + 5 * 3600000;
    for (var k = 0; k < 3; k++) g += soll - teileNY(g);
    return g;
  }
  // Anzeige in Berliner Zeit, z. B. "Di 01.12. 21:30"
  function wann(t, intraday) {
    var mitZeit = intraday && t.length > 10;
    var f = mitZeit
      ? (fmtBerlinZeit = fmtBerlinZeit || new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))
      : (fmtBerlinTag = fmtBerlinTag || new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit' }));
    var p = {};
    f.formatToParts(new Date(nyMs(mitZeit ? t : t.slice(0, 10) + ' 12:00'))).forEach(function (x) { p[x.type] = x.value; });
    var s = String(p.weekday || '').replace('.', '') + ' ' + p.day + '.' + p.month + '.';
    return mitZeit ? s + ' ' + p.hour + ':' + p.minute : s;
  }

  /* ---------- Daten säubern ---------- */
  function saeubern(rows) {
    var map = {};
    (rows || []).forEach(function (r) {
      if (!r) return;
      var t = String(r.t || r.zeit || r.id || '').replace('T', ' ').slice(0, 16);
      if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(t)) return;
      var o = num(r.o), h = num(r.h), l = num(r.l), c = num(r.c), v = num(r.v);
      if (!(o > 0 && h > 0 && l > 0 && c > 0) || h < l) return;
      map[t] = { t: t, o: o, h: Math.max(h, o, c), l: Math.min(l, o, c), c: c, v: isFinite(v) ? v : 0 };
    });
    return Object.keys(map).sort().map(function (k) { return map[k]; });
  }

  /* ---------- Indikatoren ---------- */
  function ema(w, n) {
    var out = leer(w.length), k = 2 / (n + 1), s = 0;
    for (var i = 0; i < w.length; i++) {
      if (i < n) { s += w[i]; if (i === n - 1) out[i] = s / n; }
      else out[i] = out[i - 1] + k * (w[i] - out[i - 1]);
    }
    return out;
  }
  function rsi(w, n) {
    var out = leer(w.length), g = 0, v = 0;
    for (var i = 1; i < w.length; i++) {
      var d = w[i] - w[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) {
        g += up; v += dn;
        if (i === n) { g /= n; v /= n; out[i] = v === 0 ? 100 : 100 - 100 / (1 + g / v); }
      } else {
        g = (g * (n - 1) + up) / n; v = (v * (n - 1) + dn) / n;
        out[i] = v === 0 ? 100 : 100 - 100 / (1 + g / v);
      }
    }
    return out;
  }
  function atr(b, n) {
    var out = leer(b.length), a = 0;
    for (var i = 1; i < b.length; i++) {
      var tr = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
      if (i <= n) { a += tr; if (i === n) { a /= n; out[i] = a; } }
      else { a = (a * (n - 1) + tr) / n; out[i] = a; }
    }
    return out;
  }
  function schnitt(w, n) {
    var out = leer(w.length), q = [], s = 0;
    for (var i = 0; i < w.length; i++) {
      if (!isFinite(w[i])) continue;
      q.push(w[i]); s += w[i];
      if (q.length > n) s -= q.shift();
      if (q.length === n) out[i] = s / n;
    }
    return out;
  }
  function indikatoren(b) {
    var c = b.map(function (k) { return k.c; });
    var a = atr(b, CFG.atrLen);
    return { emaK: ema(c, CFG.emaKurz), emaL: ema(c, CFG.emaLang), rsi: rsi(c, CFG.rsiLen), atr: a, atrS: schnitt(a, CFG.atrSchnitt) };
  }

  /* ---------- Bewertung einer Kerze (was die Agenten sehen) ---------- */
  function bewerte(b, ind, i) {
    var k = b[i], eK = ind.emaK[i], eL = ind.emaL[i], r = ind.rsi[i], a = ind.atr[i], aS = ind.atrS[i];
    var ok = i >= WARMUP && isFinite(eK) && isFinite(eL) && isFinite(r) && isFinite(a) && isFinite(aS);
    var hoch = -Infinity, tief = Infinity;
    for (var j = Math.max(0, i - CFG.ausbruch); j < i; j++) { hoch = Math.max(hoch, b[j].h); tief = Math.min(tief, b[j].l); }
    var trend = !ok ? 'unklar' : Math.abs(eK - eL) / eL < 0.0005 ? 'seit' : eK > eL ? 'auf' : 'ab';
    var mom = !ok ? 'unklar' : r > CFG.rsiLong[1] ? 'überkauft' : r < CFG.rsiShort[0] ? 'überverkauft'
      : r >= CFG.rsiLong[0] ? 'long' : r <= CFG.rsiShort[1] ? 'short' : 'neutral';
    var panik = ok && a > CFG.panik * aS;
    return {
      ok: ok, emaK: eK, emaL: eL, rsi: r, atr: a, atrS: aS, panik: panik, hoch: hoch, tief: tief, trend: trend, mom: mom,
      long: ok && !panik && trend === 'auf' && mom === 'long' && k.c > hoch,
      short: ok && !panik && trend === 'ab' && mom === 'short' && k.c < tief
    };
  }

  function istIntraday(b) {
    if (!b.length) return true; // Standard: Stundenkerzen
    var proTag = {};
    for (var i = 0; i < b.length; i++) {
      var d = datum(b[i].t);
      proTag[d] = (proTag[d] || 0) + 1;
      if (proTag[d] > 1) return true;
    }
    return b.length > 0 && b[0].t.length > 10;
  }
  function letzteKerzeDesTages(b, i) {
    if (i + 1 < b.length) return datum(b[i + 1].t) !== datum(b[i].t);
    return zeit(b[i].t) >= CFG.schlussZeit;
  }

  /* ---------- Simulation ---------- */
  function simuliere(b, ind, von, bis, intraday, mitJournal) {
    var cash = CFG.startkapital, pos = null, order = null;
    var trades = [], konto = [], journal = [];
    var tag = null, tradesHeute = 0, verlusteHeute = 0, spitze = cash, maxDD = 0;

    function log(i, text, art) {
      if (mitJournal) journal.push({ t: b[i].t, wann: wann(b[i].t, intraday), text: text, art: art });
    }
    function schliessen(i, preis, grund) {
      var brutto = pos.seite * pos.stueck * (preis - pos.einstieg);
      var kostenAus = preis * pos.stueck * CFG.kosten;
      cash += brutto - kostenAus;
      var netto = brutto - kostenAus - pos.kostenEin;
      trades.push({
        nr: trades.length + 1,
        richtung: pos.seite > 0 ? 'Long' : 'Short',
        einstieg_t: pos.t, einstieg_wann: wann(pos.t, intraday), einstieg: runde(pos.einstieg),
        ausstieg_t: b[i].t, ausstieg_wann: wann(b[i].t, intraday), ausstieg: runde(preis),
        stueck: pos.stueck, ergebnis: runde(netto), ergebnis_pct: runde(netto / pos.kontoBeiEinstieg * 100, 3),
        grund: grund, kerzen: i - pos.i + 1
      });
      if (netto < 0) verlusteHeute++;
      log(i, (pos.seite > 0 ? 'Long' : 'Short') + ' geschlossen (' + grund + ') zu ' + usd(preis) + ': ' +
        (netto >= 0 ? '+' : '') + usd(netto) + ' nach Gebühren.', netto >= 0 ? 'gewinn' : 'verlust');
      pos = null;
    }

    for (var i = von; i <= bis; i++) {
      var k = b[i], d = datum(k.t);
      if (d !== tag) { tag = d; tradesHeute = 0; verlusteHeute = 0; }

      // 1) Order aus der Vorkerze zum Eröffnungskurs ausführen
      if (order) {
        if (intraday && datum(b[order.i].t) !== d) {
          log(i, 'Order verfallen: neuer Handelstag, über Nacht wird nichts ausgeführt.', 'info');
        } else {
          var preis = k.o, stueck = Math.min(order.stueck, Math.floor(cash / preis));
          if (stueck >= 1) {
            var kEin = preis * stueck * CFG.kosten;
            cash -= kEin;
            pos = {
              seite: order.seite, stueck: stueck, einstieg: preis, atr: order.atr, i: i, t: k.t, kostenEin: kEin, einstand: false,
              kontoBeiEinstieg: cash + kEin,
              stop: preis - order.seite * CFG.stopATR * order.atr,
              ziel: preis + order.seite * CFG.zielATR * order.atr
            };
            tradesHeute++;
            log(i, (order.seite > 0 ? 'Long' : 'Short') + ' eröffnet: ' + stueck + ' Stück zu ' + usd(preis) +
              '. Stop ' + usd(pos.stop) + ', Ziel ' + usd(pos.ziel) + '.', 'einstieg');
          }
        }
        order = null;
      }

      // 2) Stop oder Ziel innerhalb dieser Kerze (bei beidem zählt vorsichtshalber der Stop)
      if (pos) {
        var s = pos.seite, gStop = pos.einstand ? 'Einstand' : 'Stop';
        if (s > 0) {
          if (k.o <= pos.stop) schliessen(i, k.o, gStop);
          else if (k.o >= pos.ziel) schliessen(i, k.o, 'Ziel');
          else if (k.l <= pos.stop) schliessen(i, pos.stop, gStop);
          else if (k.h >= pos.ziel) schliessen(i, pos.ziel, 'Ziel');
        } else {
          if (k.o >= pos.stop) schliessen(i, k.o, gStop);
          else if (k.o <= pos.ziel) schliessen(i, k.o, 'Ziel');
          else if (k.h >= pos.stop) schliessen(i, pos.stop, gStop);
          else if (k.l <= pos.ziel) schliessen(i, pos.ziel, 'Ziel');
        }
      }

      // 3) Feierabend (Stundenkerzen) oder Zeitlimit (Tageskerzen)
      var letzte = intraday && letzteKerzeDesTages(b, i), zeitlimitJetzt = false;
      if (pos && letzte) schliessen(i, k.c, 'Feierabend');
      if (pos && !intraday && i - pos.i + 1 >= CFG.maxHaltetage) { schliessen(i, k.c, 'Zeitlimit'); zeitlimitJetzt = true; }

      // 4) Stop auf Einstand nachziehen
      if (pos && !pos.einstand && pos.seite * (k.c - pos.einstieg) >= CFG.einstandATR * pos.atr) {
        pos.stop = pos.einstieg; pos.einstand = true;
        log(i, 'Stop auf Einstand gezogen (' + usd(pos.stop) + '): schlimmstenfalls kostet der Trade jetzt nur noch die Gebühren.', 'info');
      }

      // 5) Neues Signal? Ausgeführt wird zum Eröffnungskurs der nächsten Kerze.
      if (!pos && !order) {
        var bw = bewerte(b, ind, i);
        if (bw.long || bw.short) {
          var seite = bw.long ? 1 : -1, name = seite > 0 ? 'Long' : 'Short';
          if (letzte) {
            log(i, name + '-Signal kurz vor Börsenschluss ignoriert: kein Trade über Nacht.', 'block');
          } else if (zeitlimitJetzt) {
            log(i, name + '-Signal ignoriert: Der letzte Trade ist gerade erst wegen Zeitlimit raus, kein Wiedereinstieg am selben Tag.', 'block');
          } else if (verlusteHeute >= CFG.maxVerlusteTag) {
            log(i, name + '-Signal ignoriert: heute schon ' + verlusteHeute + ' Verluste, Pause bis morgen.', 'block');
          } else if (tradesHeute >= CFG.maxTradesTag) {
            log(i, name + '-Signal ignoriert: Tageslimit von ' + CFG.maxTradesTag + ' Trades erreicht.', 'block');
          } else {
            var stopAbst = CFG.stopATR * bw.atr;
            var st = Math.min(Math.floor(cash * CFG.risiko / stopAbst), Math.floor(cash / k.c));
            if (st >= 1) {
              order = { seite: seite, stueck: st, atr: bw.atr, i: i };
              log(i, name + '-Signal: ' + (seite > 0 ? 'Aufwärtstrend, RSI ' + nf1.format(bw.rsi) + ', Ausbruch über ' + usd(bw.hoch)
                : 'Abwärtstrend, RSI ' + nf1.format(bw.rsi) + ', Ausbruch unter ' + usd(bw.tief)) + '. Order für die nächste Kerze.', 'signal');
            }
          }
        }
      }

      // 6) Kontostand zum Kerzenschluss
      var eq = cash + (pos ? pos.seite * pos.stueck * (k.c - pos.einstieg) : 0);
      spitze = Math.max(spitze, eq);
      maxDD = Math.max(maxDD, (spitze - eq) / spitze);
      konto.push({ t: k.t, wann: wann(k.t, intraday), konto: runde(eq), kurs: k.c });
    }
    return { trades: trades, konto: konto, journal: journal, pos: pos, order: order, cash: cash, tradesHeute: tradesHeute, verlusteHeute: verlusteHeute, maxDD: maxDD };
  }

  function bilanz(res, b, von, bis) {
    var start = CFG.startkapital;
    var ende = res.konto.length ? res.konto[res.konto.length - 1].konto : start;
    var tr = res.trades, plus = 0, minus = 0, gew = 0;
    tr.forEach(function (t) { if (t.ergebnis > 0) { gew++; plus += t.ergebnis; } else minus -= t.ergebnis; });
    var vortag = start;
    if (res.konto.length) {
      var letzterTag = datum(res.konto[res.konto.length - 1].t);
      for (var j = res.konto.length - 1; j >= 0; j--) if (datum(res.konto[j].t) !== letzterTag) { vortag = res.konto[j].konto; break; }
    }
    return {
      startkapital: start, konto: runde(ende), gewinn: runde(ende - start), gewinn_pct: runde((ende / start - 1) * 100, 2),
      heute: runde(ende - vortag), heute_pct: runde((ende / vortag - 1) * 100, 2),
      trades: tr.length, gewinner: gew, verlierer: tr.length - gew,
      trefferquote: tr.length ? runde(gew / tr.length * 100, 0) : null,
      profitfaktor: minus > 0 ? runde(plus / minus, 2) : null,
      max_dd_pct: runde(res.maxDD * 100, 2),
      markt_pct: bis >= von ? runde((b[bis].c / b[von].o - 1) * 100, 2) : null
    };
  }

  /* ---------- Hauptfunktion ---------- */
  var cacheSchluessel = null, cacheErgebnis = null;
  function run(rows) {
    var b = saeubern(rows);
    var key = b.length + '|' + (b.length ? b[0].t + '|' + b[b.length - 1].t + '|' + b[b.length - 1].c : '');
    if (key === cacheSchluessel) return cacheErgebnis;
    var erg = berechne(b);
    cacheSchluessel = key; cacheErgebnis = erg;
    return erg;
  }

  function berechne(b) {
    var intraday = istIntraday(b), n = b.length, ind = indikatoren(b);
    var liveVon = n;
    for (var i = 0; i < n; i++) if (datum(b[i].t) >= CFG.liveStart) { liveVon = i; break; }
    var startLive = Math.max(liveVon, WARMUP);
    var leerBilanz = bilanz({ konto: [], trades: [], maxDD: 0 }, b, 0, -1);

    // Probelauf: rückwirkend berechnet, vor dem Live-Start
    var probe = null;
    if (liveVon - 1 >= WARMUP) {
      var rp = simuliere(b, ind, WARMUP, liveVon - 1, intraday, false);
      probe = { res: rp, bilanz: bilanz(rp, b, WARMUP, liveVon - 1) };
    }
    // Live
    var live = startLive <= n - 1 ? simuliere(b, ind, startLive, n - 1, intraday, true) : null;
    var lb = live ? bilanz(live, b, startLive, n - 1) : leerBilanz;

    var status, ton;
    if (n === 0) { status = 'Wartet auf Kursdaten'; ton = 'aus'; }
    else if (n <= WARMUP) { status = 'Wärmt sich auf: ' + n + ' von ' + (WARMUP + 1) + ' Kerzen'; ton = 'neutral'; }
    else if (!live) { status = 'Startet mit der ersten Kerze ab ' + CFG.liveStart.split('-').reverse().join('.'); ton = 'neutral'; }
    else { status = 'Läuft'; ton = 'gut'; }

    var letzte = n ? b[n - 1] : null;
    var pos = live && live.pos, order = live && live.order;
    var summary = {
      status: status, status_ton: ton, modus: intraday ? 'Stundenkerzen' : 'Tageskerzen', kerzen: n,
      letzte_kerze: letzte ? wann(letzte.t, intraday) : null, letzter_kurs: letzte ? letzte.c : null,
      live_seit: CFG.liveStart.split('-').reverse().join('.'),
      position: pos ? (pos.seite > 0 ? 'Long' : 'Short') : 'keine',
      pos_stueck: pos ? pos.stueck : null, pos_einstieg: pos ? runde(pos.einstieg) : null,
      pos_stop: pos ? runde(pos.stop) : null, pos_ziel: pos ? runde(pos.ziel) : null,
      pos_ergebnis: pos ? runde(pos.seite * pos.stueck * (letzte.c - pos.einstieg) - pos.kostenEin) : null,
      order: order ? (order.seite > 0 ? 'Long' : 'Short') : 'keine'
    };
    Object.keys(lb).forEach(function (k) { summary[k] = lb[k]; });
    summary.fazit = fazit(summary, live);

    return {
      summary: [summary],
      trades: live ? live.trades.slice().reverse() : [],
      konto: live ? live.konto : [],
      journal: live ? live.journal.slice(-40).reverse() : [],
      agents: agenten(b, ind, live, intraday, summary),
      chart: chartDaten(b, live, intraday),
      probe_summary: probe ? [Object.assign({ von: wann(b[WARMUP].t, false), bis: wann(b[liveVon - 1].t, false) }, probe.bilanz)] : [],
      probe_trades: probe ? probe.res.trades.slice().reverse() : [],
      probe_konto: probe ? probe.res.konto : []
    };
  }

  function fazit(s, live) {
    if (!live) {
      if (!s.kerzen) return 'Der Bot ist startklar und wartet auf die ersten Kurse.';
      if (s.kerzen <= WARMUP) return 'Der Bot sammelt noch Kerzen für seine Indikatoren, gehandelt wird danach.';
      return 'Der Probelauf ist fertig, live geht es mit der ersten Kerze ab ' + s.live_seit.slice(0, 6) + ' los.';
    }
    var teil = 'Live seit ' + s.live_seit.slice(0, 6) + ': ' + pct(s.gewinn_pct / 100) + ' bei ' + s.trades + (s.trades === 1 ? ' Trade' : ' Trades');
    if (s.trades) teil += ' (' + s.gewinner + ' Gewinner)';
    teil += '. Der Nasdaq im selben Zeitraum: ' + pct(s.markt_pct / 100) + '.';
    return teil;
  }

  function chartDaten(b, live, intraday) {
    var von = Math.max(0, b.length - 70), m = {};
    function setze(t, feld, wert) { m[t] = m[t] || {}; m[t][feld] = wert; }
    if (live) live.trades.forEach(function (t) {
      setze(t.einstieg_t, t.richtung === 'Long' ? 'long_ein' : 'short_ein', t.einstieg);
      setze(t.ausstieg_t, 'aus', t.ausstieg);
      setze(t.ausstieg_t, 'aus_ergebnis', t.ergebnis);
    });
    if (live && live.pos) setze(live.pos.t, live.pos.seite > 0 ? 'long_ein' : 'short_ein', runde(live.pos.einstieg));
    return b.slice(von).map(function (k) {
      var x = m[k.t] || {};
      return {
        t: k.t, wann: wann(k.t, intraday), o: k.o, h: k.h, l: k.l, c: k.c,
        long_ein: x.long_ein == null ? null : x.long_ein, short_ein: x.short_ein == null ? null : x.short_ein,
        aus: x.aus == null ? null : x.aus, aus_ergebnis: x.aus_ergebnis == null ? null : x.aus_ergebnis
      };
    });
  }

  function agenten(b, ind, live, intraday, s) {
    var n = b.length, i = n - 1, k = n ? b[i] : null;
    var bw = n ? bewerte(b, ind, i) : { ok: false };
    var bereit = n && bw.ok;
    var pos = live && live.pos, order = live && live.order;
    function a(id, name, status, ton, notiz) { return { id: id, agent: name, status: status, ton: ton, notiz: notiz }; }
    var out = [];

    // 1 Markt-Radar
    if (!n) out.push(a('radar', 'Markt-Radar', 'wartet', 'aus', 'Noch keine Kursdaten. Sobald Alpha Vantage verbunden ist, liest der Radar jede Stundenkerze von QQQ.'));
    else {
      var tagStart = i; while (tagStart > 0 && datum(b[tagStart - 1].t) === datum(k.t)) tagStart--;
      var vortagSchluss = tagStart > 0 ? b[tagStart - 1].c : b[0].o;
      out.push(a('radar', 'Markt-Radar', 'liest', 'gut', 'Letzte Kerze ' + wann(k.t, intraday) + (intraday ? ' Uhr Berlin' : '') + ': QQQ bei ' + usd(k.c) + ', ' +
        pct(k.c / vortagSchluss - 1) + ' zum Vortag. ' + n + ' Kerzen im Speicher.'));
    }
    // 2 Trend
    if (!bereit) out.push(a('trend', 'Trend-Agent', 'wartet', 'aus', 'Braucht ' + (WARMUP + 1) + ' Kerzen für EMA 20 und EMA 50.'));
    else out.push(a('trend', 'Trend-Agent', bw.trend === 'auf' ? 'aufwärts' : bw.trend === 'ab' ? 'abwärts' : 'seitwärts',
      bw.trend === 'auf' ? 'gut' : bw.trend === 'ab' ? 'schlecht' : 'neutral',
      'EMA 20 bei ' + usd(bw.emaK) + (bw.trend === 'seit' ? ' klebt an ' : bw.emaK > bw.emaL ? ' liegt über ' : ' liegt unter ') + 'EMA 50 bei ' + usd(bw.emaL) + '.'));
    // 3 Momentum
    if (!bereit) out.push(a('momentum', 'Momentum-Agent', 'wartet', 'aus', 'Braucht 15 Kerzen für den RSI 14.'));
    else {
      var mtext = { long: 'Schwung nach oben', short: 'Schwung nach unten', neutral: 'kein klarer Schwung', 'überkauft': 'überkauft, keine neuen Longs', 'überverkauft': 'überverkauft, keine neuen Shorts' }[bw.mom];
      out.push(a('momentum', 'Momentum-Agent', 'RSI ' + nf1.format(bw.rsi), bw.mom === 'long' ? 'gut' : bw.mom === 'short' ? 'schlecht' : 'neutral',
        'RSI 14 bei ' + nf1.format(bw.rsi) + ': ' + mtext + '. Long braucht 55 bis 75, Short 25 bis 45.'));
    }
    // 4 Volatilität
    if (!bereit) out.push(a('vola', 'Volatilitäts-Agent', 'wartet', 'aus', 'Braucht ' + WARMUP + ' Kerzen für ATR 14 und ihren Schnitt.'));
    else {
      var q = bw.atr / bw.atrS;
      out.push(a('vola', 'Volatilitäts-Agent', bw.panik ? 'Panik' : q > 1.3 ? 'nervös' : 'ruhig', bw.panik ? 'schlecht' : q > 1.3 ? 'neutral' : 'gut',
        'ATR 14 bei ' + usd(bw.atr) + ', das ' + nf1.format(q) + '-Fache des Schnitts.' + (bw.panik ? ' Zu wild: keine neuen Trades.' : '')));
    }
    // 5 Einstieg
    if (!bereit) out.push(a('einstieg', 'Einstiegs-Agent', 'wartet', 'aus', 'Wartet, bis Trend, Momentum und Volatilität bereit sind.'));
    else if (pos) out.push(a('einstieg', 'Einstiegs-Agent', 'in Position', 'gut', (pos.seite > 0 ? 'Long' : 'Short') + ' seit ' + wann(pos.t, intraday) + '. Kein neuer Einstieg, bis die Position zu ist.'));
    else if (order) out.push(a('einstieg', 'Einstiegs-Agent', order.seite > 0 ? 'Long-Order' : 'Short-Order', 'gut', 'Signal steht. Ausgeführt wird zum Eröffnungskurs der nächsten Kerze.'));
    else {
      var fehlt = bw.trend === 'auf' ? (bw.mom !== 'long' ? 'RSI zwischen 55 und 75' : 'Schluss über ' + usd(bw.hoch)) :
        bw.trend === 'ab' ? (bw.mom !== 'short' ? 'RSI zwischen 25 und 45' : 'Schluss unter ' + usd(bw.tief)) : 'einen klaren Trend';
      out.push(a('einstieg', 'Einstiegs-Agent', 'kein Signal', 'neutral', bw.panik ? 'Gesperrt, weil der Markt zu wild ist.' : 'Für einen Einstieg fehlt noch ' + fehlt + '.'));
    }
    // 6 Risiko
    var heuteT = live ? live.tradesHeute : 0, heuteV = live ? live.verlusteHeute : 0;
    var gesperrt = heuteV >= CFG.maxVerlusteTag || heuteT >= CFG.maxTradesTag;
    out.push(a('risiko', 'Risiko-Agent', gesperrt ? 'gesperrt' : 'frei', gesperrt ? 'schlecht' : 'gut',
      (intraday ? 'Heute ' + heuteT + (heuteT === 1 ? ' Trade' : ' Trades') + ', ' + heuteV + (heuteV === 1 ? ' Verlust' : ' Verluste') + '. ' : '') +
      'Nächster Trade riskiert höchstens ' + usd0((live ? live.cash : CFG.startkapital) * CFG.risiko) + ' (1 % vom Konto).' + (gesperrt ? ' Pause bis morgen.' : '')));
    // 7 Stop-Wächter
    if (pos) out.push(a('stop', 'Stop-Wächter', pos.einstand ? 'Einstand' : 'aktiv', 'gut', 'Stop bei ' + usd(pos.stop) + (pos.einstand ? ' (Einstand).' : ' (1,5 ATR vom Einstieg).')));
    else out.push(a('stop', 'Stop-Wächter', 'bereit', 'aus', 'Keine Position. Jeder Trade bekommt sofort einen Stop 1,5 ATR vom Einstieg.'));
    // 8 Gewinnmitnahme
    if (pos) {
      var weg = Math.abs(pos.ziel - k.c) / k.c;
      out.push(a('ziel', 'Gewinn-Agent', 'aktiv', 'gut', 'Ziel bei ' + usd(pos.ziel) + ', noch ' + nf2.format(weg * 100) + ' % entfernt. Ab +1,5 ATR zieht er den Stop auf Einstand.'));
    } else out.push(a('ziel', 'Gewinn-Agent', 'bereit', 'aus', 'Ziel liegt immer 3 ATR vom Einstieg, also doppelt so weit wie der Stop.'));
    // 9 Zeit: Feierabend bei Stundenkerzen, Haltedauer bei Tageskerzen
    if (intraday) out.push(a('zeit', 'Feierabend-Agent', 'wacht', 'gut', 'Schließt jede Position mit der letzten Kerze vor US-Börsenschluss. Kein Trade über Nacht.'));
    else if (pos) {
      var tage = i - pos.i + 1;
      out.push(a('zeit', 'Zeit-Agent', 'Tag ' + tage + ' von ' + CFG.maxHaltetage, tage >= CFG.maxHaltetage - 2 ? 'neutral' : 'gut',
        'Der Trade läuft seit ' + tage + (tage === 1 ? ' Handelstag' : ' Handelstagen') + '. Spätestens nach ' + CFG.maxHaltetage + ' ist Schluss, egal wie er steht.'));
    } else out.push(a('zeit', 'Zeit-Agent', 'bereit', 'aus', 'Keine Position. Jeder Trade endet spätestens nach ' + CFG.maxHaltetage + ' Handelstagen.'));
    // 10 Journal
    var j = live && live.journal.length ? live.journal[live.journal.length - 1] : null;
    out.push(a('journal', 'Journal-Agent', live ? live.journal.length + ' Einträge' : 'leer', live ? 'gut' : 'aus',
      j ? 'Zuletzt (' + j.wann + '): ' + j.text : 'Schreibt jede Entscheidung mit Begründung auf.'));
    return out;
  }

  var API = { CFG: CFG, WARMUP: WARMUP, run: run, berechne: berechne, saeubern: saeubern, bewerte: bewerte, indikatoren: indikatoren, wann: wann, nyMs: nyMs };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.NASBOT = API;
})(typeof window !== 'undefined' ? window : this);
