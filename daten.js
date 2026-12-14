/* Kursdaten für den NAS-Bot: CSV einlesen und Beispieldaten erzeugen.
   Läuft im Browser (window.DATEN) und in Node (require). */
(function (root) {
  'use strict';

  // Spaltennamen, die erkannt werden (Alpha Vantage nennt die Datumsspalte "timestamp")
  var SPALTEN = {
    t: ['timestamp', 'date', 'datum', 'time', 't'],
    o: ['open', 'eroeffnung', 'o'],
    h: ['high', 'hoch', 'h'],
    l: ['low', 'tief', 'l'],
    c: ['close', 'schluss', 'c'],
    v: ['volume', 'volumen', 'v']
  };

  function leseCSV(text) {
    var zeilen = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter(function (z) { return z.trim() !== ''; });
    if (zeilen.length < 2) return [];
    var kopf = zeilen[0].split(',').map(function (s) { return s.trim().toLowerCase(); });
    var pos = {};
    Object.keys(SPALTEN).forEach(function (feld) {
      pos[feld] = kopf.findIndex(function (k) { return SPALTEN[feld].indexOf(k) >= 0; });
    });
    if (pos.t < 0 || pos.o < 0 || pos.h < 0 || pos.l < 0 || pos.c < 0) {
      throw new Error('CSV braucht die Spalten timestamp, open, high, low und close.');
    }
    return zeilen.slice(1).map(function (z) {
      var w = z.split(',');
      return { t: (w[pos.t] || '').trim(), o: w[pos.o], h: w[pos.h], l: w[pos.l], c: w[pos.c], v: pos.v >= 0 ? w[pos.v] : 0 };
    });
  }

  // Kleiner Zufallsgenerator mit Startwert, damit Beispieldaten immer gleich aussehen
  function zufall(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Erfundene Tageskerzen: Phasen mit Aufwärts-, Abwärts- und Seitwärtstrend.
     Eröffnung = Schluss vom Vortag, also keine Kurslücken über Nacht. */
  function beispielKurse(anzahl, seed) {
    anzahl = anzahl || 500;
    var r = zufall(seed == null ? 7 : seed);
    var tag = new Date(Date.UTC(2024, 0, 2));
    var kurs = 400, trend = 0, phaseRest = 0, out = [];
    while (out.length < anzahl) {
      var wt = tag.getUTCDay();
      if (wt !== 0 && wt !== 6) {
        if (phaseRest <= 0) {
          var p = r();
          trend = p < 0.4 ? 0.0012 : p < 0.7 ? -0.0012 : 0;
          phaseRest = 30 + Math.floor(r() * 50);
        }
        phaseRest--;
        var o = kurs;
        var c = o * (1 + trend + (r() - 0.5) * 0.024);
        var h = Math.max(o, c) * (1 + r() * 0.006);
        var l = Math.min(o, c) * (1 - r() * 0.006);
        out.push({
          t: tag.toISOString().slice(0, 10),
          o: Math.round(o * 100) / 100, h: Math.round(h * 100) / 100,
          l: Math.round(l * 100) / 100, c: Math.round(c * 100) / 100,
          v: 1000000 + Math.floor(r() * 500000)
        });
        kurs = Math.round(c * 100) / 100;
      }
      tag.setUTCDate(tag.getUTCDate() + 1);
    }
    return out;
  }

  var API = { leseCSV: leseCSV, beispielKurse: beispielKurse };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.DATEN = API;
})(this);
