// Glue between the engine's server payloads and the shapes the shell screens read (see SHELL.md).
// Kept small and free of UI so Home can import it without pulling in any screen code.
import { subjectMeta } from '../api.js';
import { flushEvents, loadHome, loadPredicted, loadSubjectGrid, loadTodaySet, logEvent, nudgeAction, setHome, wireEventFlush } from '../api/engine.js';

// Engine nudge actions → where the shell sends the tap.
const NUDGE_ROUTE = { today: 'start', plan: 'me', badges: 'me/badges', friends: 'friends', drill: 'practice/drills' };

function focusCfg(f) {
  return { mode: 'weak', subject: f.subject_code, topicId: f.topic_id ?? null, unitId: f.unit_id ?? null,
    components: f.component != null ? [f.component] : null, dmin: 1, dmax: 5, limit: 5, title: f.title,
    qmode: Number(f.open_mistakes) ? 'mistakes' : 'new' };
}

// app_home (engine) → home_v1 (shell). Unknown fields pass through.
export function homeFromEngine(h) {
  if (!h) return null;
  const n = h.nudge;
  const nudge = n ? {
    id: n.id, kind: n.kind, text: n.text, action: n.action_label || 'Open', tone: 'brand',
    route: n.action === 'focus' ? null : (NUDGE_ROUTE[n.action] || null),
    cfg: n.action === 'focus' && n.props?.topic_id ? focusCfg({ ...n.props, title: n.props.topic }) : null,
  } : null;
  const cd = h.countdown && h.countdown.status === 'ok'
    ? { ...h.countdown, subject: h.countdown.subject ? subjectMeta(h.countdown.subject).name : null,
      paper: h.countdown.component != null ? `Paper ${h.countdown.component}` : null,
      label: h.countdown.subject ? null : `${h.countdown.series_label || ''} ${h.countdown.year || ''} exams`.trim() }
    : h.countdown;
  const b = h.next_badge;
  return {
    ...h,
    nudge,
    countdown: cd,
    crash_mode: !!h.crash,
    crash_label: h.crash ? 'Crash mode: timed paper questions' : null,
    answers_total: h.answers,
    next_badge: b ? { id: b.id, name: b.name, progress: Number(b.value ?? 0), target: Number(b.target ?? 1), unit: b.unit || '' } : null,
    focus_next: (h.focus_next || []).map((f) => ({ ...f, title: f.title || 'Topic' })),
  };
}

export async function homeData(ctx) {
  wireEventFlush();
  const h = await loadHome(ctx?.user?.id);
  return homeFromEngine(h);
}

// After a set: the result already carries today's minutes and the next badge, so Home updates at once.
export function patchHomeFromResult(uid, engine) {
  if (!engine) return null;
  return {
    today_minutes: engine.today_minutes,
    next_badge: engine.next_badge ? { id: engine.next_badge.id, name: engine.next_badge.name, progress: Number(engine.next_badge.value ?? 0),
      target: Number(engine.next_badge.target ?? 1), unit: engine.next_badge.unit || '' } : undefined,
  };
}

// Today's set: the engine builds it (crash mode in the last 14 days before a paper). The questions come
// with it, so the shell starts the player without a second call.
export async function todaySet(home, { kind, subject }) {
  const minutes = kind === 'short' ? 5 : kind === 'more' ? 5 : null;
  const r = await loadTodaySet(minutes);
  const qs = (r?.questions || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
  if (!qs.length) return null;
  return { mode: 'lesson', subject: r.subject || subject, title: r.crash ? 'Crash practice' : "Today's practice", today: true,
    crash: !!r.crash, durationMin: r.duration_min || null, daily: true, questions: qs };
}

// Nudge taps and dismissals are counted on the server (dismissed kinds rest 7 days there too).
export function nudgeEvent(kind, n) {
  if (!n) return;
  nudgeAction(kind === 'tap' ? 'tap' : 'dismiss').catch(() => {});
}

// Practice grid from the engine: app_subject_grid + app_predicted_grades → practice_v1.
const STATE = { mastered: 'earned', green: 'earned', amber: 'partial', started: 'partial', red: 'missed', untouched: 'untouched' };
export async function practiceData(subject) {
  const [g, pred] = await Promise.all([loadSubjectGrid(subject), loadPredicted().catch(() => [])]);
  const coverage = { earned: 0, partial: 0, missed: 0, untouched: 0 };
  let mistakes = 0;
  const units = (g?.units || []).map((u) => ({
    id: u.id, code: u.code, name: u.title, level: null,
    points: (u.topics || []).map((t) => {
      const state = STATE[t.status] || 'untouched';
      coverage[state] += 1;
      mistakes += Number(t.open_mistakes || 0);
      return { id: t.id, code: t.code, name: t.title, state, mastered: t.status === 'mastered', changed: false, accuracy: t.acc ?? null,
        attempts: t.attempts || 0, open_mistakes: t.open_mistakes || 0, last_label: null, freq_label: t.freq_label || null, kind: 'point' };
    }),
  }));
  const p = (pred || []).find((x) => x.subject === subject);
  const predicted = p && p.status === 'ok' && p.current ? { grade: p.current.grade, papers: p.current.papers, next_threshold: null } : null;
  return { predicted, coverage, units, due_count: null, mistakes };
}

// Event sink: the shell's queue hands its batch to the engine's batcher (one call every 30 s or on leaving).
export function eventSink(batch) {
  batch.forEach((e) => logEvent(e.name, e.data?.screen || null, e.data && typeof e.data === 'object' ? e.data : {}));
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') flushEvents({ keepalive: true });
}

export { setHome };
