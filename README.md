# ClassWiz QR Reader

### ▶️ Open the app: **https://engineeringodd.github.io/Classwiz-qr-decoder/**

Read the QR codes made by the **Casio fx-991CW** calculator and see the expression, answer,
table and graph — **offline**, without visiting wes.casio.com and without a VPN.

- 📷 Scan the calculator's QR code with your phone camera (or from a photo)
- 📈 Graph f(x) and g(x), with zoom, pan and tap-to-read values
- 📋 Full table for Table mode, solutions for Equation mode, answers for Calculate mode
- ✏️ Edit the expression or type your own function
- ✈️ Works with no internet after the first visit; nothing is sent anywhere

## Install on your phone

1. Open the link above once while you have internet.
2. Add it to your home screen:
   - **iPhone (Safari):** Share button → **Add to Home Screen**
   - **Android (Chrome):** ⋮ menu → **Add to Home screen** / **Install app**
3. Open it from the home screen. It now works offline.

## How to use

1. On the calculator, make a QR code of what is on the screen.
2. In the app, tap **Scan with camera** and point it at the QR code.

## QR format (reverse-engineered)

URL: `http://wes.casio.com/ncal/index.php?q=FIELD+FIELD+...`, each field `LETTER-HEX`.

| Field | Meaning |
|---|---|
| I | model/version (`005A`) |
| U | calculator ID |
| M | mode: first byte `C4` Calculate, `88` Table, `45` Equation |
| S | settings + checksum (last 4 hex) |
| E | expression / f(x) |
| G | g(x) (Table mode) |
| P | table range: start, end, step (9 chars each) |
| Q | answer shown on screen |

### Expression bytes

| Code | Key | Code | Key |
|---|---|---|---|
| 30–39 | 0–9 | 2E | . |
| 47 | x | 21 | e |
| 22 | π | A5 | = |
| A6 | + | A7 | − |
| A8 | × | A9 | ÷ |
| C0 | (−) | 60 | ( |
| D0 | ) | 77 | sin( |
| 78 | cos( | 79 | tan( |
| 7D | log( | 75 | ln( |
| C9 | power template | 74 | √ template |
| 68 | Abs template | C8 | fraction template |
| CA | ⁿ√ template | | |

Templates: one-box templates are `CODE 1A … 1B`; multi-box are `CODE 1D 1A … 1B 1A … 1B 1E`.

### Table numbers (P)

9 characters: 6 mantissa digits (d.ddddd), then a 3-digit exponent code =
100 + exponent, plus 500 if negative. `100000100`=1, `500000099`=0.5, `100000601`=−10, `000000000`=0.

## Editing

Tap **Edit** on any result (or **Type your own function**) to change f(x), g(x), the table range,
or the mode. Typed expressions use: `x^2`, `2x`, `sin(x)`, `√(x)`, `∛(x)`, `root(n,x)`, `abs(x)`,
`log(x)`, `ln(x)`, `π`/`pi`, `e`, `×`/`*`, `÷`/`/`, `-`, and `=` in Equation mode.
