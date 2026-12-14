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
    0xA5: { s: '=', k: 'eq' },
    0xA6: { s: '+', k: 'op', v: '+' },
    0xA7: { s: '−', k: 'op', v: '-' },
    0xA8: { s: '×', k: 'op', v: '*' },
    0xA9: { s: '÷', k: 'op', v: '/' },
    0xC0: { s: '−', k: 'neg' },
    0x60: { s: '(', k: 'lp' },
    0xD0: { s: ')', k: 'rp' },
    // functions that include their own opening bracket
    0x77: { s: 'sin(', k: 'fn', v: 'sin' },
    0x78: { s: 'cos(', k: 'fn', v: 'cos' },
    0x79: { s: 'tan(', k: 'fn', v: 'tan' },
    0x7D: { s: 'log(', k: 'fn', v: 'log' },
    0x75: { s: 'ln(', k: 'fn', v: 'ln' },
  };

  // Templates: code followed by boxes (1A..1B), multi-box ones wrapped in 1D..1E
  const TEMPLATES = {
    0xC9: { name: 'pow', boxes: 1 },   // x^□ (applies to what comes before)
    0x74: { name: 'sqrt', boxes: 1 },  // √□
    0x68: { name: 'abs', boxes: 1 },   // Abs(□)
    0xC8: { name: 'frac', boxes: 2 },  // □/□
    0xCA: { name: 'root', boxes: 2 },  // ⁿ√□  (index, radicand)
  };

  const MODES = { 0xC4: 'Calculate', 0x88: 'Table', 0x45: 'Equation' };

  const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

  // ---- URL -> fields ---------------------------------------------------
  function parseUrl(text) {
    text = String(text || '').trim();
    const m = text.match(/[?&]q=([^#&\s]*)/i);
    const q = m ? m[1] : text; // also accept just the q=... part
    const fields = {};
    q.split(/\+|%20| /).forEach((part) => {
      const mm = part.match(/^([A-Za-z])-([0-9A-Fa-f]*)$/);
      if (mm) fields[mm[1].toUpperCase()] = mm[2].toUpperCase();
    });
    if (!fields.E && !fields.M) throw new Error('This doesn\'t look like a Casio calculator QR code.');
    return fields;
  }

  function hexToBytes(h) {
    const out = [];
    for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  }

  // ---- Table range numbers (P field): 6 digits + 3-digit exponent code ----
  // exponent code = 100 + exponent, plus 500 when the number is negative.
  //   100000100 = 1, 500000099 = 0.5, 100000601 = -10, 000000000 = 0
  function decodeNumber9(s) {
    const digits = s.slice(0, 6);
    let code = parseInt(s.slice(6, 9), 10);
    if (/^0+$/.test(digits)) return 0;
    const neg = code >= 500;
    if (neg) code -= 500;
    const exp = code - 100;
    let v = parseFloat(digits[0] + '.' + digits.slice(1)) * Math.pow(10, exp);
    v = parseFloat(v.toPrecision(10));
    return neg ? -v : v;
  }

  function decodeRange(p) {
    if (!p || p.length < 27) return null;
    return { start: decodeNumber9(p.slice(0, 9)), end: decodeNumber9(p.slice(9, 18)), step: decodeNumber9(p.slice(18, 27)) };
  }

  // ---- Bytes -> layout tree ----------------------------------------------
  // item: { t:'tok', code } | { t:'tpl', code, boxes:[ [items], ... ] }
  function buildTree(bytes) {
    let i = 0;
    const unknown = new Set();
    function readBox() {
      // expects bytes[i] === 0x1A
      i++;
      const items = readSeq(0x1B);
      i++; // skip 1B
      return items;
    }
    function readSeq(stop) {
      const items = [];
      while (i < bytes.length && bytes[i] !== stop) {
        const b = bytes[i];
        if (b === 0x1B || b === 0x1E) { i++; continue; } // stray closer
        i++;
        if (bytes[i] === 0x1D) { // multi-box template
          i++;
          const boxes = [];
          while (i < bytes.length && bytes[i] === 0x1A) boxes.push(readBox());
          if (bytes[i] === 0x1E) i++;
          if (!TEMPLATES[b]) unknown.add(b);
          items.push({ t: 'tpl', code: b, boxes });
        } else if (bytes[i] === 0x1A && (TEMPLATES[b] || !TOKENS[b])) { // single-box template
          const boxes = [readBox()];
          if (!TEMPLATES[b]) unknown.add(b);
          items.push({ t: 'tpl', code: b, boxes });
        } else {
          if (!TOKENS[b]) unknown.add(b);
          items.push({ t: 'tok', code: b });
        }
      }
      return items;
    }
    const tree = readSeq(-1);
    return { tree, unknown: [...unknown] };
  }

  // ---- Layout tree -> HTML (pretty display) ------------------------------
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  function toHtml(items) {
    return items.map((it) => {
      if (it.t === 'tok') {
        const tk = TOKENS[it.code];
        if (!tk) return `<span class="unk">[${hex2(it.code)}]</span>`;
        if (tk.k === 'var') return '<i>x</i>';
        return esc(tk.s);
      }
      const b = it.boxes.map(toHtml);
      switch (it.code) {
        case 0xC9: return `<sup>${b[0]}</sup>`;
        case 0x74: return `√<span class="ov">${b[0]}</span>`;
        case 0x68: return `|${b[0]}|`;
        case 0xC8: return `<span class="frac"><span>${b[0]}</span><span>${b[1]}</span></span>`;
        case 0xCA: return `<sup class="idx">${b[0]}</sup>√<span class="ov">${b[1]}</span>`;
        default: return `<span class="unk">[${hex2(it.code)}]</span>(${b.join(', ')})`;
      }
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
      else if (tpl.name === 'root') { out.push({ k: 'fn', v: 'root' }); flatten(it.boxes[0] || [], out); out.push({ k: 'comma' }); flatten(it.boxes[1] || [], out); out.push({ k: 'rp' }); }
      else { out.push({ k: 'fn', v: tpl.name }); flatten(it.boxes[0] || [], out); out.push({ k: 'rp' }); }
    }
    return out;
  }

  // ---- Parser (Casio priority: implicit × binds tighter than × and ÷) ------
  // Produces an AST; evaluate with evalAst(ast, x, degrees).
  function parseTokens(toks) {
    // merge digits into numbers
    const t = [];
    for (let i = 0; i < toks.length; i++) {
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
    const startsFactor = (tk) => tk && (tk.k === 'num' || tk.k === 'var' || tk.k === 'const' || tk.k === 'lp' || tk.k === 'fn');

    function expr() {
      let a = term();
      while (peek() && peek().k === 'op' && (peek().v === '+' || peek().v === '-')) {
        const op = t[p++].v; a = { op, a, b: term() };
      }
      return a;
    }
    function term() {
      let a = implicit();
      while (peek() && peek().k === 'op' && (peek().v === '*' || peek().v === '/')) {
        const op = t[p++].v; a = { op, a, b: implicit() };
      }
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
    function power() {
      let a = primary();
      while (peek() && peek().k === 'op' && peek().v === '^') {
        p++;
        let neg = false;
        while (peek() && peek().k === 'neg') { p++; neg = !neg; } // allow x^-1
        let b = primary();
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
      if (tk.k === 'lp') { const e = expr(); closeParen(); return e; }
      if (tk.k === 'fn') {
        if (tk.noParen) return { fn: tk.v, args: [power()] }; // typed "√2" or "sin x"
        const args = [expr()];
        while (peek() && peek().k === 'comma') { p++; args.push(expr()); }
        closeParen();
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

  function evalAst(n, x, deg) {
    if (n.num !== undefined) return n.num;
    if (n.x) return x;
    if (n.fn) {
      const a = n.args.map((m) => evalAst(m, x, deg));
      const r = deg ? Math.PI / 180 : 1;
      switch (n.fn) {
        case 'sin': return cleanTrig(Math.sin(a[0] * r));
        case 'cos': return cleanTrig(Math.cos(a[0] * r));
        case 'tan': {
          if (deg && Math.abs(((a[0] % 180) + 180) % 180 - 90) < 1e-9) return NaN;
          return cleanTrig(Math.tan(a[0] * r));
        }
        case 'log': return a.length > 1 ? Math.log(a[1]) / Math.log(a[0]) : Math.log10(a[0]);
        case 'ln': return Math.log(a[0]);
        case 'sqrt': return Math.sqrt(a[0]);
        case 'abs': return Math.abs(a[0]);
        case 'root': return nthRoot(a[1], a[0]);
        case 'cbrt': return nthRoot(a[0], 3);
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
  function cleanTrig(v) { return Math.abs(v) < 1e-12 ? 0 : v; }
  function nthRoot(v, n) {
    if (v < 0 && Number.isInteger(n) && n % 2 !== 0) return -Math.pow(-v, 1 / n);
    return Math.pow(v, 1 / n);
  }

  function usesX(n) {
    if (!n) return false;
    if (n.x) return true;
    if (n.args) return n.args.some(usesX);
    return usesX(n.a) || usesX(n.b);
  }

  // Compile one expression field (hex) into { html, fn, error, unknown, usesX }
  function compileExpr(hex) {
    const bytes = hexToBytes(hex || '');
    const { tree, unknown } = buildTree(bytes);
    const res = { html: toHtml(tree), unknown, hex };
    try {
      // split on "=" (Equation mode): solve lhs - rhs = 0
      const eqAt = tree.findIndex((it) => it.t === 'tok' && it.code === 0xA5);
      if (eqAt >= 0) {
        const l = parseTokens(flatten(tree.slice(0, eqAt)));
        const r = parseTokens(flatten(tree.slice(eqAt + 1)));
        res.isEquation = true;
        res.ast = { op: '-', a: l, b: r };
        res.lhsAst = l; res.rhsAst = r;
      } else {
        res.ast = parseTokens(flatten(tree));
      }
      res.usesX = usesX(res.ast);
      res.fn = (x, deg) => evalAst(res.ast, x, deg);
      res.text = res.isEquation ? astToText(res.lhsAst) + '=' + astToText(res.rhsAst) : astToText(res.ast);
    } catch (e) {
      res.error = e.message;
      res.text = '';
    }
    if (!bytes.length) { res.empty = true; delete res.error; }
    return res;
  }


  // ---- Typed text -> tokens ---------------------------------------------------
  // Accepts things like: x^2-3x+2   2sin(x)   √(x)+1   (x+1)/2   abs(x)   pi*x   x²
  const TEXT_FNS = [
    ['sqrt', 'sqrt'], ['cbrt', 'cbrt'], ['root', 'root'], ['abs', 'abs'],
    ['sin', 'sin'], ['cos', 'cos'], ['tan', 'tan'], ['log', 'log'], ['ln', 'ln'],
    ['√', 'sqrt'], ['∛', 'cbrt'],
  ];
  function tokenizeText(str) {
    const s = String(str).replace(/²/g, '^2').replace(/³/g, '^3');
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
          if (fm[1] === 'root') throw new Error('Write root(n, x), e.g. root(4, x)');
          out.push({ k: 'fn', v: fm[1], s: fm[0], noParen: true });
        }
        continue;
      }
      if (low.startsWith('pi')) { out.push({ k: 'const', v: Math.PI, s: 'π' }); i += 2; continue; }
      i++;
      if (c === 'π') out.push({ k: 'const', v: Math.PI, s: 'π' });
      else if (c === 'e' || c === 'E') out.push({ k: 'const', v: Math.E, s: 'e' });
      else if (c === 'x' || c === 'X') out.push({ k: 'var', s: 'x' });
      else if (c === '+') out.push({ k: 'op', v: '+', s: '+' });
      else if (c === '-' || c === '−' || c === '–') out.push(prevAllowsNeg() ? { k: 'neg', s: '−' } : { k: 'op', v: '-', s: '−' });
      else if (c === '*' || c === '×' || c === '·') out.push({ k: 'op', v: '*', s: '×' });
      else if (c === '/' || c === '÷') out.push({ k: 'op', v: '/', s: '÷' });
      else if (c === '^') out.push({ k: 'op', v: '^', s: '^' });
      else if (c === '(' || c === '[') out.push({ k: 'lp', s: '(' });
      else if (c === ')' || c === ']') out.push({ k: 'rp', s: ')' });
      else if (c === ',') out.push({ k: 'comma', s: ',' });
      else if (c === '=') out.push({ k: 'eq', s: '=' });
      else throw new Error('I don\'t understand "' + c + '"');
    }
    return out;
  }

  // ---- AST -> text (editable) and AST -> HTML (pretty) ---------------------
  function prec(n) {
    if (n.num !== undefined) return n.num < 0 ? 4 : 6;
    if (n.x || n.fn) return 6;
    switch (n.op) {
      case '+': case '-': return 1;
      case '*': return n.implicit ? 3 : 2;
      case '/': return 2;
      case 'neg': return 4;
      case '^': return 5;
    }
    return 6;
  }
  const numText = (v) => {
    let s = parseFloat(v.toPrecision(12)).toString();
    if (/e/.test(s)) { const [m, e] = s.split('e'); s = m + '*10^(' + parseInt(e, 10) + ')'; }
    return s;
  };
  function printAst(n, H) {
    const P = (s) => '(' + s + ')';
    const sub = (m) => printAst(m, H);
    const wrap = (m, cond) => (cond ? P(sub(m)) : sub(m));
    if (n.num !== undefined) {
      if (n.name) return n.name;
      const t = numText(Math.abs(n.num));
      return n.num < 0 ? (H ? '−' : '-') + t : t;
    }
    if (n.x) return H ? '<i>x</i>' : 'x';
    if (n.fn) {
      const a = n.args.map(sub);
      if (n.fn === 'sqrt') return H ? `√<span class="ov">${a[0]}</span>` : `√(${a[0]})`;
      if (n.fn === 'cbrt') return H ? `<sup class="idx">3</sup>√<span class="ov">${a[0]}</span>` : `∛(${a[0]})`;
      if (n.fn === 'root') {
        if (!H && printAst(n.args[0], false) === '3') return `∛(${a[1]})`;
        return H ? `<sup class="idx">${a[0]}</sup>√<span class="ov">${a[1]}</span>` : `root(${a[0]},${a[1]})`;
      }
      if (n.fn === 'abs') return H ? `|${a[0]}|` : `abs(${a[0]})`;
      return n.fn + '(' + a.join(',') + ')';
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
    res.usesX = usesX(res.ast);
    res.fn = (x, deg) => evalAst(res.ast, x, deg);
    return res;
  }

  // Compile something the user typed
  function compileText(str) {
    const res = { text: String(str || ''), unknown: [] };
    if (!res.text.trim()) { res.empty = true; res.html = ''; return res; }
    try {
      finishCompiled(res, tokenizeText(res.text));
      res.html = res.isEquation ? astToHtml(res.lhsAst) + '=' + astToHtml(res.rhsAst) : astToHtml(res.ast);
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
    // fine scan near 0, coarser further out
    const pts = [];
    for (let x = lo; x <= hi; x += (Math.abs(x) < 20 ? 0.01 : 0.5)) pts.push(x);
    let px = pts[0], pv = fn(px, deg);
    for (let i = 1; i < pts.length; i++) {
      const x = pts[i], v = fn(x, deg);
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
      px = x; pv = v;
    }
    // double roots (touching zero): local minima of |f| near 0
    for (let i = 1; i < pts.length - 1; i++) {
      const a = Math.abs(fn(pts[i - 1], deg)), b = Math.abs(fn(pts[i], deg)), c = Math.abs(fn(pts[i + 1], deg));
      if (b <= a && b <= c && b < 1e-3) {
        let l = pts[i - 1], r = pts[i + 1];
        for (let k = 0; k < 100; k++) { // golden-section on |f|
          const m1 = l + (r - l) / 3, m2 = r - (r - l) / 3;
          if (Math.abs(fn(m1, deg)) < Math.abs(fn(m2, deg))) r = m2; else l = m1;
        }
        const m = (l + r) / 2;
        if (Math.abs(fn(m, deg)) < 1e-10) add(m);
      }
    }
    return roots.sort((a, b) => a - b);
  }

  // ---- Number formatting like the calculator (10 significant digits) -------
  function fmt(v) {
    if (v === undefined || v === null || Number.isNaN(v)) return 'ERROR';
    if (!isFinite(v)) return 'ERROR';
    if (Math.abs(v) < 1e-12) return '0';
    const a = Math.abs(v);
    if (a >= 1e10 || a < 1e-9) {
      const [m, e] = v.toExponential(9).split('e');
      return m.replace(/\.?0+$/, '') + '×10^' + parseInt(e, 10);
    }
    let s = parseFloat(v.toPrecision(10)).toString();
    if (s.includes('e')) s = v.toFixed(10).replace(/\.?0+$/, '');
    return s.replace('-', '−');
  }

  // Try to show a nice fraction / exact form for results
  function niceForm(v) {
    if (!isFinite(v) || Number.isInteger(v)) return null;
    for (let d = 2; d <= 1000; d++) {
      const n = Math.round(v * d);
      if (Math.abs(n / d - v) < 1e-10 * Math.max(1, Math.abs(v))) return (n < 0 ? '−' : '') + Math.abs(n) + '/' + d;
    }
    // k√m / d forms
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

  // ---- Main entry ----------------------------------------------------------
  function decode(text) {
    const f = parseUrl(text);
    const modeByte = f.M ? parseInt(f.M.slice(0, 2), 16) : null;
    const out = {
      fields: f,
      modeCode: f.M ? f.M.slice(0, 2) : '?',
      mode: MODES[modeByte] || ('Unknown mode ' + (f.M ? f.M.slice(0, 2) : '?')),
      range: decodeRange(f.P),
      f: f.E !== undefined ? compileExpr(f.E) : null,
      g: f.G !== undefined ? compileExpr(f.G) : null,
    };
    return out;
  }

  const api = { decode, parseUrl, compileExpr, compileText, astToText, astToHtml, decodeNumber9, decodeRange, solve, fmt, niceForm, hexToBytes, TOKENS, TEMPLATES, MODES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CasioQR = api;
})(typeof self !== 'undefined' ? self : this);
