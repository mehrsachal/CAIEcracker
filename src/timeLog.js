// Time studying (design spec 11 section 13): a minute counts when the app is in front and the student did something in
// the last 2 minutes (tap, key, scroll or answer), or a focus timer is running. Each minute counts once, whatever
// overlaps. Minutes go to the server in small batches (at most once a minute, and when the app is hidden), and wait
// in this device's storage while offline. Shown on the profile, Me and the share card only: never credits, badges,
// quests, streaks or boards (the server keeps it apart).
const IDLE_MS = 120000;
const KEY = 'cc.time.pending';
let lastAct = 0;
let focus = null; // { subject } while the timer runs
let subject = null; // the subject being practised right now, if any
let started = false;
let rpcFn = null;
let lastMinute = -1;
let sending = false;

const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; } }
function save(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (_) { /* full or blocked */ } }

export function markActive() { lastAct = Date.now(); }
export function setTimeSubject(code) { subject = code || null; }
export function setFocus(on, code = null) { focus = on ? { subject: code || null } : null; if (on) markActive(); }

// Counts the current minute once if it qualifies.
export function tick(now = Date.now()) {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
  if (!focus && now - lastAct > IDLE_MS) return false;
  const m = Math.floor(now / 60000);
  if (m === lastMinute) return false;
  lastMinute = m;
  const p = load();
  const day = dayOf(now);
  const d = p[day] || { n: 0, f: 0, s: {} };
  d.n += 1;
  if (focus) d.f += 1;
  const code = (focus && focus.subject) || subject;
  if (code) d.s[code] = (d.s[code] || 0) + 1;
  p[day] = d;
  save(p);
  return true;
}

export async function flush() {
  if (!rpcFn || sending) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const p = load();
  const days = Object.keys(p).sort();
  if (!days.length) return;
  sending = true;
  try {
    for (const day of days) {
      const d = p[day];
      // Older than the server takes (3 days): drop it.
      if (Date.now() - new Date(`${day}T12:00:00`).getTime() > 3 * 86400000) { delete p[day]; continue; }
      const n = Math.min(d.n, 120);
      const { error } = await rpcFn('app_time_log', { p_day: day, p_minutes: n, p_focus: Math.min(d.f, n), p_subjects: d.s });
      if (error) { if (/Too late/.test(error.message || '')) delete p[day]; break; }
      if (d.n > n) { d.n -= n; d.f = Math.max(0, d.f - n); d.s = {}; } else delete p[day];
    }
  } catch (_) { /* try again later */ } finally { save(p); sending = false; }
}

// Starts counting once, after sign-in. rpc(name, args) returns { error }.
export function startTimeLog(rpc) {
  rpcFn = rpc;
  if (started || typeof window === 'undefined') return;
  started = true;
  markActive();
  ['pointerdown', 'keydown', 'wheel', 'touchmove', 'scroll'].forEach((e) => window.addEventListener(e, markActive, { passive: true, capture: true }));
  setInterval(() => { tick(); }, 15000);
  setInterval(() => { flush(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else markActive(); });
  window.addEventListener('online', () => flush());
}
