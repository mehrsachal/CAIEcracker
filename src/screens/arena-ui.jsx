// Small pieces shared by the arena, duels, boss question and admin preview. Plain layout on the design
// tokens; the UX thread restyles these.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Blocks, Btn, ErrorBox } from '../ui.jsx';
import { duelRematch, duelRematchInfo } from '../api/arena.js';
import { Icon } from '../icons-more.jsx';
import { resetTime, subjectMeta } from '../api.js';
import './arena.css';

// The permanent tag on every bot a student can see. Only the admin demo preview may hide it.
export function BotTag() {
  return <span class="bot-tag">Practice bot</span>;
}

export function PlayerCard({ p, subject, side = 'left', hideLabel = false }) {
  if (!p) return <div class={`pcard ${side} empty`}><div class="pav">?</div><b>Waiting…</b></div>;
  const s = subject ? subjectMeta(subject) : null;
  return (
    <div class={`pcard ${side} ${p.is_bot ? 'bot' : ''}`}>
      <div class={`pav ${p.is_bot ? 'bot' : ''}`} aria-hidden="true">{p.is_bot ? <Icon name="bot" size={22} /> : (p.name || '?').slice(0, 1).toUpperCase()}</div>
      <b class="pname">{p.me ? 'You' : p.name}</b>
      {p.is_bot && !hideLabel && <BotTag />}
      {s && <span class="muted small">{p.is_bot ? `Practice bot · ${s.short}` : `${s.level === 'O' ? 'O Level' : 'A Level'} ${s.short}`}</span>}
    </div>
  );
}

// Thin progress bar: how many questions a player has answered (never right or wrong during a match).
export function ProgressPip({ answered, n, label, bot }) {
  const pct = n ? Math.round((Math.min(answered, n) / n) * 100) : 0;
  return (
    <div class="ppip">
      <span class="small">{label}{bot && <> <BotTag /></>}</span>
      <div class="ppip-bar" role="progressbar" aria-valuemin="0" aria-valuemax={n} aria-valuenow={answered}><div style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

// A multiple-choice question as served for duels: the scan or text, then letter buttons.
export function DuelQuestion({ q, choice, onPick, locked, answer = null }) {
  if (!q) return null;
  const opts = Array.isArray(q.options) && q.options.length ? q.options : ['A', 'B', 'C', 'D'].map((id) => ({ id, blocks: [] }));
  const scan = (q.stem_blocks || []).some((b) => b && b.type === 'image' && b.role === 'scan');
  const lettersOnly = scan || q.options_layout === 'image' || opts.every((o) => !o.blocks || !o.blocks.length);
  const earlier = Array.isArray(q.earlier_blocks) ? q.earlier_blocks : [];
  return (
    <div class="duel-q">
      {earlier.length > 0 && <details class="earlier"><summary class="small">Earlier parts of this question</summary><Blocks blocks={earlier} /></details>}
      <div class="paper-sheet">
        {Array.isArray(q.context_blocks) && q.context_blocks.length > 0 && <Blocks blocks={q.context_blocks} class="ctx" />}
        {(q.ref_blocks || []).map((b) => <div class="ref"><p class="small muted">Fig. {b.ref_fig}, from an earlier part</p><Blocks blocks={[b]} /></div>)}
        <Blocks blocks={q.stem_blocks} class="stem" />
      </div>
      {lettersOnly && <p class="hint small">Pick the letter of your answer.</p>}
      <div class={`options ${lettersOnly ? 'letters' : ''}`}>
        {opts.map((o) => {
          const picked = choice === o.id;
          const right = answer && o.id === answer;
          const wrong = answer && picked && !right;
          return (
            <button class={`option ${picked ? 'picked' : ''} ${right ? 'right' : ''} ${wrong ? 'wrong' : ''}`} disabled={locked}
              onClick={() => onPick && onPick(o.id)} aria-pressed={picked}>
              <span class="opt-id">{o.id}</span>
              {!lettersOnly && <Blocks blocks={o.blocks} class="opt-body" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Seconds left until a server time, ticking. offset = serverNow - clientNow.
export function useCountdown(untilIso, offset = 0) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!untilIso) return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [untilIso]);
  if (!untilIso) return null;
  return Math.max(0, (Date.parse(untilIso) - (now + offset)) / 1000);
}

export function TimerBar({ secondsLeft, total }) {
  const pct = total ? Math.max(0, Math.min(100, (secondsLeft / total) * 100)) : 0;
  return (
    <div class={`timer ${secondsLeft <= 5 ? 'low' : ''}`}>
      <div class="timer-bar"><div style={{ width: `${pct}%` }} /></div>
      <b class="timer-num">{Math.ceil(secondsLeft)}</b>
    </div>
  );
}

// Runs fn every ms while mounted (and once at start). fn may return a promise.
export function useInterval(fn, ms, active = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active || !ms) return undefined;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms, active]);
}

export function errText(e) {
  if (!e) return '';
  if (e.hint === 'scan_daily_limit') return 'You have used today\'s questions for your plan. More open at ' + resetTime() + ' your time.';
  if (e.hint === 'subject_closed') return 'This subject is not open for your account yet.';
  return String(e.message || e);
}

// Under a finished duel with real people: ask for a rematch, or take one someone else asked for.
export function RematchBox({ duelId, onOpen }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { duelRematchInfo(duelId).then(setInfo).catch(() => setInfo(null)); }, [duelId]);
  if (!info || info.state === 'over') return null;
  const go = async () => {
    setBusy(true); setError(null);
    try { const r = await duelRematch(duelId); onOpen(r.duel_id); } catch (e) { setError(new Error(errText(e))); }
    setBusy(false);
  };
  return (
    <div class="card center">
      {info.state === 'offered' && <p><b>{info.from} wants a rematch</b></p>}
      <ErrorBox error={error} />
      {info.state === 'joined' ? <Btn kind="secondary" class="block" onClick={() => onOpen(info.duel_id)}>Open the rematch</Btn>
        : <Btn kind={info.state === 'offered' ? 'primary' : 'secondary'} class="block" loading={busy} onClick={go}>{info.state === 'offered' ? 'Play the rematch' : 'Ask for a rematch'}</Btn>}
      {info.state === 'none' && <p class="muted tiny">The others see your ask here and on Compete.</p>}
    </div>
  );
}
