// Tools sheet (B6): formula sheet, data booklet and a safe calculator. Lazy-loaded from the quiz top bar.
import { useState } from 'preact/hooks';
import { Md, Sheet } from '../ui.jsx';
import { evaluate, formatResult } from './calc.js';
import { SHEETS } from './sheets.js';

function SheetList({ groups }) {
  return (
    <div class="tool-sheet">
      {groups.map((g) => (
        <section class="tool-group">
          <h3>{g.title}</h3>
          <ul>{g.rows.map((r) => <li><Md text={r} inline /></li>)}</ul>
        </section>
      ))}
      <p class="muted tiny">Written by CAIE Cracker as a study aid. In the exam, use the booklet Cambridge gives you.</p>
    </div>
  );
}

const KEYS = [
  ['7', '8', '9', '÷', '('], ['4', '5', '6', '×', ')'], ['1', '2', '3', '-', '^'], ['0', '.', '×10^', '+', '!'],
  ['sin(', 'cos(', 'tan(', 'sqrt(', 'π'], ['ln(', 'log(', 'e', 'Ans', ','],
];

export function Calculator() {
  const [expr, setExpr] = useState('');
  const [deg, setDeg] = useState(true);
  const [ans, setAns] = useState(null);
  const [out, setOut] = useState('');
  const [err, setErr] = useState('');
  const [hist, setHist] = useState([]);
  function run() {
    try {
      const v = evaluate(expr, { deg, ans: ans ?? undefined });
      setAns(v); setOut(formatResult(v)); setErr('');
      setHist([{ expr, out: formatResult(v) }, ...hist].slice(0, 5));
    } catch (e) { setErr(e.message); setOut(''); }
  }
  const press = (k) => setExpr((x) => x + k);
  return (
    <div class="calc">
      <div class="calc-mode">
        <button class={`chip small ${deg ? 'on' : ''}`} onClick={() => setDeg(true)}>Degrees</button>
        <button class={`chip small ${!deg ? 'on' : ''}`} onClick={() => setDeg(false)}>Radians</button>
      </div>
      <input class="calc-input" type="text" inputmode="text" autocomplete="off" spellcheck={false} aria-label="Calculation"
        value={expr} onInput={(e) => setExpr(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); run(); } }} />
      <p class={`calc-out ${err ? 'form-error' : ''}`} aria-live="polite">{err || (out ? `= ${out}` : ' ')}</p>
      <div class="calc-keys">
        {KEYS.flat().map((k) => <button type="button" class="calc-key" onClick={() => press(k)}>{k}</button>)}
        <button type="button" class="calc-key wide" onClick={() => setExpr((x) => x.slice(0, -1))}>Delete</button>
        <button type="button" class="calc-key wide" onClick={() => { setExpr(''); setOut(''); setErr(''); }}>Clear</button>
        <button type="button" class="calc-key wide eq" onClick={run}>=</button>
      </div>
      {hist.length > 0 && (
        <ul class="calc-hist">{hist.map((h) => <li><button type="button" onClick={() => setExpr(h.expr)}>{h.expr} = <b>{h.out}</b></button></li>)}</ul>
      )}
      <p class="muted tiny">Also: asin, acos, atan, exp, abs, nCr(n,r), nPr(n,r), Phi(z) for the normal distribution.</p>
    </div>
  );
}

/** Which tools a part gets. 4024 Paper 1 is a non-calculator paper, so no calculator there. */
export function toolsFor(subject, component) {
  const s = SHEETS[subject];
  const calc = CALC_SUBJECTS.includes(subject) && !(subject === '4024' && Number(component) === 1);
  return { formula: !!s?.formula, data: !!s?.data, calc };
}
export const CALC_SUBJECTS = ['9702', '9701', '9709', '4024', '9700', '9708', '9609', '5054', '5070', '5090'];

export function ToolsSheet({ open, onClose, subject, component }) {
  const t = toolsFor(subject, component);
  const tabs = [t.formula && ['formula', 'Formula sheet'], t.data && ['data', 'Data booklet'], t.calc && ['calc', 'Calculator']].filter(Boolean);
  const [tab, setTab] = useState(tabs[0]?.[0] || 'calc');
  if (!open) return null;
  const s = SHEETS[subject] || {};
  return (
    <Sheet open={open} onClose={onClose} title="Tools">
      <div class="seg tools-tabs" role="tablist">
        {tabs.map(([id, label]) => <button role="tab" aria-selected={tab === id ? 'true' : 'false'} class={`seg-btn ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab === 'formula' && s.formula && <SheetList groups={s.formula} />}
      {tab === 'data' && s.data && <SheetList groups={s.data} />}
      {tab === 'calc' && t.calc && <Calculator />}
    </Sheet>
  );
}
