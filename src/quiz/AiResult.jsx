// AI check result with the mark-scheme diff (B4) and "Question this mark" (B5).
import { useEffect, useState } from 'preact/hooks';
import { reportMark } from '../api.js';
import { Btn, Md, Sheet } from '../ui.jsx';
import { aiGet, aiRecheckFor, aiSubscribe } from './aiStore.js';

/** Re-renders when this part's AI check changes. */
export function useAi(pid) {
  const [c, setC] = useState(() => aiGet(pid));
  useEffect(() => { setC(aiGet(pid)); return aiSubscribe(() => setC(aiGet(pid))); }, [pid]);
  return c;
}

const words = (s, n) => { const w = String(s || '').split(/\s+/).filter(Boolean); return w.length > n ? w.slice(0, n).join(' ') + '…' : w.join(' '); };

/** One row per mark point: the code, the point, and the student's own words as earned, too vague or missing. */
export function DiffRows({ points }) {
  if (!points?.length) return null;
  return (
    <ul class="diff">
      {points.map((p) => {
        const kind = p.awarded ? 'earned' : p.vague ? 'partial' : 'missed';
        return (
          <li class={`diff-row ${kind}`}>
            <span class="ms-code">{p.mark || '•'}</span>
            <span class="diff-body">
              <span class="diff-point"><Md text={p.point} inline /></span>
              {kind === 'earned' && p.evidence && <span class="quote earned">“{words(p.evidence, 18)}”</span>}
              {kind === 'partial' && <><span class="quote partial">“{words(p.near, 14)}”</span><span class="diff-why">Too vague: {words(p.comment, 8)}</span></>}
              {kind === 'missed' && <span class="quote missed">Not in your answer</span>}
            </span>
            <span class="diff-glyph" aria-label={kind === 'earned' ? 'earned' : kind === 'partial' ? 'too vague' : 'not earned'}>{kind === 'earned' ? '✓' : kind === 'partial' ? '½' : '–'}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ReadBack({ r }) {
  if (!r || !String(r.transcription || '').trim()) return null;
  return (
    <details class="readback" open={!!(r.illegible && r.illegible.length)}>
      <summary>What the AI read from your photo</summary>
      <pre class="readback-text">{r.transcription}</pre>
      {r.illegible?.length > 0 && <p class="small form-error">Couldn't read: {r.illegible.join('; ')}</p>}
    </details>
  );
}

const REASONS = [
  ['mark_too_low', 'My answer deserved more marks'],
  ['mark_too_high', 'It gave me marks I did not earn'],
  ['misread', 'It read my writing wrong'],
  ['mark_scheme_wrong', 'The mark scheme looks wrong'],
  ['question_problem', 'Something is wrong with the question'],
  ['other', 'Something else'],
];

/** "Question this mark": one free re-check, or a report into the admin queue with a fixed reason. */
export function QuestionMarkSheet({ open, onClose, pid, checkId }) {
  const c = useAi(pid);
  const [reason, setReason] = useState(null);
  const [sent, setSent] = useState(null);
  const [err, setErr] = useState(null);
  if (!open) return null;
  const rc = c?.recheck;
  async function send() {
    setErr(null);
    try { const r = await reportMark(pid, checkId || c?.id || null, reason); setSent(r?.already ? 'already' : 'sent'); } catch (e) { setErr(e.message); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Question this mark">
      {checkId !== null && c?.state === 'done' && (
        <div class="qm-block">
          <p><b>Re-check once, free.</b> The AI marks the same answer again, more carefully. The new mark replaces the old one.</p>
          {!rc && <Btn kind="secondary" class="block" onClick={() => aiRecheckFor(pid)}>Re-check for free</Btn>}
          {rc?.state === 'running' && <p class="muted small">Re-checking…</p>}
          {rc?.state === 'done' && <p class="form-ok small">Re-checked: {c.result?.marks_awarded}/{c.result?.marks_max} (was {rc.first_marks}).</p>}
          {(rc?.state === 'refused' || rc?.state === 'used' || rc?.state === 'error') && <p class="small muted">{rc.message}</p>}
          {rc?.state === 'error' && <Btn kind="quiet" onClick={() => aiRecheckFor(pid)}>Try the re-check again</Btn>}
        </div>
      )}
      <div class="qm-block">
        <p><b>Report to us.</b> We read every report. If the mark was wrong, you get your credits back.</p>
        {sent ? <p class="form-ok small">{sent === 'already' ? 'You already reported this one. Thanks.' : 'Sent. Thank you for telling us.'}</p> : (
          <>
            <div class="reasons" role="radiogroup">
              {REASONS.map(([id, label]) => (
                <button type="button" role="radio" aria-checked={reason === id ? 'true' : 'false'} class={`choice small ${reason === id ? 'on' : ''}`} onClick={() => setReason(id)}>{label}</button>
              ))}
            </div>
            {err && <p class="form-error small">{err}</p>}
            <Btn class="block" disabled={!reason} onClick={send}>Send report</Btn>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** The AI part of the marking block. Shows queued, running, refused, failed or the diff. */
export function AiResult({ pid, self, max, onRetry, offline }) {
  const c = useAi(pid);
  const [qm, setQm] = useState(false);
  if (!c) return null;
  if (c.state === 'queued' || c.state === 'running') return <p class="ai-wait muted small">{c.state === 'queued' ? 'Waiting to check with AI…' : 'Checking with AI… you can carry on.'}</p>;
  if (c.state === 'error') return <div class="ai-box"><p class="form-error small">{c.error}</p>{onRetry && <Btn kind="secondary" onClick={onRetry}>Try the AI check again</Btn>}{offline && <p class="muted tiny">Offline · we'll save when you're back</p>}</div>;
  if (c.state === 'refused') {
    return (
      <div class="ai-box">
        <p><b>Not marked.</b> {c.message} <span class="muted small">{c.refunded === false ? 'This used a credit: after 5 unmarkable answers a day, they are no longer refunded.' : 'Your credits were refunded.'}</span></p>
        <ReadBack r={c.result} />
        {onRetry && <Btn kind="secondary" onClick={onRetry}>Try again</Btn>}
      </div>
    );
  }
  const r = c.result;
  if (!r) return null;
  const differs = self != null && Number(self) !== Number(r.marks_awarded);
  return (
    <div class="ai-box done">
      <div class="ai-head">
        <span class="ai-badge">AI mark</span>
        <b class="ai-score">{r.marks_awarded}/{r.marks_max ?? max}</b>
        {differs && <span class="muted small">AI: {r.marks_awarded}/{r.marks_max ?? max} · You: {self}/{max}</span>}
      </div>
      <ReadBack r={r} />
      <DiffRows points={r.points} />
      {r.summary && <div class="ai-summary"><Md text={r.summary} /></div>}
      {r.improvements?.length > 0 && <ul class="ai-improve">{r.improvements.map((x) => <li><Md text={x} inline /></li>)}</ul>}
      {c.recheck?.state === 'done' && <p class="muted tiny">Re-checked. The first check gave {c.recheck.first_marks}.</p>}
      <p class="muted tiny">The AI mark is the one that counts for comparisons. AI marking can make mistakes: compare it with the mark scheme.</p>
      <button type="button" class="quiet-link" onClick={() => setQm(true)}>Question this mark</button>
      <QuestionMarkSheet open={qm} onClose={() => setQm(false)} pid={pid} />
    </div>
  );
}
