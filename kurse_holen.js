#!/usr/bin/env node
/* Holt die Tageskerzen des ETF QQQ (Nasdaq 100) von Alpha Vantage und speichert sie als kurse.csv.
   Den kostenlosen API-Schlüssel gibt es auf alphavantage.co. Er gehört nie in den Code:
     Windows (PowerShell):  $env:ALPHAVANTAGE_KEY="dein_schluessel"; node kurse_holen.js
     Mac/Linux:             ALPHAVANTAGE_KEY=dein_schluessel node kurse_holen.js
   Mit dem Gratis-Zugang gibt es die letzten 100 Handelstage. */
'use strict';
const fs = require('fs');

function adresse(schluessel, symbol) {
  const p = new URLSearchParams({
    function: 'TIME_SERIES_DAILY', symbol: symbol || 'QQQ',
    outputsize: 'compact', datatype: 'csv', apikey: schluessel
  });
  return 'https://www.alphavantage.co/query?' + p.toString();
}

async function holen(schluessel, symbol, abrufen) {
  if (!schluessel) throw new Error('Kein Schlüssel: Setze zuerst die Umgebungsvariable ALPHAVANTAGE_KEY.');
  const antwort = await (abrufen || fetch)(adresse(schluessel, symbol));
  const text = await antwort.text();
  if (!text.startsWith('timestamp')) {
    // Bei Fehlern oder Limit schickt Alpha Vantage JSON statt CSV
    throw new Error('Alpha Vantage hat keine Kurse geliefert: ' + text.slice(0, 200));
  }
  return text;
}

async function main() {
  const csv = await holen(process.env.ALPHAVANTAGE_KEY, process.argv[2]);
  fs.writeFileSync('kurse.csv', csv);
  console.log(`kurse.csv gespeichert (${csv.trim().split('\n').length - 1} Tage). Weiter mit: node backtest.js kurse.csv`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { adresse, holen };
