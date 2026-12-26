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
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Btn, Nib } from '../ui.jsx';
import { subjectMeta } from '../api.js';
import { animate, haptic } from '../motion.js';
import { isAuto } from '../marking.js';
import { aiAll, aiSubscribe } from './aiStore.js';
import { pacingLine, pickLines } from './lines.js';
import { track } from './track.js';
import { takeMoment } from '../marketing/pitch.js';
import { ReviewSheet, partLabel } from '../screens/Player.jsx';
import { predictedLine } from '../engine/result.jsx';
import { badgeCaption, nextActionCfg } from '../engine/home.jsx';

// The engine's lines (pp_complete_session → res.engine) in this screen's shapes. Slots already filled win.
export function withEngine(res, cfg) {
  const e = res?.engine;
  if (!e) return res;
  const out = { ...res };
  const practise = (a) => ({ mode: 'weak', subject: a.subject_code, topicId: a.topic_id ?? null, components: a.component != null ? [a.component] : null,
    dmin: 1, dmax: 5, limit: 5, title: a.label });
  if (!out.lines) {
    out.lines = (e.lines || []).filter((l) => !(e.first_quiz && l.kind === 'peer')).map((l) => {
      if (l.kind === 'badge' && l.badge) return { kind: 'badge', text: `${l.badge.name} earned${l.badge.description ? `. ${l.badge.description}` : ''}` };
      if (l.kind === 'peer') return { kind: 'peer', text: l.text, action: l.action ? { label: l.action.label, cfg: practise(l.action) } : undefined };
      if (l.kind === 'next_badge' && l.badge) return { kind: 'next_badge', text: badgeCaption(l.badge) };
      return null;
    }).filter(Boolean);
  }
  if (!out.predicted) {
    const p = predictedLine(e);
    if (p) out.predicted = { line: p.title, target: p.text || null, subject_line: p.note || null };
  }
  if (!out.next_action) { const n = nextActionCfg(e, cfg?.subject); if (n) out.next_action = n; }
  if (out.peak == null) out.peak = !!e.share_peak;
  return out;
}

// What the share card needs from a finished set (social share sheet). Self-marked sets say so and carry no percentile.
export function shareInput(data) {
  const { res, attempts, questions, cfg } = data;
  const byId = new Map(questions.map((q) => [q.past_question_id, q]));
  const selfMarked = attempts.some((a) => { const q = byId.get(a.past_question_id); return q && !isAuto(q) && !a.ai_check_id; });
  const subject = subjectMeta(cfg.subject).name;
  const score = Number(res.marks_awarded); const max = Number(res.marks_max);
  return cfg.mode === 'paper'
    ? { template: 'paper', score, max, grade: res.engine?.predicted?.status === 'ok' ? res.engine.predicted.grade : null, subject, selfMarked }
    : { template: 'result', score, max, subject, selfMarked };
}

// Which peak a result is, if any (never an ordinary result): the celebration plays only for these.
export function peakOf(res, cfg, streakBefore, pct = 100) {
  const e = res?.engine || {};
  if ((e.badges_earned || []).length > 0) return 'badge';
  // No confetti for a low score (tester P33): a best or a paper celebrates from 40%.
  if (e.peer?.kind === 'pb' && pct >= 40) return 'best';
  if (cfg?.mode === 'paper' && pct >= 40) return 'paper';
  const st = Number(res?.profile?.streak || 0);
  if (st > 0 && st % 7 === 0 && streakBefore != null && Number(streakBefore) !== st) return 'streak';
  if ((res?.rewards || []).some((r) => Number(r.streak) > 0 && Number(r.streak) % 7 === 0)) return 'streak';
  return null;
}

// Ghost compare (friends' earlier runs of the same paper, arena helper) loads in its own chunk after the result shows.
function GhostSlot({ paperCode }) {
  const [C, setC] = useState(null);
  useEffect(() => { let on = true; import('../screens/Ghost.jsx').then((m) => { if (on) setC(() => m.GhostCompare); }).catch(() => {}); return () => { on = false; }; }, []);
  return C ? <C paperCode={paperCode} /> : null;
}

// The inline upgrade card loads with the upgrade chunk only when a moment is due.
function MomentSlot({ feature }) {
  const [C, setC] = useState(null);
  useEffect(() => { let on = true; import('../marketing/upgrade.jsx').then((m) => { if (on) setC(() => m.UpgradeCard); }).catch(() => {}); return () => { on = false; }; }, []);
  return C ? <C feature={feature} page="practice" /> : null;
}

// Quest progress after a set, read once the result is already on screen (its own small chunk).
function QuestSlot() {
  const [q, setQ] = useState(null);
  useEffect(() => { let on = true; import('../screens/Quests.jsx').then((m) => m.loadQuests(true)).then((r) => { if (on) setQ(r); }).catch(() => {}); return () => { on = false; }; }, []);
  const list = q?.quests || [];
  if (!list.length || q.claimed) return null;
  const n = list.filter((x) => x.done).length; const left = list.length - n;
  return (
    <div class="card line quest-line">
      <p><b>Quests {n}/{list.length}</b> <span class="muted small">{left === 0 ? 'Your chest is ready to open on Learn' : `${left === 1 ? 'One' : left} more for ${q.reward} credits`}</span></p>
    </div>
  );
}

const clock = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function Results({ data, onDone, onRetry, onNext, onShare, ghostLine = null, me = null, onCredits }) {
  const { attempts, questions, cfg } = data;
  const res = useMemo(() => withEngine(data.res, cfg), [data.res]);
  const [open, setOpen] = useState(null);
  const [checks, setChecks] = useState(() => aiAll());
  useEffect(() => { track('result_view', { mode: cfg.mode }); return aiSubscribe((c) => setChecks(c)); }, []);
  useEffect(() => {
    const got = (attempts || []).reduce((a, x) => a + Number(x.marks_awarded || 0), 0);
    const max = (questions || []).reduce((a, q) => a + Number(q.marks || 1), 0);
    const peak = peakOf(data.res, cfg, data.streakBefore, max ? (100 * got) / max : 0);
    if (!peak) return;
    track('celebrate', { peak });
    import('../celebrate.js').then((m) => m.celebrate()).catch(() => {});
  }, []);
  // A good moment to pitch (ledger 58): no credits left, or a strong result. Design review: a small closable card among
  // the result lines, never over the score, never on a first quiz or a first day, once a day at most. Plan holders get
  // nothing (the server answers null) and under-16s get no selling.
  const [moment, setMoment] = useState(null);
  useEffect(() => {
    const got = (attempts || []).reduce((a, x) => a + Number(x.marks_awarded || 0), 0);
    const mx = (questions || []).reduce((a, q) => a + Number(q.marks || 1), 0);
    const strong = mx >= 5 && (100 * got) / mx >= 80;
    const noCredits = me && Number(me.credits ?? 1) <= 0 && Object.keys(aiAll() || {}).length > 0;
    const since = me?.profile?.onboarded_at || me?.profile?.created_at;
    const firstDay = !since || new Date(since).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);
    if (cfg.firstQuiz || cfg.mode === 'paper' || firstDay || (!noCredits && !strong) || !takeMoment()) return;
    setMoment(noCredits ? 'last_credit' : 'good_result');
  }, []);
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
  // Comparison lines (percentiles, ghost, school) are worked out nightly, so AI marks still on the way, or that
  // landed after saving, only reach them tomorrow.
  const linesLater = pending > 0 || Object.keys(late).length > 0;
  const marks = sessionMarks ?? Number(res.marks_awarded);
  const max = Number(res.marks_max);
  const pct = max ? Math.round((marks / max) * 100) : 0;
  const mood = pct >= 70 ? 'celebrate' : pct >= 40 ? 'happy' : 'keepgoing';
  const headline = res.headline || (cfg.mode === 'paper' && res.mode === 'paper' ? 'Full paper finished' : 'Set done!');
  const ms = attempts.reduce((a, x) => a + Number(x.time_ms || 0), 0);
  const streak = Number(res.profile?.streak ?? data.streakBefore ?? 0);
  const tiles = useRef(null);
  useEffect(() => { animate(tiles.current, 'shine'); haptic('done'); }, []);
  const answersRef = useRef(null);

  const pace = pacingLine(attempts, questions, partLabel);
  const lines = pickLines([...(res.lines || []), pace, ghostLine].filter(Boolean));
  const next = res.next_action || null;

  return (
    <div class="screen results">
      <div class="result-hero">
        <Nib size={72} mood={mood} class="center" />
        <h1 class="result-headline">{headline}</h1>
        {cfg.title && <p class="muted small">{cfg.title}</p>}
        <div class={`rgrid ${ms > 0 ? '' : 'two'}`} ref={tiles}>
          <div class="rt score"><span>Score</span><b class="result-score">{marks}/{max}</b><small>{pct}%</small></div>
          {ms > 0 && <div class="rt time"><span>Time</span><b>{clock(ms)}</b><small>min:sec</small></div>}
          <div class="rt streak"><span>Streak</span><b>{streak}</b><small>{streak === 1 ? 'day' : 'days'}</small></div>
        </div>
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
              {l.action && <button type="button" class="link-btn line-link" onClick={() => { track('result_action', { kind: l.kind }); (onNext || onRetry)?.(l.action.cfg); }}>{l.action.label}</button>}
            </div>
          ))}
        </div>
      )}
      {!cfg.firstQuiz && <QuestSlot />}
      {moment && <MomentSlot feature={moment} />}
      {cfg.mode === 'paper' && cfg.paperCode && <GhostSlot paperCode={cfg.paperCode} />}
      {linesLater && <p class="lines-later muted small center">Your comparison lines update tomorrow.</p>}
      {(res.rewards || []).map((r) => <div class="card line line-reward">{r.streak} day streak: {r.credits} free credit{r.credits === 1 ? '' : 's'} added.</div>)}

      <div class="result-actions">
        {next
          ? <Btn class="block" onClick={() => { track('result_action', { kind: 'next' }); (onNext || onRetry)?.(next.cfg); }}>{next.label}</Btn>
          : cfg.mode !== 'paper' && <Btn class="block" onClick={() => { track('result_action', { kind: 'more' }); onRetry?.(); }}>Do 5 more</Btn>}
        {res.peak && onShare && <Btn kind="secondary" class="block" onClick={() => { track('share_open', {}); onShare(shareInput(data)); }}>Share</Btn>}
        <div class="row2">
          <Btn kind="quiet" onClick={() => answersRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>Review answers</Btn>
          <Btn kind="quiet" onClick={onDone}>Done</Btn>
        </div>
      </div>

      <h3 class="section-title" ref={answersRef}>Your answers</h3>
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
