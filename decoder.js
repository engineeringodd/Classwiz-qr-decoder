// Decoder for the QR codes made by the Casio fx-991CW (ClassWiz).
// Format worked out from real samples; see README.md for the byte tables.
(function (root) {
  'use strict';

  // ---- Key codes -------------------------------------------------------
  // Plain tokens: code -> { s: display text, k: kind, v: value for evaluator }
  const TOKENS = {
    0x30: { s: '0', k: 'digit' }, 0x31: { s: '1', k: 'digit' }, 0x32: { s: '2', k: 'digit' },
    0x33: { s: '3', k: 'digit' }, 0x34: { s: '4', k: 'digit' }, 0x35: { s: '5', k: 'digit' },
    0x36: { s: '6', k: 'digit' }, 0x37: { s: '7', k: 'digit' }, 0x38: { s: '8', k: 'digit' },
    0x39: { s: '9', k: 'digit' }, 0x2E: { s: '.', k: 'digit' },
    0x47: { s: 'x', k: 'var' },
    0x21: { s: 'e', k: 'const', v: Math.E },
    0x22: { s: 'π', k: 'const', v: Math.PI },
    0x40: { s: 'Ans', k: 'ans' },
    0x20: { s: 'i', k: 'imag' },         // imaginary unit
    0xA5: { s: '=', k: 'eq' },
    0xA6: { s: '+', k: 'op', v: '+' },
    0xA7: { s: '−', k: 'op', v: '-' },
    0xA8: { s: '×', k: 'op', v: '*' },
    0xA9: { s: '÷', k: 'op', v: '/' },
    0xAD: { s: 'P', k: 'op', v: 'P' },   // nPr
    0xAE: { s: 'C', k: 'op', v: 'C' },   // nCr
    0xC0: { s: '−', k: 'neg' },
    0xD8: { s: '!', k: 'fact' },
    0x60: { s: '(', k: 'lp' },
    0xD0: { s: ')', k: 'rp' },
    // functions that include their own opening bracket
    0x77: { s: 'sin(', k: 'fn', v: 'sin' },
    0x78: { s: 'cos(', k: 'fn', v: 'cos' },
    0x79: { s: 'tan(', k: 'fn', v: 'tan' },
    0x7A: { s: 'sin⁻¹(', k: 'fn', v: 'asin' },
    0x7B: { s: 'cos⁻¹(', k: 'fn', v: 'acos' },
    0x7C: { s: 'tan⁻¹(', k: 'fn', v: 'atan' },
    0x7D: { s: 'log(', k: 'fn', v: 'log' },
    0x75: { s: 'ln(', k: 'fn', v: 'ln' },
  };

  // Templates: CODE 1A box (1C box)* 1B   or   CODE 1D 1A box 1B 1A box 1B ... 1E
  const TEMPLATES = {
    0xC9: { name: 'pow' },       // x^□ (applies to what comes before)
    0x74: { name: 'sqrt' },      // √□
    0x68: { name: 'abs' },       // Abs(□)
    0xC8: { name: 'frac' },      // □/□
    0xCA: { name: 'root' },      // ⁿ√□  (index, radicand)
    0x7D: { name: 'log' },       // log□(□)  (base, value)
    0x50: { name: 'sum' },       // Σ(f, from, to)
    0x51: { name: 'integral' },  // ∫(f, from, to)
    0x52: { name: 'deriv' },     // d/dx(f) at x=a
  };

  const MODES = { 0xC: 'Calculate', 0x8: 'Table', 0x4: 'Equation' }; // by first hex digit of M

  const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

  // ---- URL -> fields ---------------------------------------------------
  // Accepts one URL, several URLs (e.g. both QR codes of a long equation), or just the "+X-…" parts
  function parseUrl(text) {
    text = String(text || '').trim();
    const fields = {};
    text.replace(/\S*?[?&]q=/gi, '+').split(/\+|%20|\s+/).forEach((part) => {
      const mm = part.match(/^([A-Za-z])-([0-9A-Za-z]*)$/);
      if (mm) fields[mm[1].toUpperCase()] = mm[2].toUpperCase();
    });
    if (!fields.E && !fields.M && !fields.C && !fields.R) throw new Error('This doesn\'t look like a Casio calculator QR code.');
    return fields;
  }
  const fieldsToText = (f) => 'http://wes.casio.com/ncal/index.php?q=' + Object.entries(f).map(([k, v]) => k + '-' + v).join('+');

  function hexToBytes(h) {
    const out = [];
    for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  }

  // ---- Numbers --------------------------------------------------------------
  // Mantissa digits d.ddd… followed by an exponent code = 100 + exponent (+500 if negative).
  function decodeSci(digits, codeStr) {
    let code = parseInt(codeStr, 10);
    if (!/[1-9]/.test(digits) || isNaN(code)) return 0;
    const neg = code >= 500;
    if (neg) code -= 500;
    let v = parseFloat(digits[0] + '.' + digits.slice(1)) * Math.pow(10, code - 100);
    v = parseFloat(v.toPrecision(15));
    return neg ? -v : v;
  }
  // Table range (P): 6 digits + 3-digit code.  100000100 = 1, 500000099 = 0.5, 100000601 = -10
  const decodeNumber9 = (s) => decodeSci(s.slice(0, 6), s.slice(6, 9));

  function decodeRange(p) {
    if (!p || p.length < 27) return null;
    return { start: decodeNumber9(p.slice(0, 9)), end: decodeNumber9(p.slice(9, 18)), step: decodeNumber9(p.slice(18, 27)) };
  }

  // Equation coefficients/results (C, R): 20 chars = type + 15 digits + 4-digit code
  function decodeNumber20(s) {
    if (s.length < 20) return null;
    if (s[0] === '0') return decodeSci(s.slice(1, 16), s.slice(16, 20));
    if (s[0] === '8') { // exact form  ±p/q ± r/s·√t   e.g. 8 001 02 01 0003 01 03 01 06 = 2 − ⅓√3
      const p = +s.slice(4, 6), q = +s.slice(6, 8), t = +s.slice(8, 12), r = +s.slice(12, 14), d = +s.slice(14, 16);
      const s1 = +s.slice(16, 18), s2 = +s.slice(18, 20);
      const a = q && p ? (s1 >= 5 ? -1 : 1) * p / q : 0;
      const b = d && r ? (s2 >= 5 ? -1 : 1) * r / d * Math.sqrt(t) : 0;
      return parseFloat((a + b).toPrecision(15));
    }
    return null;
  }
  const chunks = (s, w) => { const o = []; for (let i = 0; i + w <= s.length; i += w) o.push(s.slice(i, i + w)); return o; };

  // Calculator's answer (Q): type + 23 digits + 4-digit code
  function decodeAnswer(q) {
    if (!q || q.length < 28) return null;
    const type = q[0];
    if (type === '0') return { value: decodeSci(q.slice(1, 24), q.slice(24, 28)) };
    if (type === '2') { // fraction like 1A2 = 1/2 (code - 100 = number of characters)
      const len = parseInt(q.slice(24, 28), 10) - 100;
      const parts = q.slice(1, 1 + Math.max(0, len)).split('A').map(Number);
      if (parts.length === 2 && parts[1]) return { value: parts[0] / parts[1], text: parts[0] + '/' + parts[1] };
      if (parts.length === 3 && parts[2]) return { value: parts[0] + parts[1] / parts[2], text: parts[0] + ' ' + parts[1] + '/' + parts[2] };
    }
    return null;
  }

  // ---- Bytes -> layout tree ----------------------------------------------
  // item: { t:'tok', code } | { t:'tpl', code, boxes:[ [items], ... ] }
  function buildTree(bytes) {
    let i = 0;
    const unknown = new Set();
    function readGroup() { // at 1A: read boxes separated by 1C until 1B
      i++;
      const boxes = [];
      for (;;) {
        boxes.push(readSeq([0x1B, 0x1C]));
        if (bytes[i] === 0x1C) { i++; continue; }
        if (bytes[i] === 0x1B) i++;
        break;
      }
      return boxes;
    }
    function readSeq(stops) {
      const items = [];
      while (i < bytes.length && !stops.includes(bytes[i])) {
        const b = bytes[i];
        if (b === 0x1B || b === 0x1C || b === 0x1E) { i++; continue; } // stray closer
        i++;
        if (bytes[i] === 0x1D) { // multi-box template
          i++;
          const boxes = [];
          while (i < bytes.length && bytes[i] === 0x1A) boxes.push(...readGroup());
          if (bytes[i] === 0x1E) i++;
          if (!TEMPLATES[b]) unknown.add(b);
          items.push({ t: 'tpl', code: b, boxes });
        } else if (bytes[i] === 0x1A) { // box template
          const boxes = readGroup();
          if (!TEMPLATES[b]) unknown.add(b);
          items.push({ t: 'tpl', code: b, boxes });
        } else {
          if (!TOKENS[b]) unknown.add(b);
          items.push({ t: 'tok', code: b });
        }
      }
      return items;
    }
    const tree = readSeq([]);
    return { tree, unknown: [...unknown] };
  }

  // HTML straight from the layout tree (used when the expression can't be parsed)
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  function treeHtml(items) {
    return items.map((it) => {
      if (it.t === 'tok') {
        const tk = TOKENS[it.code];
        if (!tk) return `<span class="unk">[${hex2(it.code)}]</span>`;
        return tk.k === 'var' ? '<i>x</i>' : esc(tk.s);
      }
      const b = it.boxes.map(treeHtml);
      return (TEMPLATES[it.code] ? TEMPLATES[it.code].name : `<span class="unk">[${hex2(it.code)}]</span>`) + '(' + b.join(', ') + ')';
    }).join('');
  }

  // ---- Layout tree -> flat token list for the evaluator --------------------
  function flatten(items, out = []) {
    for (const it of items) {
      if (it.t === 'tok') {
        const tk = TOKENS[it.code];
        if (!tk) throw new Error('Unknown key code ' + hex2(it.code));
        out.push({ ...tk });
        continue;
      }
      const tpl = TEMPLATES[it.code];
      if (!tpl) throw new Error('Unknown template ' + hex2(it.code));
      const box = (n) => { out.push({ k: 'lp' }); flatten(it.boxes[n] || [], out); out.push({ k: 'rp' }); };
      if (tpl.name === 'pow') { out.push({ k: 'op', v: '^' }); box(0); }
      else if (tpl.name === 'frac') { out.push({ k: 'lp' }); box(0); out.push({ k: 'op', v: '/' }); box(1); out.push({ k: 'rp' }); }
      else {
        out.push({ k: 'fn', v: tpl.name });
        it.boxes.forEach((bx, n) => { if (n) out.push({ k: 'comma' }); flatten(bx, out); });
        out.push({ k: 'rp' });
      }
    }
    return out;
  }

  // ---- Parser ----------------------------------------------------------------
  // Casio priority (high→low): postfix (!), ^, (−), implicit ×, nCr/nPr, × ÷, + −
  function parseTokens(toks) {
    const t = [];
    for (let i = 0; i < toks.length; i++) { // merge digits into numbers
      if (toks[i].k === 'digit') {
        let s = '';
        while (i < toks.length && toks[i].k === 'digit') s += toks[i++].s;
        i--;
        if ((s.match(/\./g) || []).length > 1 || s === '.') throw new Error('Bad number "' + s + '"');
        t.push({ k: 'num', v: parseFloat(s) });
      } else t.push(toks[i]);
    }
    let p = 0;
    const peek = () => t[p];
    const isOp = (...ops) => peek() && peek().k === 'op' && ops.includes(peek().v);
    const startsFactor = (tk) => tk && ['num', 'var', 'const', 'lp', 'fn', 'ans', 'imag'].includes(tk.k);

    function expr() {
      let a = term();
      while (isOp('+', '-')) { const op = t[p++].v; a = { op, a, b: term() }; }
      return a;
    }
    function term() {
      let a = perm();
      while (isOp('*', '/')) { const op = t[p++].v; a = { op, a, b: perm() }; }
      return a;
    }
    function perm() {
      let a = implicit();
      while (isOp('C', 'P')) { const op = t[p++].v; a = { op, a, b: implicit() }; }
      return a;
    }
    function implicit() {
      let a = unary();
      while (startsFactor(peek())) a = { op: '*', a, b: unary(), implicit: true };
      return a;
    }
    function unary() {
      if (peek() && peek().k === 'neg') { p++; return { op: 'neg', a: unary() }; }
      return power();
    }
    function postfix(a) {
      while (peek() && peek().k === 'fact') { p++; a = { fn: 'fact', args: [a] }; }
      return a;
    }
    function power() {
      let a = postfix(primary());
      while (isOp('^')) {
        p++;
        let neg = false;
        while (peek() && peek().k === 'neg') { p++; neg = !neg; } // allow x^-1
        let b = postfix(primary());
        if (neg) b = { op: 'neg', a: b };
        a = { op: '^', a, b };
      }
      return a;
    }
    function closeParen() { if (peek() && peek().k === 'rp') p++; } // Casio lets you omit trailing ")"
    function primary() {
      const tk = t[p++];
      if (!tk) throw new Error('Expression ends too early');
      if (tk.k === 'num') return { num: tk.v };
      if (tk.k === 'const') return { num: tk.v, name: tk.s };
      if (tk.k === 'var') return { x: true };
      if (tk.k === 'ans') return { ans: true };
      if (tk.k === 'imag') return { i: true };
      if (tk.k === 'lp') { const e = expr(); closeParen(); return e; }
      if (tk.k === 'fn') {
        if (tk.noParen) return { fn: tk.v, args: [power()] }; // typed "√2" or "sin x"
        const args = [expr()];
        while (peek() && peek().k === 'comma') { p++; args.push(expr()); }
        closeParen();
        const need = { sum: 3, integral: 3, deriv: 2, root: 2 }[tk.v];
        if (need && args.length !== need) throw new Error(tk.v === 'root' ? 'Write root(n, x)' : FN_HELP[tk.v]);
        return { fn: tk.v, args };
      }
      if (tk.k === 'rp') throw new Error('Unexpected ")"');
      if (tk.k === 'op') throw new Error('Missing something before "' + ({ '*': '×', '/': '÷', '-': '−' }[tk.v] || tk.v) + '"');
      throw new Error('Unexpected "' + (tk.s || tk.k) + '"');
    }
    if (!t.length) throw new Error('Empty expression');
    const ast = expr();
    if (p < t.length) throw new Error(t[p].k === 'rp' ? 'Too many ")"' : 'Unexpected "' + (t[p].s || t[p].k) + '"');
    return ast;
  }
  const FN_HELP = {
    sum: 'Write Σ(expression, from, to), e.g. Σ(x,1,5)',
    integral: 'Write ∫(expression, from, to), e.g. ∫(x^2,0,1)',
    deriv: 'Write d/dx(expression, at), e.g. d/dx(x^2,3)',
  };

  // ---- Evaluation -----------------------------------------------------------
  // deg: true = degrees, false = radians
  function evalAst(n, x, deg) {
    if (n.num !== undefined) return n.num;
    if (n.x) return x;
    if (n.ans) return NaN; // Ans isn't stored in the QR code
    if (n.i) return NaN;   // complex: use evalComplex
    if (n.fn) {
      // calculus: the x inside is the "dummy" variable
      if (n.fn === 'integral' || n.fn === 'sum' || n.fn === 'deriv') {
        const f = (t) => evalAst(n.args[0], t, deg);
        const a = evalAst(n.args[1], x, deg);
        if (n.fn === 'deriv') return derivative(f, a);
        const b = evalAst(n.args[2], x, deg);
        return n.fn === 'integral' ? integrate(f, a, b) : sum(f, a, b);
      }
      const a = n.args.map((m) => evalAst(m, x, deg));
      const r = deg ? Math.PI / 180 : 1;
      switch (n.fn) {
        case 'sin': return clean(Math.sin(a[0] * r));
        case 'cos': return clean(Math.cos(a[0] * r));
        case 'tan': {
          if (deg && Math.abs(((a[0] % 180) + 180) % 180 - 90) < 1e-9) return NaN;
          return clean(Math.tan(a[0] * r));
        }
        case 'asin': return clean(Math.asin(a[0]) / r);
        case 'acos': return clean(Math.acos(a[0]) / r);
        case 'atan': return clean(Math.atan(a[0]) / r);
        case 'log': return a.length > 1 ? Math.log(a[1]) / Math.log(a[0]) : Math.log10(a[0]);
        case 'ln': return Math.log(a[0]);
        case 'sqrt': return Math.sqrt(a[0]);
        case 'cbrt': return nthRoot(a[0], 3);
        case 'abs': return Math.abs(a[0]);
        case 'root': return nthRoot(a[1], a[0]);
        case 'fact': return factorial(a[0]);
      }
      return NaN;
    }
    const a = evalAst(n.a, x, deg);
    if (n.op === 'neg') return -a;
    const b = evalAst(n.b, x, deg);
    switch (n.op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      case 'C': return nCr(a, b);
      case 'P': return nPr(a, b);
      case '^': {
        if (a < 0 && !Number.isInteger(b)) { // allow odd roots like (-8)^(1/3)
          const inv = 1 / b, k = Math.round(inv);
          if (Math.abs(inv - k) < 1e-9 && k % 2 !== 0) return -Math.pow(-a, b);
        }
        return Math.pow(a, b);
      }
    }
    return NaN;
  }
  const clean = (v) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v);
  function nthRoot(v, n) {
    if (v < 0 && Number.isInteger(n) && n % 2 !== 0) return -Math.pow(-v, 1 / n);
    return Math.pow(v, 1 / n);
  }
  function factorial(n) {
    if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
    let r = 1; for (let i = 2; i <= n; i++) r *= i; return r;
  }
  function nPr(n, r) {
    if (![n, r].every(Number.isInteger) || r < 0 || n < 0 || r > n) return NaN;
    let v = 1; for (let i = 0; i < r; i++) v *= n - i; return v;
  }
  function nCr(n, r) {
    if (![n, r].every(Number.isInteger) || r < 0 || n < 0 || r > n) return NaN;
    r = Math.min(r, n - r);
    let v = 1; for (let i = 1; i <= r; i++) v = v * (n - r + i) / i; return Math.round(v);
  }
  // Tanh-sinh quadrature: very accurate, and handles functions that blow up at the ends (like 1/√x from 0)
  function integrate(f, a, b) {
    if (!isFinite(a) || !isFinite(b)) return NaN;
    if (a === b) return 0;
    const r = (b - a) / 2;
    let prev = NaN;
    for (let level = 2; level <= 7; level++) {
      const h = Math.pow(2, -level);
      let s = 0;
      for (let t = -4; t <= 4 + 1e-12; t += h) {
        const u = Math.PI / 2 * Math.sinh(t);
        const ch = Math.cosh(u);
        const w = Math.PI / 2 * Math.cosh(t) / (ch * ch);
        if (w < 1e-300) continue;
        // measure from the nearest end so points right next to it stay precise
        const xpt = u < 0 ? a + r * 2 / (1 + Math.exp(-2 * u)) : b - r * 2 / (1 + Math.exp(2 * u));
        if (xpt === a || xpt === b) continue;
        const v = f(xpt);
        if (isFinite(v)) s += w * v;
        else if (Math.abs(Math.tanh(u)) < 1 - 1e-9) return NaN; // blows up inside the interval
      }
      s *= h * r;
      if (Math.abs(s - prev) <= 1e-12 * Math.max(1, Math.abs(s))) { prev = s; break; }
      prev = s;
    }
    return isFinite(prev) ? parseFloat(prev.toPrecision(14)) : NaN;
  }
  function derivative(f, a) {
    if (!isFinite(a)) return NaN;
    const D = (h) => (f(a + h) - f(a - h)) / (2 * h);
    const h = 1e-3 * Math.max(1, Math.abs(a));
    const d1 = D(h), d2 = D(h / 2), d3 = D(h / 4);
    const r1 = (4 * d2 - d1) / 3, r2 = (4 * d3 - d2) / 3;
    const v = (16 * r2 - r1) / 15;
    return isFinite(v) ? parseFloat(v.toPrecision(10)) : NaN;
  }
  function sum(f, a, b) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || b < a || b - a > 1e6) return NaN;
    let s = 0; for (let k = a; k <= b; k++) s += f(k); return s;
  }

  function usesWhat(n, key) {
    if (!n) return false;
    if (n[key]) return true;
    if (n.fn === 'integral' || n.fn === 'sum' || n.fn === 'deriv') {
      // x inside the calculus function is its own variable
      return (key !== 'x' && usesWhat(n.args[0], key)) || n.args.slice(1).some((m) => usesWhat(m, key));
    }
    if (n.args) return n.args.some((m) => usesWhat(m, key));
    return usesWhat(n.a, key) || usesWhat(n.b, key);
  }

  // ---- Complex numbers ([re, im]) -------------------------------------------
  const cx = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
    mul: (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
    div: (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; },
    abs: (a) => Math.hypot(a[0], a[1]),
    ln: (a) => [Math.log(Math.hypot(a[0], a[1])), Math.atan2(a[1], a[0])],
    exp: (a) => { const r = Math.exp(a[0]); return [r * Math.cos(a[1]), r * Math.sin(a[1])]; },
    sqrt: (a) => { const m = Math.hypot(a[0], a[1]); const re = Math.sqrt((m + a[0]) / 2), im = Math.sqrt((m - a[0]) / 2); return [re, a[1] < 0 ? -im : im]; },
  };
  function cpow(a, b) {
    if (b[1] === 0 && Number.isInteger(b[0]) && Math.abs(b[0]) <= 64) { // exact for whole powers
      let r = [1, 0], base = a, k = Math.abs(b[0]);
      while (k) { if (k & 1) r = cx.mul(r, base); base = cx.mul(base, base); k >>= 1; }
      return b[0] < 0 ? cx.div([1, 0], r) : r;
    }
    if (a[0] === 0 && a[1] === 0) return [0, 0];
    return cx.exp(cx.mul(b, cx.ln(a)));
  }
  function evalComplex(n, x, deg) {
    if (!usesWhat(n, 'i')) {
      // real sub-expression; √ and powers of negatives can still give complex results
      if (n.fn === 'sqrt') return cx.sqrt([evalAst(n.args[0], x, deg), 0]);
      return [evalAst(n, x, deg), 0];
    }
    if (n.i) return [0, 1];
    if (n.fn) {
      const a = n.args.map((m) => evalComplex(m, x, deg));
      switch (n.fn) {
        case 'sqrt': return cx.sqrt(a[0]);
        case 'abs': return [cx.abs(a[0]), 0];
        case 'ln': return cx.ln(a[0]);
        case 'log': return a.length > 1 ? cx.div(cx.ln(a[1]), cx.ln(a[0])) : cx.div(cx.ln(a[0]), [Math.LN10, 0]);
      }
      if (a.every((z) => Math.abs(z[1]) < 1e-15)) return [evalAst({ fn: n.fn, args: a.map((z) => ({ num: z[0] })) }, x, deg), 0];
      return [NaN, NaN];
    }
    const a = evalComplex(n.a, x, deg);
    if (n.op === 'neg') return [-a[0], -a[1]];
    const b = evalComplex(n.b, x, deg);
    switch (n.op) {
      case '+': return cx.add(a, b);
      case '-': return cx.sub(a, b);
      case '*': return cx.mul(a, b);
      case '/': return cx.div(a, b);
      case '^': return cpow(a, b);
    }
    if (Math.abs(a[1]) < 1e-15 && Math.abs(b[1]) < 1e-15) return [evalAst({ op: n.op, a: { num: a[0] }, b: { num: b[0] } }, x, deg), 0];
    return [NaN, NaN];
  }
  function cleanComplex([re, im]) {
    const m = Math.hypot(re, im), tiny = 1e-12 * Math.max(1, m);
    const c = (v) => (Math.abs(v) < tiny ? 0 : parseFloat(v.toPrecision(12)));
    return { re: c(re), im: c(im) };
  }

  // ---- Typed text -> tokens ---------------------------------------------------
  // Accepts things like: x^2-3x+2   2sin(x)   √(x)+1   (x+1)/2   abs(x)   pi*x   x²   5!   5C2   ∫(x^2,0,1)
  const TEXT_FNS = [
    ['sin⁻¹', 'asin'], ['cos⁻¹', 'acos'], ['tan⁻¹', 'atan'],
    ['arcsin', 'asin'], ['arccos', 'acos'], ['arctan', 'atan'], ['asin', 'asin'], ['acos', 'acos'], ['atan', 'atan'],
    ['sqrt', 'sqrt'], ['cbrt', 'cbrt'], ['root', 'root'], ['abs', 'abs'],
    ['sin', 'sin'], ['cos', 'cos'], ['tan', 'tan'], ['log', 'log'], ['ln', 'ln'],
    ['integral', 'integral'], ['∫', 'integral'], ['d/dx', 'deriv'], ['deriv', 'deriv'], ['sum', 'sum'], ['σ', 'sum'],
    ['√', 'sqrt'], ['∛', 'cbrt'],
  ];
  const MULTI_ARG = ['root', 'integral', 'deriv', 'sum'];
  function tokenizeText(str) {
    const s = String(str).replace(/²/g, '^2').replace(/³/g, '^3').replace(/⁻¹(?!\s*\()/g, '^-1');
    const out = [];
    let i = 0;
    const prevAllowsNeg = () => {
      const pr = out[out.length - 1];
      return !pr || ['op', 'lp', 'comma', 'eq', 'neg'].includes(pr.k) || (pr.k === 'fn' && !pr.noParen);
    };
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9.]/.test(c)) {
        let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
        for (const ch of s.slice(i, j)) out.push({ k: 'digit', s: ch });
        i = j; continue;
      }
      const low = s.slice(i).toLowerCase();
      const fm = TEXT_FNS.find(([n]) => low.startsWith(n));
      if (fm) {
        i += fm[0].length;
        let j = i; while (s[j] === ' ') j++;
        if (s[j] === '(') { i = j + 1; out.push({ k: 'fn', v: fm[1], s: fm[0] }); }
        else {
          if (MULTI_ARG.includes(fm[1])) throw new Error(fm[1] === 'root' ? 'Write root(n, x), e.g. root(4, x)' : FN_HELP[fm[1]]);
          out.push({ k: 'fn', v: fm[1], s: fm[0], noParen: true });
        }
        continue;
      }
      if (low.startsWith('pi')) { out.push({ k: 'const', v: Math.PI, s: 'π' }); i += 2; continue; }
      if (low.startsWith('ans')) { out.push({ k: 'ans', s: 'Ans' }); i += 3; continue; }
      i++;
      if (c === 'π') out.push({ k: 'const', v: Math.PI, s: 'π' });
      else if (c === 'e' || c === 'E') out.push({ k: 'const', v: Math.E, s: 'e' });
      else if (c === 'x' || c === 'X') out.push({ k: 'var', s: 'x' });
      else if (c === 'i') out.push({ k: 'imag', s: 'i' });
      else if (c === 'C') out.push({ k: 'op', v: 'C', s: 'C' });
      else if (c === 'P') out.push({ k: 'op', v: 'P', s: 'P' });
      else if (c === '!') out.push({ k: 'fact', s: '!' });
      else if (c === '+') out.push({ k: 'op', v: '+', s: '+' });
      else if (c === '-' || c === '−' || c === '–') out.push(prevAllowsNeg() ? { k: 'neg', s: '−' } : { k: 'op', v: '-', s: '−' });
      else if (c === '*' || c === '×' || c === '·') out.push({ k: 'op', v: '*', s: '×' });
      else if (c === '/' || c === '÷') out.push({ k: 'op', v: '/', s: '÷' });
      else if (c === '^') out.push({ k: 'op', v: '^', s: '^' });
      else if (c === '(' || c === '[') out.push({ k: 'lp', s: '(' });
      else if (c === ')' || c === ']') out.push({ k: 'rp', s: ')' });
      else if (c === ',' || c === ';') out.push({ k: 'comma', s: ',' });
      else if (c === '=') out.push({ k: 'eq', s: '=' });
      else throw new Error('I don\'t understand "' + c + '"');
    }
    return out;
  }

  // ---- AST -> text (editable) and AST -> HTML (pretty) ---------------------
  function prec(n) {
    if (n.num !== undefined) return n.num < 0 ? 4 : 6;
    if (n.x || n.fn || n.ans || n.i) return 6;
    switch (n.op) {
      case '+': case '-': return 1;
      case '*': return n.implicit ? 3 : 2;
      case '/': return 2;
      case 'C': case 'P': return 2.5;
      case 'neg': return 4;
      case '^': return 5;
    }
    return 6;
  }
  const numText = (v) => {
    let s = parseFloat(v.toPrecision(12)).toString();
    if (/e/.test(s)) { const [m, e] = s.split('e'); s = m + '×10^(' + parseInt(e, 10) + ')'; }
    return s;
  };
  const INV = { asin: 'sin⁻¹', acos: 'cos⁻¹', atan: 'tan⁻¹' };
  function printAst(n, H) {
    const P = (s) => '(' + s + ')';
    const sub = (m) => printAst(m, H);
    const wrap = (m, cond) => (cond ? P(sub(m)) : sub(m));
    const lim = (top, bot) => `<span class="lim"><span>${top}</span><span>${bot}</span></span>`;
    if (n.num !== undefined) {
      if (n.name) return n.name;
      const t = numText(Math.abs(n.num));
      return n.num < 0 ? (H ? '−' : '-') + t : t;
    }
    if (n.x) return H ? '<i>x</i>' : 'x';
    if (n.ans) return 'Ans';
    if (n.i) return H ? '<i>i</i>' : 'i';
    if (n.fn) {
      const a = n.args.map(sub);
      switch (n.fn) {
        case 'sqrt': return H ? `√<span class="ov">${a[0]}</span>` : `√(${a[0]})`;
        case 'cbrt': return H ? `<sup class="idx">3</sup>√<span class="ov">${a[0]}</span>` : `∛(${a[0]})`;
        case 'root':
          if (!H && printAst(n.args[0], false) === '3') return `∛(${a[1]})`;
          return H ? `<sup class="idx">${a[0]}</sup>√<span class="ov">${a[1]}</span>` : `root(${a[0]},${a[1]})`;
        case 'abs': return H ? `|${a[0]}|` : `abs(${a[0]})`;
        case 'fact': return wrap(n.args[0], prec(n.args[0]) < 6 || n.args[0].fn === 'fact') + '!';
        case 'log': if (a.length > 1) return H ? `log<sub>${a[0]}</sub>(${a[1]})` : `log(${a[0]},${a[1]})`; break;
        case 'integral': return H ? `∫${lim(a[2], a[1])}(${a[0]})<i>dx</i>` : `∫(${a.join(',')})`;
        case 'sum': return H ? `Σ${lim(a[2], '<i>x</i>=' + a[1])}(${a[0]})` : `Σ(${a.join(',')})`;
        case 'deriv': return H ? `<span class="frac"><span><i>d</i></span><span><i>dx</i></span></span>(${a[0]})|<sub><i>x</i>=${a[1]}</sub>` : `d/dx(${a.join(',')})`;
      }
      return (INV[n.fn] || n.fn) + '(' + a.join(',') + ')';
    }
    const pa = n.a ? prec(n.a) : 6, pb = n.b ? prec(n.b) : 6;
    const isNeg = (m) => m.op === 'neg' || (m.num !== undefined && m.num < 0);
    switch (n.op) {
      case '+': return sub(n.a) + '+' + wrap(n.b, isNeg(n.b));
      case '-': return sub(n.a) + (H ? '−' : '-') + wrap(n.b, pb <= 1 || isNeg(n.b));
      case '*': {
        if (n.implicit) {
          const L = wrap(n.a, pa < 3);
          let needR = pb <= 3 || isNeg(n.b);
          // keep "2" next to "3" from turning into "23"
          if (!needR && /[0-9.]$/.test(printAst(n.a, false)) && /^[0-9.]/.test(printAst(n.b, false))) needR = true;
          return L + wrap(n.b, needR);
        }
        return wrap(n.a, pa < 2) + '×' + wrap(n.b, pb <= 2 && !(n.b.op === '*' && n.b.implicit) || isNeg(n.b));
      }
      case 'C': case 'P':
        return wrap(n.a, pa < 3) + (H ? `<span class="ncr">${n.op}</span>` : n.op) + wrap(n.b, pb < 3 || isNeg(n.b));
      case '/':
        if (H) return `<span class="frac"><span>${sub(n.a)}</span><span>${sub(n.b)}</span></span>`;
        return wrap(n.a, pa < 2) + '/' + wrap(n.b, pb <= 4);
      case 'neg': return (H ? '−' : '-') + wrap(n.a, pa < 3 || n.a.op === 'neg');
      case '^': {
        const base = wrap(n.a, pa < 6);
        if (H) return base + '<sup>' + sub(n.b) + '</sup>';
        const simple = (n.b.num !== undefined && n.b.num >= 0) || n.b.x || (n.b.num !== undefined && n.b.name);
        return base + '^' + (simple ? sub(n.b) : P(sub(n.b)));
      }
    }
    return '?';
  }
  const astToText = (n) => printAst(n, false);
  const astToHtml = (n) => printAst(n, true);

  function finishCompiled(res, toks) {
    const eqAt = toks.findIndex((tk) => tk.k === 'eq');
    if (eqAt >= 0) {
      if (toks.slice(eqAt + 1).some((tk) => tk.k === 'eq')) throw new Error('Only one "=" allowed');
      const l = parseTokens(toks.slice(0, eqAt)), r = parseTokens(toks.slice(eqAt + 1));
      res.isEquation = true; res.lhsAst = l; res.rhsAst = r;
      res.ast = { op: '-', a: l, b: r };
    } else res.ast = parseTokens(toks);
    res.usesX = usesWhat(res.ast, 'x');
    res.usesAns = usesWhat(res.ast, 'ans');
    res.usesI = usesWhat(res.ast, 'i');
    res.cfn = (x, deg) => cleanComplex(evalComplex(res.ast, x, deg));
    res.fn = (x, deg) => evalAst(res.ast, x, deg);
    const pr = (m) => (res.isEquation ? m(res.lhsAst) + '=' + m(res.rhsAst) : m(res.ast));
    res.text = pr(astToText);
    res.html = pr(astToHtml);
    return res;
  }

  // Compile a scanned expression field (hex)
  function compileExpr(hex) {
    const bytes = hexToBytes(hex || '');
    const { tree, unknown } = buildTree(bytes);
    const res = { unknown, hex };
    if (!bytes.length) { res.empty = true; res.html = ''; res.text = ''; return res; }
    try {
      const toks = [];
      for (const it of tree) {
        if (it.t === 'tok' && it.code === 0xA5) toks.push({ k: 'eq' });
        else flatten([it], toks);
      }
      finishCompiled(res, toks);
    } catch (e) {
      res.error = e.message;
      res.text = '';
      res.html = treeHtml(tree);
    }
    return res;
  }

  // Compile something the user typed
  function compileText(str) {
    const res = { text: String(str || ''), unknown: [] };
    if (!res.text.trim()) { res.empty = true; res.html = ''; return res; }
    try {
      const keep = res.text;
      finishCompiled(res, tokenizeText(res.text));
      res.text = keep;
    } catch (e) {
      res.error = e.message; res.html = '';
      delete res.fn; delete res.ast;
    }
    return res;
  }

  // ---- Equation solving (real roots by scanning + bisection) ---------------
  function solve(fn, deg, lo = -1000, hi = 1000) {
    const roots = [];
    const add = (r) => {
      r = parseFloat(r.toPrecision(12));
      if (Object.is(r, -0)) r = 0;
      if (!roots.some((q) => Math.abs(q - r) < 1e-7 * Math.max(1, Math.abs(r)))) roots.push(r);
    };
    const pts = [];
    for (let x = lo; x <= hi; x += (Math.abs(x) < 20 ? 0.01 : 0.5)) pts.push(x);
    const vals = pts.map((x) => fn(x, deg));
    for (let i = 1; i < pts.length; i++) {
      const px = pts[i - 1], pv = vals[i - 1], x = pts[i], v = vals[i];
      if (Math.abs(v) < 1e-12) add(x);
      else if (isFinite(v) && isFinite(pv) && pv * v < 0) {
        let a = px, b = x, fa = pv;
        for (let k = 0; k < 80; k++) {
          const m = (a + b) / 2, fm = fn(m, deg);
          if (fa * fm <= 0) b = m; else { a = m; fa = fm; }
        }
        const r = (a + b) / 2;
        if (Math.abs(fn(r, deg)) < 1e-6 * Math.max(1, Math.abs(pv), Math.abs(v))) add(r); // skip poles
      }
    }
    // double roots (touching zero): local minima of |f| near 0
    for (let i = 1; i < pts.length - 1; i++) {
      const a = Math.abs(vals[i - 1]), b = Math.abs(vals[i]), c = Math.abs(vals[i + 1]);
      if (b <= a && b <= c && b < 1e-3) {
        let l = pts[i - 1], r = pts[i + 1];
        for (let k = 0; k < 100; k++) {
          const m1 = l + (r - l) / 3, m2 = r - (r - l) / 3;
          if (Math.abs(fn(m1, deg)) < Math.abs(fn(m2, deg))) r = m2; else l = m1;
        }
        const m = (l + r) / 2;
        if (Math.abs(fn(m, deg)) < 1e-10) add(m);
      }
    }
    return roots.sort((a, b) => a - b);
  }

  // All roots (complex too) of a polynomial, coefficients highest power first
  function polyRoots(coefs) {
    let c = coefs.slice();
    while (c.length && Math.abs(c[0]) < 1e-300) c.shift();
    const n = c.length - 1;
    if (n < 1) return [];
    c = c.map((v) => v / c[0]);
    const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
    const div = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
    const evalP = (z) => { let r = [1, 0]; for (let i = 1; i <= n; i++) { r = mul(r, z); r[0] += c[i]; } return r; };
    let zs = Array.from({ length: n }, (_, k) => { const a = 2 * Math.PI * k / n + 0.4; const R = 1 + Math.max(...c.slice(1).map(Math.abs)); return [R * Math.cos(a), R * Math.sin(a)]; });
    for (let it = 0; it < 500; it++) {
      let moved = 0;
      zs = zs.map((z, i) => {
        let den = [1, 0];
        zs.forEach((w, j) => { if (j !== i) den = mul(den, [z[0] - w[0], z[1] - w[1]]); });
        const d = div(evalP(z), den);
        moved = Math.max(moved, Math.hypot(d[0], d[1]));
        return [z[0] - d[0], z[1] - d[1]];
      });
      if (moved < 1e-15) break;
    }
    // polish & clean
    const cl = (v) => { const r = parseFloat(v.toPrecision(11)); return Math.abs(r) < 1e-10 ? 0 : r; };
    const out = zs.map(([re, im]) => ({ re: cl(re), im: cl(im) }));
    out.sort((a, b) => (Math.abs(a.im) > 0) - (Math.abs(b.im) > 0) || a.re - b.re || b.im - a.im);
    return out;
  }

  // Simultaneous linear equations: rows of [a1..an, c]
  function solveLinear(rows) {
    const n = rows.length, M = rows.map((r) => r.slice());
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-12) return null; // no single solution
      [M[col], M[piv]] = [M[piv], M[col]];
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col] / M[col][col];
        for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
      }
    }
    return M.map((r, i) => { const v = parseFloat((r[n] / r[i]).toPrecision(12)); return Math.abs(v) < 1e-12 ? 0 : v; });
  }

  // ---- Number formatting like the calculator (10 significant digits) -------
  function fmt(v) {
    if (v === undefined || v === null || Number.isNaN(v)) return 'ERROR';
    if (!isFinite(v)) return 'ERROR';
    if (Math.abs(v) < 1e-12) return '0';
    const a = Math.abs(v);
    if (a >= 1e10 || a < 1e-9) {
      const [m, e] = v.toExponential(9).split('e');
      return m.replace(/\.?0+$/, '').replace('-', '−') + '×10^' + parseInt(e, 10);
    }
    let s = parseFloat(v.toPrecision(10)).toString();
    if (s.includes('e')) s = v.toFixed(10).replace(/\.?0+$/, '');
    return s.replace('-', '−');
  }
  function fmtComplex(z) {
    if (!z.im) return fmt(z.re);
    const im = Math.abs(z.im) === 1 ? '' : fmt(Math.abs(z.im));
    return (z.re ? fmt(z.re) + (z.im < 0 ? ' − ' : ' + ') : (z.im < 0 ? '−' : '')) + im + '<i>i</i>';
  }

  // Try to show a nice fraction / exact form for results
  function niceForm(v) {
    if (!isFinite(v) || Number.isInteger(v)) return null;
    for (let d = 2; d <= 1000; d++) {
      const n = Math.round(v * d);
      if (Math.abs(n / d - v) < 1e-10 * Math.max(1, Math.abs(v))) return (n < 0 ? '−' : '') + Math.abs(n) + '/' + d;
    }
    for (let d = 1; d <= 12; d++) for (let m = 2; m <= 99; m++) {
      if (Number.isInteger(Math.sqrt(m))) continue;
      const k = (v * d) / Math.sqrt(m), kr = Math.round(k);
      if (kr !== 0 && Math.abs(k - kr) < 1e-9 && Math.abs(kr) <= 99) {
        const s = (kr < 0 ? '−' : '') + (Math.abs(kr) === 1 ? '' : Math.abs(kr)) + '√' + m;
        return d === 1 ? s : s + '/' + d;
      }
    }
    return null;
  }

  // ---- Equation mode with coefficient tables (C / R fields) ----------------
  // C holds the coefficients. Simultaneous: n rows of n+1 numbers. Polynomial: degree+1 numbers.
  const VARS = ['x', 'y', 'z', 't'];
  function decodeEquationTable(f, sub) {
    const out = {};
    const coefs = f.C ? chunks(f.C, 20).map(decodeNumber20) : null;
    if (coefs && coefs.every((v) => v !== null)) {
      const k = coefs.length;
      const simN = { 6: 2, 12: 3, 20: 4 }[k];
      if (simN) {
        const rows = []; for (let r = 0; r < simN; r++) rows.push(coefs.slice(r * (simN + 1), (r + 1) * (simN + 1)));
        out.system = { n: simN, rows, solution: solveLinear(rows) };
      } else if (k >= 3 && k <= 5) {
        out.poly = { coefs, roots: polyRoots(coefs) };
      }
    }
    // the calculator's own results, in case the coefficients are missing
    if (f.R && /^EQ/.test(f.R)) {
      const nums = chunks(f.R.slice(3), 20).map(decodeNumber20);
      const vals = [];
      for (const v of nums) { if (v === null) break; vals.push(v); }
      out.results = vals;
      // Polynomials: the QR code has no coefficients, only the solutions (as real/imaginary pairs)
      // followed by the turning points (x, y). Rebuild the equation from those.
      if (!out.poly && !out.system && !['01', '02', '03'].includes(sub)) {
        const deg = { '04': 2, '05': 3, '06': 4 }[sub] || { 6: 2, 10: 3, 14: 4 }[vals.length];
        if (deg && vals.length >= 2 * deg) out.poly = rebuildPoly(vals, deg);
      }
    }
    out.subtype = sub;
    return out;
  }
  function rebuildPoly(vals, deg) {
    const roots = [];
    for (let i = 0; i < deg; i++) roots.push({ re: vals[2 * i], im: vals[2 * i + 1] });
    // expand (x - r1)(x - r2)... with complex arithmetic
    let c = [[1, 0]];
    for (const r of roots) {
      const next = Array.from({ length: c.length + 1 }, () => [0, 0]);
      c.forEach(([re, im], i) => {
        next[i][0] += re; next[i][1] += im;
        next[i + 1][0] -= re * r.re - im * r.im; next[i + 1][1] -= re * r.im + im * r.re;
      });
      c = next;
    }
    const monic = c.map(([re]) => re);
    const at = (x) => monic.reduce((acc, k) => acc * x + k, 0);
    // leading number from a turning point (x, y): y = a · monic(x).
    // Turning points come either as plain x, y (cubic) or as (x, 0), (y, 0) pairs (quadratic).
    let a = null;
    const extra = vals.slice(2 * deg);
    const layouts = [extra, extra.filter((_, i) => i % 2 === 0)];
    for (const ex of layouts) {
      for (let i = 0; i + 1 < ex.length && a === null; i += 2) {
        const m = at(ex[i]), cand = ex[i + 1] / m;
        if (Math.abs(m) > 1e-9 && isFinite(cand) && Math.abs(cand) > 1e-12) a = cand;
      }
      if (a !== null) break;
    }
    const sorted = roots.slice().sort((p, q) => (Math.abs(p.im) > 0) - (Math.abs(q.im) > 0) || p.re - q.re || q.im - p.im);
    if (a === null) return { roots: sorted, coefs: null }; // can't tell the leading number
    const coefs = monic.map((k) => { const v = parseFloat((a * k).toPrecision(10)); return Math.abs(v) < 1e-12 ? 0 : v; });
    return { coefs, roots: sorted };
  }

  function polyText(coefs) {
    const d = coefs.length - 1;
    let s = '';
    coefs.forEach((c, i) => {
      const p = d - i;
      if (!c) return;
      const a = Math.abs(c);
      const num = (a === 1 && p > 0) ? '' : numText(a);
      const term = num + (p === 0 ? '' : p === 1 ? 'x' : 'x^' + p);
      s += (c < 0 ? '-' : (s ? '+' : '')) + term;
    });
    return (s || '0') + '=0';
  }
  function linearText(row) {
    const n = row.length - 1;
    let s = '';
    row.slice(0, n).forEach((c, i) => {
      if (!c) return;
      const a = Math.abs(c);
      s += (c < 0 ? '−' : (s ? '+' : '')) + (a === 1 ? '' : fmt(a)) + `<i>${VARS[i]}</i>`;
    });
    return (s || '0') + '=' + fmt(row[n]);
  }

  // ---- Main entry ----------------------------------------------------------
  function decode(text) {
    const f = parseUrl(text);
    const modeNib = f.M ? parseInt(f.M[0], 16) : null;
    const out = {
      fields: f,
      modeCode: f.M ? f.M.slice(0, 2) : '?',
      mode: MODES[modeNib] || ('Unknown mode ' + (f.M ? f.M.slice(0, 2) : '?')),
      range: decodeRange(f.P),
      f: f.E !== undefined ? compileExpr(f.E) : null,
      g: f.G !== undefined ? compileExpr(f.G) : null,
      answer: decodeAnswer(f.Q),
      // settings: 4th digit of S is the angle unit (4 = degrees, 5 = radians)
      angle: f.S ? ({ 4: 'deg', 5: 'rad', 6: 'grad' }[f.S[3]] || null) : null,
    };
    if (out.mode === 'Equation' && (f.C || f.R)) {
      Object.assign(out, decodeEquationTable(f, f.M ? f.M.slice(2, 4) : ''));
      if (out.poly && out.poly.coefs) {
        out.f = compileText(polyText(out.poly.coefs));
      }
      if (out.system && out.system.n === 2) { // draw each equation as a line y = (c - a·x) / b
        const n2t = (v) => (v < 0 ? '(-' + numText(-v) + ')' : numText(v));
        const line = ([a, b, c]) => (b ? compileText(`(${n2t(c)}-${n2t(a)}x)/${n2t(b)}`) : null);
        out.f = line(out.system.rows[0]);
        out.g = line(out.system.rows[1]);
      }
    }
    return out;
  }

  const api = {
    decode, parseUrl, fieldsToText, compileExpr, compileText, astToText, astToHtml, decodeNumber9, decodeNumber20, decodeRange,
    decodeAnswer, solve, polyRoots, solveLinear, linearText, polyText, fmt, fmtComplex, niceForm, hexToBytes,
    integrate, derivative, TOKENS, TEMPLATES, MODES, VARS,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CasioQR = api;
})(typeof self !== 'undefined' ? self : this);
