// Question aids: syllabus badge (B12), hint ladder (B9) and keyword bingo (B8).
// The data comes from app_question_extras in one call per quiz; parts without data show nothing.
import { useState } from 'preact/hooks';
import { Md } from '../ui.jsx';
import { bingo } from './lines.js';

/** Shown only where it matters: a changed or retired syllabus point. */
export function SyllabusBadge({ s }) {
  if (!s || !['tweaked', 'retired'].includes(s.status)) return null;
  const text = s.status === 'retired' ? 'Not in the current syllabus' : 'Syllabus changed';
  return <span class={`chip small syl syl-${s.status}`} title={s.note || ''}>{text}</span>;
}

const STEP_NAME = ['Topic', 'Formula or idea', 'First line'];

/** Three steps, one at a time, only when the student asks. Practice only: exam mode never shows it. */
export function HintLadder({ hints, used = 0, onUse }) {
  const list = Array.isArray(hints) ? hints.slice(0, 3) : [];
  const [open, setOpen] = useState(used > 0);
  if (!list.length) return null;
  const n = Math.min(used, list.length);
  return (
    <div class="hints">
      {!open
        ? <button type="button" class="quiet-link" onClick={() => setOpen(true)}>Need a hint?</button>
        : (
          <>
            {list.slice(0, n).map((h, k) => <p class="hint-step"><b>{STEP_NAME[k] || `Hint ${k + 1}`}:</b> <Md text={typeof h === 'string' ? h : h.md} inline /></p>)}
            {n < list.length && <button type="button" class="quiet-link" onClick={() => onUse(n + 1)}>{n === 0 ? 'Show hint 1 of 3' : `Show hint ${n + 1} of ${list.length}`}</button>}
          </>
        )}
    </div>
  );
}

/**
 * Keyword bingo for typed answers: shows how many key terms the answer uses and which ones, without showing
 * the ones still missing (that would give the mark scheme away before checking).
 */
export function KeywordBingo({ keywords, text }) {
  const [on, setOn] = useState(false);
  const res = bingo(keywords, text);
  if (!res.length || !String(text || '').trim()) return null;
  const hits = res.filter((r) => r.hit);
  return (
    <div class="bingo">
      <button type="button" class="quiet-link" onClick={() => setOn(!on)} aria-expanded={on ? 'true' : 'false'}>Key words used: {hits.length} of {res.length}</button>
      {on && (
        <div class="bingo-row" aria-live="polite">
          {res.map((r) => (r.hit ? <span class="chip small earned">{r.word}</span> : <span class="chip small dot" aria-label="not used yet">•</span>))}
        </div>
      )}
    </div>
  );
}
