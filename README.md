# NAS-Bot

Ein regelbasierter Papertrading-Bot für den Nasdaq 100. Er handelt nur mit Spielgeld (140.000 $) und entscheidet Kerze für Kerze nach festen Regeln, ohne Blick in die Zukunft.

> Kein echter Handel und keine Anlageberatung. Der Bot zeigt, ob einfache Regeln funktionieren, nicht, dass sie es tun.

## Regeln

| Was | Regel |
|---|---|
| Markt | ETF QQQ (bildet den Nasdaq 100 ab), Tageskerzen |
| Long | EMA 20 über EMA 50, RSI 14 zwischen 55 und 75, Schluss über dem Hoch der letzten 3 Tage |
| Short | genau umgekehrt, RSI zwischen 25 und 45 |
| Ausführung | zum Eröffnungskurs des nächsten Tages, nie zu einem Kurs, den der Bot schon kennt |
| Risiko | **höchstens 1 % vom Konto pro Trade**, Position nie größer als das Konto (kein Hebel) |
| Stop und Ziel | Stop 1,5 ATR, Ziel 3 ATR, ab +1,5 ATR Stop auf Einstand |
| Grenzen | höchstens 10 Tage pro Trade, 2 Verluste oder 3 Trades pro Tag, keine neuen Trades bei Panik (Schwankung doppelt so hoch wie üblich) |
| Kosten | 0,02 % Spread und Gebühren bei jedem Kauf und Verkauf |

**Wie die 1 % funktionieren:** Der Bot rechnet aus, wie weit der Stop entfernt ist, und kauft nur so viele Stück, dass er beim Stop höchstens 1 % vom Konto verliert. Beispiel: 140.000 $ Konto, Stop 27 $ entfernt, also höchstens 1.400 $ / 27 $ = 51 Stück.

## Ausprobieren

**Im Browser:** `index.html` öffnen. Die Seite rechnet den Backtest mit Beispieldaten. Über „Eigene CSV laden“ gehen auch echte Kurse.

**Im Terminal** (Node.js 18 oder neuer, keine weiteren Pakete):

```bash
node backtest.js                    # Backtest mit erfundenen Beispieldaten
node kurse_holen.js                 # echte QQQ-Kurse von Alpha Vantage holen (Schlüssel nötig, siehe unten)
node backtest.js kurse.csv --trades # Backtest mit echten Kursen, jeder Trade einzeln
npm test                            # 16 automatisierte Tests
```

Für echte Kurse braucht man einen kostenlosen Schlüssel von [Alpha Vantage](https://www.alphavantage.co/). Er kommt in die Umgebungsvariable `ALPHAVANTAGE_KEY`, nie in den Code. `kurse.csv` steht in `.gitignore` und landet nicht auf GitHub.

## Ehrliches Ergebnis

| Daten | Bot | Nasdaq (Kaufen und Halten) | Trades |
|---|---|---|---|
| Echte QQQ-Kurse, 09.10. bis 11.12.2026 | +3,1 % | −14,9 % | 4 (3 Gewinner) |
| Erfundene Beispieldaten | +16,1 % | −0,2 % | 26 |

- **4 Trades sind viel zu wenig** für eine Aussage. Der Bot lag vor allem richtig, weil er im fallenden Markt Short war. Das kann Glück sein.
- Die Beispieldaten haben eingebaute Trends. Darauf sieht jeder Trendfolge-Bot zu gut aus. Sie sind nur zum Testen da.
- Mit dem Gratis-Zugang von Alpha Vantage gibt es nur die letzten 100 Tage. Für eine echte Prüfung bräuchte es mehrere Jahre.

## Was die Tests prüfen

- Kein Blick in die Zukunft: Ändert man spätere Kurse, bleiben frühere Trades gleich
- Kein Stop-Verlust größer als 1 % vom Konto plus Gebühren
- Einstieg immer zum Eröffnungskurs der nächsten Kerze, kein Trade länger als 10 Tage
- Indikatoren (EMA, RSI), Signale, CSV-Einlesen und Fehler beim Kurse-Holen

## Aufbau

| Datei | Inhalt |
|---|---|
| `nasbot.js` | Der Bot: Indikatoren, Signale, Simulation, Kennzahlen |
| `daten.js` | CSV einlesen, Beispieldaten erzeugen |
| `backtest.js` | Backtest im Terminal |
| `kurse_holen.js` | Tageskerzen von Alpha Vantage holen |
| `index.html` | Backtest im Browser mit Diagramm und Trade-Liste |
| `tests/` | Automatisierte Tests |

## Entwicklung

Entwickelt von Luka Neumann als eigenes Lernprojekt. Bei der Umsetzung hat mich KI (Claude) unterstützt, die ich auch zum Programmierenlernen nutze. Seit dem 01.12.2026 läuft der Bot zusätzlich live mit Spielgeld in einem Dashboard, das jeden Abend nach US-Börsenschluss die neue Tageskerze holt.
