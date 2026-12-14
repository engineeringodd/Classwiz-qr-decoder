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
| M | mode: first hex digit `C` Calculate, `8` Table, `4` Equation. Equation sub-type (next 2 digits): `01` simultaneous (2 unknowns), `04` quadratic, `05` cubic, `06` quartic, `08` solver |
| S | settings; 4th digit = angle unit (`4` degrees, `5` radians); last 4 hex = checksum |
| E | expression / f(x) |
| G | g(x) (Table mode) |
| P | table range: start, end, step (9 chars each) |
| Q | answer shown on screen (type + 23 digits + 4-digit exponent code) |
| C | Equation mode coefficients (20 chars each) |
| R | Equation mode results: `EQ` + 1 char + 20-char numbers. Polynomials: each solution as (real, imaginary), then turning points (x, y); the coefficients (C) come in a **second QR code**; with only the first one, the app rebuilds the equation from these |

### Expression bytes

| Code | Key | Code | Key |
|---|---|---|---|
| 30–39 | 0–9 | 2E | . |
| 47 | x | 21 | e |
| 22 | π | 40 | Ans |
| 20 | i (imaginary) | | |
| A5 | = | A6 | + |
| A7 | − | A8 | × |
| A9 | ÷ | AD | P (nPr) |
| AE | C (nCr) | C0 | (−) |
| D8 | ! | 60 | ( |
| D0 | ) | 77 | sin( |
| 78 | cos( | 79 | tan( |
| 7A | sin⁻¹( | 7B | cos⁻¹( |
| 7C | tan⁻¹( | 7D | log( |
| 75 | ln( | | |

Templates (followed by boxes):

| Code | Template | Code | Template |
|---|---|---|---|
| C9 | power x^□ | 74 | √□ |
| 68 | Abs(□) | C8 | fraction □/□ |
| CA | ⁿ√□ | 7D | log□(□) |
| 51 | ∫(f, a, b) | 52 | d/dx(f) at a |
| 50 | Σ(f, a, b) | | |

Boxes: `1A … 1B`, several boxes in one group are separated by `1C`
(e.g. ∫: `51 1A f 1C a 1C b 1B`). Some templates wrap their boxes in `1D … 1E`
(fraction: `C8 1D 1A a 1B 1A b 1B 1E`).

### Numbers

All numbers are mantissa digits (d.ddd…) followed by an exponent code = 100 + exponent,
plus 500 if the number is negative.

- Table range (P): 6 digits + 3-digit code. `100000100`=1, `500000099`=0.5, `100000601`=−10, `000000000`=0.
- Equation coefficients/results (C, R): `0` + 15 digits + 4-digit code. `02000000000000000100` = 2.
- Answer (Q): type + 23 digits + 4-digit code. Type `0` = decimal, `2` = fraction (`1A2` = 1/2), `8` = exact root form.
- Exact root form in C/R (20 chars): `8` + 3 digits + p(2) q(2) + t(4) + r(2) s(2) + sign(2) + sign(2) = ±p/q ± r/s·√t
  (sign 01 = +, 06 = −). `80010201000301030106` = 2 − ⅓√3.

## Editing

Tap **Edit** on any result (or **Type your own function**) to change f(x), g(x), the table range,
or the mode. Typed expressions use: `x^2`, `2x`, `sin(x)`, `√(x)`, `∛(x)`, `root(n,x)`, `abs(x)`,
`log(x)`, `ln(x)`, `π`/`pi`, `e`, `×`/`*`, `÷`/`/`, `-`, and `=` in Equation mode.
