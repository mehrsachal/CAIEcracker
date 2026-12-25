// Result screen to UX spec 03 §4. Makes no network request of its own: everything comes from the
// pp_complete_session response, the questions already loaded, and AI checks that were still running.
//
// Slots for other helpers (all optional, read from the pp_complete_session response `res`):
//   res.lines        [{ kind: 'badge'|'peer'|'next_badge'|'streak', text, action?: { label, cfg } }] (engine)
//   res.predicted    { line, target, subject_line } predicted grade card for timed papers (engine, C5)
//   res.next_action  { label, cfg } the primary next step (engine, Focus next)
//   res.peak         true at a peak (new best, full paper, 7 day streak, badge, duel win): shows Share
//   res.headline     a fact headline from the engine ("New best on Moments")
// Props: ghostLine ({ kind: 'ghost', text }) from the arena helper (E12, papers only), onShare, onNext.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Btn, Nib } from '../ui.jsx';
import { aiAll, aiSubscribe } from './aiStore.js';
import { pacingLine, pickLines } from './lines.js';
import { track } from './track.js';
import { ReviewSheet, partLabel } from '../screens/Player.jsx';

export function Results({ data, onDone, onRetry, onNext, onShare, ghostLine = null, me = null, onCredits }) {
  const { res, attempts, questions, cfg } = data;
  const [open, setOpen] = useState(null);
  const [checks, setChecks] = useState(() => aiAll());
  useEffect(() => { track('result_view', { mode: cfg.mode }); return aiSubscribe((c) => setChecks(c)); }, []);
  const byId = useMemo(() => new Map(questions.map((q) => [q.past_question_id, q])), [questions]);

  // Marks that landed after saving (B1) update the numbers in place.
  const late = {};
  let sessionMarks = null;
  attempts.forEach((a) => {
    const c = checks[a.past_question_id];
    if (c?.attached && c.attached.marks_awarded != null) {
      late[a.past_question_id] = Number(c.attached.marks_awarded);
      sessionMarks = Number(c.attached.session_marks);
    }
  });
  const pending = attempts.filter((a) => { const c = checks[a.past_question_id]; return c && (c.state === 'queued' || c.state === 'running'); }).length;
  const marks = sessionMarks ?? Number(res.marks_awarded);
  const max = Number(res.marks_max);
  const pct = max ? Math.round((marks / max) * 100) : 0;
  const mood = pct >= 70 ? 'celebrate' : pct >= 40 ? 'happy' : 'keepgoing';
  const headline = res.headline || (cfg.mode === 'paper' && res.mode === 'paper' ? 'Full paper finished' : `${marks} of ${max} marks`);

  const pace = pacingLine(attempts, questions, partLabel);
  const lines = pickLines([...(res.lines || []), pace, ghostLine].filter(Boolean));
  const next = res.next_action || null;

  return (
    <div class="screen results">
      <div class="result-hero">
        <Nib size={96} mood={mood} class="center" />
        <h1 class="result-headline">{headline}</h1>
        <p class="result-score"><b>{marks}/{max}</b> <span class="muted">marks</span> <span class="muted small">{pct}%</span></p>
        {pending > 0 && (
          <div class="pending-ai">
            <p class="small">{pending} answer{pending === 1 ? '' : 's'} still being checked</p>
            <div class="bar indeterminate"><div class="bar-fill" /></div>
          </div>
        )}
        {res.saved != null && res.sent != null && res.saved < res.sent && (
          <p class="muted small center">{res.sent - res.saved} question{res.sent - res.saved === 1 ? '' : 's'} had expired and were not counted.</p>
        )}
      </div>

      {res.predicted && (
        <div class="card predicted">
          <p><b>{res.predicted.line}</b></p>
          {res.predicted.target && <p class="muted small">{res.predicted.target}</p>}
          {res.predicted.subject_line && <p class="small">{res.predicted.subject_line}</p>}
        </div>
      )}

      {lines.length > 0 && (
        <div class="result-lines">
          {lines.map((l) => (
            <div class={`card line line-${l.kind}`}>
              <p>{l.text}</p>
              {l.action && <Btn kind="secondary" onClick={() => { track('result_action', { kind: l.kind }); (onNext || onRetry)?.(l.action.cfg); }}>{l.action.label}</Btn>}
            </div>
          ))}
        </div>
      )}
      {(res.rewards || []).map((r) => <div class="card line line-reward">{r.streak} day streak: {r.credits} free credit{r.credits === 1 ? '' : 's'} added.</div>)}

      <div class="result-actions">
        {next
          ? <Btn class="block" onClick={() => { track('result_action', { kind: 'next' }); (onNext || onRetry)?.(next.cfg); }}>{next.label}</Btn>
          : cfg.mode !== 'paper' && <Btn class="block" onClick={() => { track('result_action', { kind: 'more' }); onRetry?.(); }}>Do 5 more</Btn>}
        {res.peak && onShare && <Btn kind="secondary" class="block" onClick={() => { track('share_open', {}); onShare(data); }}>Share</Btn>}
        <Btn kind="quiet" class="block" onClick={onDone}>Done</Btn>
      </div>

      <h3 class="section-title">Your answers</h3>
      <ul class="result-list">
        {attempts.map((a) => {
          const q = byId.get(a.past_question_id);
          if (!q) return null;
          const qmax = q.marks || 1;
          const got = late[a.past_question_id] ?? Number(a.marks_awarded);
          const glyph = got >= qmax ? '✓' : got > 0 ? '½' : '–';
          const c = checks[a.past_question_id];
          return (
            <li class="tap" onClick={() => setOpen({ q, answer: a.answer, marks_awarded: got, marks_max: qmax, extras: data.extras?.[a.past_question_id] })}>
              <span class={`glyph ${got >= qmax ? 'earned' : got > 0 ? 'partial' : 'missed'}`}>{glyph}</span>
              <span class="small">{partLabel(q)}{q.topic_title ? ` · ${q.topic_title}` : ''}{c && (c.state === 'queued' || c.state === 'running') ? ' · checking' : ''}</span>
              <b>{got}/{qmax}</b><span class="go">›</span>
            </li>
          );
        })}
      </ul>
      <ReviewSheet item={open} onClose={() => setOpen(null)} me={me} onCredits={onCredits} />
    </div>
  );
}
