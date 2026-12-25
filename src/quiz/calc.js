// Safe scientific calculator (B6). A small parser: no eval, no Function, no property lookups.
// Only numbers, + - * / ^ !, brackets, commas and the names in FUNCS and CONSTS are accepted.

const FUNCS = {
  sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, sinh: 1, cosh: 1, tanh: 1,
  sqrt: 1, cbrt: 1, ln: 1, log: 1, exp: 1, abs: 1, Phi: 1, nCr: 2, nPr: 2,
};
const CONSTS = { pi: Math.PI, e: Math.E };

function factorial(n) {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('Factorial needs a whole number from 0 to 170');
  let r = 1;
  for (let k = 2; k <= n; k++) r *= k;
  return r;
}

// Standard normal cumulative distribution (Abramowitz and Stegun 26.2.17, error under 1e-7).
function phi(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

function tokenize(src) {
  const s = String(src || '')
    .replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/π/g, 'pi').replace(/√/g, 'sqrt');
  if (s.length > 200) throw new Error('That is too long');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === ' ') { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[A-Za-z]+/.exec(s.slice(i));
    if (id) {
      const w = id[0];
      if (Object.prototype.hasOwnProperty.call(FUNCS, w)) out.push({ t: 'fn', v: w });
      else if (Object.prototype.hasOwnProperty.call(CONSTS, w)) out.push({ t: 'num', v: CONSTS[w] });
      else if (w === 'Ans' || w === 'ans') out.push({ t: 'ans' });
      else throw new Error(`Unknown name: ${w}`);
      i += w.length;
      continue;
    }
    if ('+-*/^(),!'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    throw new Error(`Can't use "${ch}"`);
  }
  return out;
}

/**
 * Grammar (lowest to highest):
 *   expr   := term (('+' | '-') term)*
 *   term   := unary (('*' | '/') unary | implicit-multiply unary)*
 *   unary  := '-' unary | '+' unary | power
 *   power  := post ('^' unary)?          (right-associative; -3^2 = -9)
 *   post   := atom '!'*
 *   atom   := number | Ans | fn '(' args ')' | '(' expr ')'
 */
export function evaluate(src, opts = {}) {
  const toks = tokenize(src);
  if (!toks.length) throw new Error('Type a sum first');
  const deg = !!opts.deg;
  const toRad = (x) => (deg ? (x * Math.PI) / 180 : x);
  const fromRad = (x) => (deg ? (x * 180) / Math.PI : x);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;
  const eat = (v) => { if (!isOp(v)) throw new Error(v === ')' ? 'A bracket is missing' : `Expected ${v}`); p++; };

  function call(name, args) {
    const need = FUNCS[name];
    if (args.length !== need) throw new Error(`${name} needs ${need} number${need === 1 ? '' : 's'}`);
    const [x, y] = args;
    switch (name) {
      case 'sin': return Math.sin(toRad(x));
      case 'cos': return Math.cos(toRad(x));
      case 'tan': return Math.tan(toRad(x));
      case 'asin': return fromRad(Math.asin(x));
      case 'acos': return fromRad(Math.acos(x));
      case 'atan': return fromRad(Math.atan(x));
      case 'sinh': return Math.sinh(x);
      case 'cosh': return Math.cosh(x);
      case 'tanh': return Math.tanh(x);
      case 'sqrt': return Math.sqrt(x);
      case 'cbrt': return Math.cbrt(x);
      case 'ln': return Math.log(x);
      case 'log': return Math.log10(x);
      case 'exp': return Math.exp(x);
      case 'abs': return Math.abs(x);
      case 'Phi': return phi(x);
      case 'nCr': return factorial(x) / (factorial(y) * factorial(x - y));
      case 'nPr': return factorial(x) / factorial(x - y);
      default: throw new Error('Unknown function');
    }
  }

  function atom() {
    const tk = peek();
    if (!tk) throw new Error('The sum ends too soon');
    if (tk.t === 'num') { p++; return tk.v; }
    if (tk.t === 'ans') {
      p++;
      if (typeof opts.ans !== 'number' || !Number.isFinite(opts.ans)) throw new Error('No answer yet');
      return opts.ans;
    }
    if (tk.t === 'fn') {
      p++;
      eat('(');
      const args = [expr()];
      while (isOp(',')) { p++; args.push(expr()); }
      eat(')');
      return call(tk.v, args);
    }
    if (isOp('(')) { p++; const v = expr(); eat(')'); return v; }
    throw new Error('Something is missing');
  }
  function post() {
    let v = atom();
    while (isOp('!')) { p++; v = factorial(v); }
    return v;
  }
  function power() {
    const b = post();
    if (isOp('^')) { p++; return b ** unary(); }
    return b;
  }
  function unary() {
    if (isOp('-')) { p++; return -unary(); }
    if (isOp('+')) { p++; return unary(); }
    return power();
  }
  const startsAtom = () => { const tk = peek(); return tk && (tk.t === 'num' || tk.t === 'ans' || tk.t === 'fn' || (tk.t === 'op' && tk.v === '(')); };
  function term() {
    let v = unary();
    for (;;) {
      if (isOp('*')) { p++; v *= unary(); } else if (isOp('/')) { p++; v /= unary(); } else if (startsAtom()) { v *= unary(); } else break;
    }
    return v;
  }
  function expr() {
    let v = term();
    for (;;) {
      if (isOp('+')) { p++; v += term(); } else if (isOp('-')) { p++; v -= term(); } else break;
    }
    return v;
  }
  const v = expr();
  if (p !== toks.length) throw new Error('Check the sum: something is left over');
  if (typeof v !== 'number' || Number.isNaN(v)) throw new Error('Not a real number');
  return v;
}

/** Shows a result the way a scientific calculator would (10 significant figures). */
export function formatResult(v) {
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e10 || a < 1e-6) {
    const [m, e] = v.toExponential(9).split('e');
    return `${String(Number(m))}×10^${Number(e)}`;
  }
  return String(Number(v.toPrecision(10)));
}
