// The top bar's two sheets (design spec 11): pick a subject, and Help. Loaded on first tap.
import { useState } from 'preact/hooks';
import { Icon } from '../icons-more.jsx';
import { Sheet, SubjectTile } from '../kit.jsx';
import { SUBJECTS } from '../api.js';
import { Rubi } from '../mascots.jsx';

// The subject chosen here is the one Learn, Practice and the Arena use.
export function SubjectSheet({ open, onClose, subject, subjects, setSubject, onAddSubject }) {
  const [adding, setAdding] = useState(false);
  const mine = subjects || [];
  const others = SUBJECTS.filter((s) => !mine.some((m) => m.code === s.code));
  const pick = (c) => { setSubject(c); onClose(); };
  return (
    <Sheet open={open} onClose={() => { setAdding(false); onClose(); }} title="Your subjects">
      <div class="opt-list">
        {mine.map((s) => (
          <button class={`opt ${s.code === subject ? 'sel' : ''}`} aria-pressed={s.code === subject} onClick={() => pick(s.code)}>
            <SubjectTile subject={s} size={40} level /><span class="t">{s.name}<small>{s.level === 'O' ? 'O Level' : 'A Level'}</small></span>
            {s.code === subject && <Icon name="tick" size={20} />}
          </button>
        ))}
        {!adding && others.length > 0 && <button class="opt add" onClick={() => setAdding(true)}><span class="opt-ic"><Icon name="plus" /></span><span class="t">Add a subject</span></button>}
        {adding && others.map((s) => (
          <button class="opt" onClick={() => { onAddSubject?.(s.code); setAdding(false); onClose(); }}>
            <SubjectTile subject={s} size={40} level /><span class="t">{s.name}<small>{s.level === 'O' ? 'O Level' : 'A Level'}</small></span><Icon name="plus" size={20} />
          </button>
        ))}
      </div>
    </Sheet>
  );
}

// Help on every screen (Sachal: "Support option should be up front"). Rubi heads it.
export function HelpSheet({ open, onClose, go }) {
  const to = (r) => { onClose(); go(r); };
  return (
    <Sheet open={open} onClose={onClose} title="How can we help?">
      <div class="help-head"><Rubi size={64} /><p class="muted">Rubi rubs out problems. Pick one and we'll sort it.</p></div>
      <div class="opt-list">
        <button class="opt" onClick={() => to('help/new')}><span class="opt-ic blue"><Icon name="chat" /></span><span class="t">Ask support<small>An answer in minutes, a person if you need one</small></span><Icon name="chevron" size={18} /></button>
        <button class="opt" onClick={() => to('help/new?about=problem')}><span class="opt-ic amber"><Icon name="alert" /></span><span class="t">Report a problem<small>Something broken or wrong in a question</small></span><Icon name="chevron" size={18} /></button>
        <button class="opt" onClick={() => to('store')}><span class="opt-ic green"><Icon name="card" /></span><span class="t">Payments and credits<small>Plans, packs and your credit history</small></span><Icon name="chevron" size={18} /></button>
        <button class="opt" onClick={() => to('help')}><span class="opt-ic purple"><Icon name="help" /></span><span class="t">Help pages<small>Quick answers to common questions</small></span><Icon name="chevron" size={18} /></button>
      </div>
      <div class="safe-box"><Icon name="heart" size={18} /><span>Feeling overwhelmed? You can talk to someone now.</span> <button class="link" onClick={() => to('help/numbers')}>See helplines</button></div>
    </Sheet>
  );
}


// Keyboard shortcuts (spec 11 section 16), from ? or the keyboard button on a laptop or tablet.
const KEYS = [['A to D or 1 to 4', 'Pick an answer'], ['Enter', 'Check, then continue'], ['← →', 'Previous or next question'],
  ['M', 'Mark scheme'], ['Esc', 'Close a sheet, set, timer or code screen'], ['G then L, P, C, F or M', 'Go to Learn, Practice, Compete, Friends or Me'], ['?', 'This list']];
export function KeysSheet({ open, onClose }) {
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts">
      <dl class="keys-list">{KEYS.map(([k, v]) => <><dt><kbd>{k}</kbd></dt><dd>{v}</dd></>)}</dl>
      <p class="muted small">Keys do nothing while you are typing in a box.</p>
    </Sheet>
  );
}
