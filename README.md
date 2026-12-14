# ClassWiz QR Reader

Offline web app that reads the QR codes made by the Casio fx-991CW and shows the
expression, answer, table and graph, without visiting wes.casio.com.

Open `index.html` from a web server (e.g. GitHub Pages). After the first visit it works offline
and can be added to the home screen.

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
