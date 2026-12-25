// Progress and background engine: Home payload, Me payload, badges, result lines, events, warm-ups,
// setup, parent report and Admin engine tools. Every call is one RPC; nothing here opens a realtime connection.
import { sb, SUPABASE_URL, SUPABASE_KEY } from '../api.js';

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}
const rpc = async (name, args) => check(await sb.rpc(name, args));

// ---------- cached payloads (Home must paint from cache, then refresh in place) ----------
const cacheKey = (kind, uid) => `cc.${kind}.${uid || 'anon'}`;
export function readCache(kind, uid) {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(kind, uid)) || 'null');
    return c && c.v === 1 ? c.data : null;
  } catch (_) { return null; }
}
export function writeCache(kind, uid, data) {
  try { localStorage.setItem(cacheKey(kind, uid), JSON.stringify({ v: 1, at: Date.now(), data })); } catch (_) { /* storage full */ }
}
// Listeners so every Home piece updates together when a fresh payload lands.
const homeSubs = new Set();
export function onHome(fn) { homeSubs.add(fn); return () => homeSubs.delete(fn); }
export function setHome(uid, data) { writeCache('home_v1', uid, data); homeSubs.forEach((f) => f(data)); }
// After a quiz the result already knows today's minutes and the next badge: patch the cached Home at once.
export function patchHome(uid, patch) {
  const cur = readCache('home_v1', uid);
  if (cur) setHome(uid, { ...cur, ...patch });
}

let homeInflight = null;
export async function loadHome(uid) {
  if (!homeInflight) {
    homeInflight = rpc('app_home').then((d) => { setHome(uid, d); return d; }).finally(() => { homeInflight = null; });
  }
  return homeInflight;
}
export async function loadMeEngine(uid) {
  const d = await rpc('app_me_engine');
  writeCache('me_v1', uid, d);
  return d;
}

// ---------- student RPCs ----------
export const loadBadges = () => rpc('app_badges');
export const loadSubjectGrid = (subject) => rpc('app_subject_grid', { p_subject: subject });
export const loadProgressGrid = (days = 35) => rpc('app_progress_grid', { p_days: days });
export const loadPredicted = () => rpc('app_predicted_grades');
export const loadFocusNext = (limit = 3, subject = null) => rpc('app_focus_next', { p_limit: limit, p_subject: subject });
export const loadStudyPlan = () => rpc('app_study_plan');
export const loadSessionResult = (id) => rpc('app_session_result', { p_session: id });
export const nudgeAction = (action) => rpc('app_nudge_action', { p_action: action });
export const loadTodaySet = (minutes = null) => rpc('app_today_set', { p_minutes: minutes });
export async function loadFirstQuiz(subject = null) { return (await rpc('app_first_quiz', { p_subject: subject })) || []; }
export const loadDrillSubjects = () => rpc('app_drill_subjects');
export const loadDrillDeck = (subject, deck = null) => rpc('app_drill_deck', { p_subject: subject, p_deck: deck });
export const finishDrill = (subject, deck, correct, total, ms) => rpc('app_drill_finish', { p_subject: subject, p_deck: deck, p_correct: correct, p_total: total, p_ms: ms });
export const createParentLink = () => rpc('app_parent_link_create');
export const revokeParentLink = (id) => rpc('app_parent_link_revoke', { p_id: id });
export const previewParentReport = () => rpc('app_parent_report_preview');
export const loadParentReport = (token) => rpc('app_parent_report', { p_token: token });
export function parentLink(token) { return `${location.origin}${location.pathname}#/report/${encodeURIComponent(token)}`; }

// Optional helpers from the social helper's migration (school search and flag). Missing functions are fine.
export async function schoolSearch(q, country = null) {
  try { return (await rpc('app_school_search', { p_query: q, p_country: country })) || []; } catch (_) { return null; }
}
export async function schoolAdd(name, city, country) { return rpc('app_school_add', { p_name: name, p_city: city, p_country: country }); }
export async function setSchool(id) { try { return await rpc('app_set_school', { p_school: id }); } catch (_) { return null; } }
export async function setFlag(country, hidden) { try { return await rpc('app_set_flag', { p_country: country, p_hidden: hidden }); } catch (_) { return null; } }

// ---------- Admin ----------
export const engineAdmin = {
  stats: (days = 14) => rpc('admin_engine_stats', { p_days: days }),
  runNightly: () => rpc('admin_run_nightly'),
  thresholds: (subject = null) => rpc('admin_thresholds', { p_subject: subject }),
  saveThreshold: (row) => rpc('admin_save_threshold', { p: row }),
  deleteThreshold: (id) => rpc('admin_delete_threshold', { p_id: id }),
  importThresholds: (csv) => rpc('admin_import_thresholds', { p_csv: csv }),
  examDates: () => rpc('admin_exam_dates'),
  saveExamDate: (row) => rpc('admin_save_exam_date', { p: row }),
  deleteExamDate: (id) => rpc('admin_delete_exam_date', { p_id: id }),
  badges: () => rpc('admin_badges'),
  saveBadge: (b) => rpc('admin_save_badge', { p: b }),
  nudgeRules: () => rpc('admin_nudge_rules'),
  saveNudgeRule: (r) => rpc('admin_save_nudge_rule', { p: r }),
  drillCards: (subject = null) => rpc('admin_drill_cards', { p_subject: subject }),
  saveDrillCard: (c) => rpc('admin_save_drill_card', { p: c }),
};
export const SUPABASE_USAGE_URL = 'https://supabase.com/dashboard/project/huhzbqlixhhvonslybpn/settings/billing/usage';

// ---------- batched event log (one call every 30 s, or when the page is hidden) ----------
const queue = [];
let timer = null;
const MAX_QUEUE = 200;
export function logEvent(kind, screen = null, props = null) {
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(kind)) return;
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push({ kind, screen: screen ? String(screen).slice(0, 30) : null, props: props && typeof props === 'object' ? props : {}, at: new Date().toISOString() });
  if (!timer) timer = setTimeout(() => flushEvents(), 30000);
}
export async function flushEvents({ keepalive = false } = {}) {
  clearTimeout(timer); timer = null;
  if (!queue.length) return;
  const batch = queue.splice(0, 50);
  try {
    if (keepalive) {
      // The page is going away: a plain fetch with keepalive survives the unload, supabase-js may not.
      const { data } = await sb.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      fetch(`${SUPABASE_URL}/rest/v1/rpc/app_log_events`, {
        method: 'POST', keepalive: true,
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_events: batch }),
      }).catch(() => {});
    } else {
      await rpc('app_log_events', { p_events: batch });
    }
  } catch (_) { /* events are best effort */ }
  if (queue.length && !timer) timer = setTimeout(() => flushEvents(), 30000);
}
let wired = false;
export function wireEventFlush() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushEvents({ keepalive: true }); });
  window.addEventListener('pagehide', () => flushEvents({ keepalive: true }));
}
export const _eventQueue = queue; // for tests

// ---------- small formatting helpers shared by engine pieces ----------
const SERIES = { m: 'Feb/March', s: 'May/June', w: 'Oct/Nov' };
export const seriesLabel = (s) => SERIES[s] || '';
export function fmtDate(iso, opts = { day: 'numeric', month: 'short' }) {
  try { return new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', opts); } catch (_) { return String(iso); }
}
// The next two exam series from today (setup screen 2): "May/June 2027", "Oct/Nov 2027".
export function nextSeries(now = new Date()) {
  const y = now.getFullYear(); const mth = now.getMonth() + 1;
  const list = [];
  for (let yy = y; yy <= y + 1 && list.length < 2; yy++) {
    if (yy > y || mth <= 5) list.push({ series: 's', year: yy });
    if (list.length < 2 && (yy > y || mth <= 10)) list.push({ series: 'w', year: yy });
  }
  return list.slice(0, 2).map((x) => ({ ...x, label: `${SERIES[x.series]} ${x.year}` }));
}
