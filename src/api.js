import { makeClient } from './api/sbclient.js';
import { authStorage, clearStudent } from './shell/device.js';

// Public project URL and publishable key (safe in the browser; row-level security protects data).
export const SUPABASE_URL = 'https://huhzbqlixhhvonslybpn.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_MwwwWHmemGJl9wjeD80RKw_JiFRRert';

// processLock: the default cross-tab browser lock can stay held by a frozen or closed tab, which left
// every request waiting and the app stuck on loading until site data was cleared.
// On a shared computer the sign-in lives in this tab only (spec 11 section 16, src/shell/device.js).
export const sb = makeClient(SUPABASE_URL, SUPABASE_KEY, {
  persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storage: authStorage,
});

// Every subject the app knows. Which ones a user sees comes from the server (app_subjects).
export const SUBJECT_META = [
  { code: '9702', level: 'A', name: 'Physics', short: 'Physics', emoji: '⚛️', color: '#1cb0f6' },
  { code: '9701', level: 'A', name: 'Chemistry', short: 'Chemistry', emoji: '🧪', color: '#ce82ff' },
  { code: '9709', level: 'A', name: 'Mathematics', short: 'Maths', emoji: '📐', color: '#ff9600' },
  { code: '9700', level: 'A', name: 'Biology', short: 'Biology', emoji: '🧬', color: '#58cc02' },
  { code: '9609', level: 'A', name: 'Business', short: 'Business', emoji: '💼', color: '#2b70c9' },
  { code: '9618', level: 'A', name: 'Computer Science', short: 'Computer Sci', emoji: '💻', color: '#00a3a3' },
  { code: '9708', level: 'A', name: 'Economics', short: 'Economics', emoji: '📈', color: '#e5484d' },
  { code: '4024', level: 'O', name: 'Mathematics', short: 'Maths', emoji: '📐', color: '#ff9600' },
  { code: '5054', level: 'O', name: 'Physics', short: 'Physics', emoji: '⚛️', color: '#1cb0f6' },
  { code: '5070', level: 'O', name: 'Chemistry', short: 'Chemistry', emoji: '🧪', color: '#ce82ff' },
  { code: '5090', level: 'O', name: 'Biology', short: 'Biology', emoji: '🧬', color: '#58cc02' },
  { code: '2210', level: 'O', name: 'Computer Science', short: 'Computer Sci', emoji: '💻', color: '#00a3a3' },
  { code: '2059', level: 'O', name: 'Pakistan Studies', short: 'Pak Studies', emoji: '🗺️', color: '#14915f' },
  { code: '2058', level: 'O', name: 'Islamiyat', short: 'Islamiyat', emoji: '🕌', color: '#0f8a7e' },
];
export const LEVEL_NAME = { A: 'AS & A Level', O: 'O Level' };

// AVAILABLE: subjects this user can practise. SUBJECTS: the ones they chose (live bindings: screens read the current lists).
export let AVAILABLE = [];
export let SUBJECTS = [];
export function setSubjects(list, mine = null) {
  AVAILABLE = (list || []).map((s) => ({ ...(SUBJECT_META.find((m) => m.code === s.code) || {}), ...s }));
  // Two subjects with one name (O and A Level Physics) get their level in the name, so chips can be told apart.
  const seen = {};
  AVAILABLE.forEach((s) => { seen[s.name] = (seen[s.name] || 0) + 1; });
  AVAILABLE = AVAILABLE.map((s) => (seen[s.name] > 1 && s.level ? { ...s, name: `${s.level} Level ${s.name}`, short: `${s.short || s.name} (${s.level})` } : s));
  return applyMySubjects(mine);
}
export function applyMySubjects(mine) {
  const chosen = Array.isArray(mine) && mine.length ? AVAILABLE.filter((s) => mine.includes(s.code)) : [];
  SUBJECTS = chosen.length ? chosen : AVAILABLE;
  return SUBJECTS;
}
export const subjectMeta = (code) => SUBJECTS.find((s) => s.code === code) || SUBJECT_META.find((s) => s.code === code) || { code, name: code, short: code, emoji: '📘', color: '#1cb0f6', level: 'A' };
export async function loadSubjects() {
  return check(await sb.rpc('app_subjects')) || [];
}

export const DIFFICULTY = [
  { id: 'easy', label: 'Easy', min: 1, max: 2 },
  { id: 'medium', label: 'Medium', min: 3, max: 3 },
  { id: 'hard', label: 'Hard', min: 4, max: 5 },
  { id: 'mixed', label: 'Mixed', min: 1, max: 5 },
];

function check({ data, error }) {
  if (error) {
    const e = new Error(limitText(error.message || String(error)));
    e.hint = error.hint;
    throw e;
  }
  return data;
}

// The daily question count starts again at midnight UTC; say it in the student's own clock.
export function resetTime(at) {
  const d = at ? new Date(at) : (() => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1)); })();
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
/** True for the daily question limit, whichever server function refused. */
export function isDailyLimit(e) { return e?.hint === 'scan_daily_limit' || /the most for your plan|used today's questions/i.test(String(e?.message || '')); }
// Under-16s never hear about paid plans (tester U7); main.jsx sets this once the profile is known.
let minorNow = true;
export function setMinorNow(v) { minorNow = v !== false; }
export const isMinorNow = () => minorNow;
export function limitText(msg) {
  const t = String(msg).replace(/at midnight UTC/g, `at ${resetTime()} your time`);
  return minorNow ? t.replace(/,? and paid plans include more each day/g, '') : t;
}
export async function scanQuota() { return check(await sb.rpc('app_scan_quota')); }

export function localDate(d = new Date()) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}

export async function loadTopics() {
  return check(await sb.from('qb_topics').select('id,subject_code,code,parent_id,title,level,sort').order('sort').order('id'));
}

export async function loadReadyCounts() {
  const rows = check(await sb.rpc('app_ready_counts')) || [];
  return rows.map(([subject_code, topic_id, unit_id, difficulty, component, is_mcq, n]) => ({ subject_code, topic_id, unit_id, difficulty, component, is_mcq, n }));
}

export async function loadQuestions({ subject, unitId = null, topicId = null, dmin = 1, dmax = 5, limit = 6, mode = 'new', exclude = [], components = null, kind = null }) {
  return check(await sb.rpc('app_questions', {
    p_subject: subject, p_unit_id: unitId, p_topic_id: topicId, p_dmin: dmin, p_dmax: dmax,
    p_limit: limit, p_mode: mode, p_exclude: exclude,
    p_components: components && components.length ? components : null, p_kind: kind || null,
  })) || [];
}

// Paper names per subject (component number -> label).
export const PAPERS = {
  '9702': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · AS structured', 3: 'Paper 3 · AS practical', 4: 'Paper 4 · A Level structured', 5: 'Paper 5 · Planning & analysis' },
  '9701': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · AS structured', 3: 'Paper 3 · AS practical', 4: 'Paper 4 · A Level structured', 5: 'Paper 5 · Planning & analysis' },
  '9709': { 1: 'Paper 1 · Pure Maths 1', 2: 'Paper 2 · Pure Maths 2', 3: 'Paper 3 · Pure Maths 3', 4: 'Paper 4 · Mechanics', 5: 'Paper 5 · Probability & Statistics 1', 6: 'Paper 6 · Probability & Statistics 2' },
  '9700': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · AS structured', 4: 'Paper 4 · A Level structured', 5: 'Paper 5 · Planning & analysis' },
  '9609': { 1: 'Paper 1 · Business concepts 1', 2: 'Paper 2 · Business concepts 2', 3: 'Paper 3 · Business decision-making', 4: 'Paper 4 · Business strategy' },
  '9618': { 1: 'Paper 1 · Theory fundamentals', 2: 'Paper 2 · Problem-solving', 3: 'Paper 3 · Advanced theory' },
  '9708': { 1: 'Paper 1 · AS multiple choice', 2: 'Paper 2 · AS data response & essays', 3: 'Paper 3 · A Level multiple choice', 4: 'Paper 4 · A Level data response & essays' },
  '4024': { 1: 'Paper 1 · Non-calculator', 2: 'Paper 2 · Calculator' },
  '5054': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · Theory', 4: 'Paper 4 · Alternative to practical' },
  '5070': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · Theory', 4: 'Paper 4 · Alternative to practical' },
  '5090': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · Theory', 4: 'Paper 4 · Alternative to practical', 6: 'Paper 6 · Alternative to practical (old)' },
  '2210': { 1: 'Paper 1 · Computer systems', 2: 'Paper 2 · Algorithms & programming' },
  '2059': { 1: 'Paper 1 · History & culture', 2: 'Paper 2 · Environment' },
  '2058': { 1: 'Paper 1 · Quran & the Prophet’s life', 2: 'Paper 2 · Hadith, pillars & caliphs' },
};
// Paper names for a subject: the list above, else built from what is ready.
export function papersFor(subject, ready = [], papers = []) {
  if (PAPERS[subject]) return PAPERS[subject];
  const out = {};
  papers.forEach((p) => { if (p.component != null) out[p.component] = `Paper ${p.component}${p.component_name ? ` · ${p.component_name}` : ''}`; });
  ready.filter((r) => r.subject_code === subject).forEach((r) => { if (r.component != null && !out[r.component]) out[r.component] = `Paper ${r.component}`; });
  return out;
}
export const paperShort = (subject, c) => (PAPERS[subject]?.[c] || `Paper ${c}`).split(' · ')[1] || `Paper ${c}`;

export async function loadPapers(subject) {
  return check(await sb.rpc('app_papers', { p_subject: subject })) || [];
}

export async function loadPaper(paperCode) {
  return check(await sb.rpc('app_paper', { p_paper_code: paperCode })) || [];
}

export async function loadStats(subject = null) {
  return check(await sb.rpc('pp_my_stats', { p_subject: subject }));
}

export async function loadMe() {
  return check(await sb.rpc('app_me'));
}

export async function loadProfile() {
  return (await loadMe()).profile;
}

export async function saveProfile(user, patch) {
  return check(await sb.from('pp_profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('user_id', user.id).select().single());
}

export function deviceTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (_) { return null; }
}

// Edge functions return {error:{code,message}} on failure; surface the friendly message.
async function callFn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let payload = null;
    try { payload = await error.context?.json?.(); } catch (_) { /* no body */ }
    const err = new Error(payload?.error?.message || 'Something went wrong. Please try again.');
    err.code = payload?.error?.code; err.credits = payload?.credits;
    throw err;
  }
  return data;
}

export const aiCheck = (body) => callFn('ai-mark', body);
// Share and earn: one post link and screenshot, checked on the server.
export const shareCheck = (body) => callFn('share-check', body);
// Examiner test (admin only): marks one small batch of the private sample answers per call.
export const examinerBatch = () => callFn('ai-mark', { mode: 'examiner' });
// Quiz and marking extras (group D): free re-check, AI help, mark reports, late AI marks, question extras.
export const aiRecheck = (checkId) => callFn('ai-mark', { mode: 'recheck', check_id: checkId });
export const aiHelp = ({ past_question_id, kind, lang, ask }) => callFn('ai-mark', { mode: 'help', past_question_id, kind, lang, ask });
export async function reportMark(pq, checkId, reason) { return check(await sb.rpc('app_report_mark', { p_pq: pq, p_check: checkId || null, p_reason: reason })); }
export async function attachAiCheck(sessionId, pq, checkId) { return check(await sb.rpc('app_attach_ai_check', { p_session: sessionId, p_pq: pq, p_check: checkId })); }
export async function loadQuestionExtras(ids) { return ids?.length ? (check(await sb.rpc('app_question_extras', { p_ids: ids })) || {}) : {}; }
export const startCheckout = (planId) => callFn('billing', { action: 'checkout', plan_id: planId });
export const openPortal = () => callFn('billing', { action: 'portal' });
export const safepayCheckout = (planId) => callFn('safepay', { action: 'checkout', plan_id: planId });
// Students in Pakistan pay in rupees through Safepay; everyone else pays through Stripe.
export const inPakistan = (profile) => (profile?.timezone || deviceTimeZone()) === 'Asia/Karachi';
export const adminUserAction = (body) => callFn('admin-users', body);

export async function loadPlans() {
  return check(await sb.from('pp_plans').select('*').order('sort').order('price_cents')) || [];
}
export async function loadBusinessInfo() { return check(await sb.rpc('app_business_info')) || {}; }
export async function loadEarnRules() { return check(await sb.rpc('app_earn_rules')); }
export async function loadMyInvite() { return check(await sb.rpc('app_my_invite')); }
export async function claimInvite(code) { return check(await sb.rpc('app_claim_invite', { p_code: code })); }
export async function friendByInvite(code) { return check(await sb.rpc('app_friend_by_invite', { p_code: code })); }
export function inviteLink(code) { return `${location.origin}${location.pathname}#/join/${encodeURIComponent(code)}`; }
export async function loadCreditHistory() {
  return check(await sb.rpc('app_credit_history', { p_limit: 30 })) || [];
}

// Sign-in options readable before sign-in (anon): only whether "Continue with Google" shows. Cached on the
// device so the button paints at once next time; off whenever the call fails.
const SIGNIN_KEY = 'cc.signin.v1';
export function cachedSigninOptions() { try { return JSON.parse(localStorage.getItem(SIGNIN_KEY)) || { google: false, turnstile: '', phone: false }; } catch (_) { return { google: false, turnstile: '', phone: false }; } }
export async function loadSigninOptions() {
  try {
    const { data, error } = await sb.rpc('app_signin_options');
    if (error) throw error;
    const o = { google: data?.google === true, turnstile: /^[0-9A-Za-z_-]{1,80}$/.test(data?.turnstile || '') ? data.turnstile : '', phone: data?.phone === true };
    try { localStorage.setItem(SIGNIN_KEY, JSON.stringify(o)); } catch (_) {}
    return o;
  } catch (_) { return cachedSigninOptions(); }
}

// Admin RPCs (the server refuses them for anyone who is not an admin).
export const admin = {
  overview: async () => check(await sb.rpc('admin_overview')),
  users: async (search, offset = 0) => check(await sb.rpc('admin_users', { p_search: search || null, p_limit: 50, p_offset: offset })),
  user: async (id) => check(await sb.rpc('admin_user_detail', { p_user: id })),
  grant: async (id, amount, note) => check(await sb.rpc('admin_grant_credits', { p_user: id, p_amount: amount, p_note: note })),
  setAdmin: async (id, on) => check(await sb.rpc('admin_set_admin', { p_user: id, p_admin: on })),
  settings: async () => check(await sb.rpc('admin_get_settings')),
  setSetting: async (key, value) => check(await sb.rpc('admin_set_setting', { p_key: key, p_value: value })),
  setSecret: async (name, value) => check(await sb.rpc('admin_set_secret', { p_name: name, p_value: value })),
  payments: async () => check(await sb.rpc('admin_payments', { p_limit: 50 })) || [],
  aiChecks: async () => check(await sb.rpc('admin_ai_checks', { p_limit: 50 })) || [],
  examStatus: async () => check(await sb.rpc('admin_exam_status')),
  deletionRequests: async () => check(await sb.rpc('admin_deletion_requests')) || [],
  earnRules: async () => check(await sb.rpc('admin_earn_rules')),
  setEarnRules: async (v) => check(await sb.rpc('admin_set_earn_rules', { p_rules: v.rules, p_monthly: v.monthly_cap, p_lifetime: v.lifetime_cap, p_signup: v.signup, p_streak: v.streak })),
  ledger: async (days = 30) => check(await sb.rpc('admin_credit_ledger', { p_days: days, p_limit: 100 })),
  setSafepayEnv: async (e) => check(await sb.rpc('admin_set_safepay_env', { p_env: e })),
  setBusinessInfo: async (n, e, a) => check(await sb.rpc('admin_set_business_info', { p_name: n, p_email: e, p_address: a })),
  aiFlags: async () => check(await sb.rpc('admin_ai_flags', { p_limit: 50 })) || [],
  subjects: async () => check(await sb.rpc('admin_subjects')),
  analytics: async (days) => check(await sb.rpc('admin_analytics', { p_days: days })),
  setCostSetting: async (key, value) => check(await sb.rpc('admin_set_cost_setting', { p_key: key, p_value: value })),
  setPapersOpen: async (open) => check(await sb.rpc('admin_set_papers_open', { p_open: open })),
  cambridge: async () => check(await sb.rpc('admin_cambridge')),
  setCambridge: async (on, date, note) => check(await sb.rpc('admin_set_cambridge', { p_on: on, p_date: date || null, p_note: note || '' })),
  setSubjectClosed: async (code, closed) => check(await sb.rpc('admin_set_subject_access', { p_code: code, p_restricted: closed })),
  markReports: async (status = 'open') => check(await sb.rpc('admin_mark_reports', { p_status: status, p_limit: 50 })) || [],
  resolveMarkReport: async (id, status, refund) => check(await sb.rpc('admin_resolve_mark_report', { p_id: id, p_status: status, p_refund: !!refund })),
  quizOverview: async () => check(await sb.rpc('admin_quiz_overview')),
  signinSettings: async () => check(await sb.rpc('admin_signin_settings')),
  setSigninSetting: async (key, value) => check(await sb.rpc('admin_set_signin_setting', { p_key: key, p_value: value })),
  setQuizSetting: async (key, value) => check(await sb.rpc('admin_set_quiz_setting', { p_key: key, p_value: value })),
  hideHelp: async (pq, kind = null, lang = null) => check(await sb.rpc('admin_hide_help', { p_pq: pq, p_kind: kind, p_lang: lang })),
  syllabusTags: async (subject = null) => check(await sb.rpc('admin_syllabus_tags', { p_subject: subject })) || [],
  setSyllabusTag: async ({ topicId = null, code = null, status, note = null }) => check(await sb.rpc('admin_set_syllabus_tag', { p_topic_id: topicId, p_code: code, p_status: status, p_note: note })),
  clearSyllabusTag: async (id) => check(await sb.rpc('admin_clear_syllabus_tag', { p_id: id })),
  savePlan: async (plan) => check(await sb.from('pp_plans').upsert({ ...plan, updated_at: new Date().toISOString() }).select().single()),
  deletePlan: async (id) => check(await sb.from('pp_plans').delete().eq('id', id)),
};

export const WEBHOOK_URL = `${SUPABASE_URL}/functions/v1/stripe-webhook`;

export function money(cents, currency = 'usd') {
  if (String(currency).toLowerCase() === 'pkr') return `Rs ${Math.round((cents || 0) / 100).toLocaleString('en-PK')}`;
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() }).format((cents || 0) / 100); }
  catch (_) { return `${((cents || 0) / 100).toFixed(2)} ${currency.toUpperCase()}`; }
}

export async function completeSession({ mode, subject, attempts, unitId = null, topicId = null, dmin = null, dmax = null, paperCode = null, startedAt = null }) {
  return check(await sb.rpc('pp_complete_session', {
    p_mode: mode, p_subject: subject, p_attempts: attempts, p_unit_id: unitId, p_topic_id: topicId,
    p_dmin: dmin, p_dmax: dmax, p_paper_code: paperCode, p_started_at: startedAt, p_local_date: localDate(),
  }));
}

// Figures. Image blocks carry {bucket, path} (pipeline scans) or {asset} (older rows, also in qb_assets).
// Signed URLs are requested in small batches to keep lessons fast.
const assetCache = new Map();
let pending = [];
let timer = null;

function flush() {
  const batch = pending; pending = []; timer = null;
  const byBucket = new Map();
  batch.forEach((j) => { if (!byBucket.has(j.bucket)) byBucket.set(j.bucket, []); byBucket.get(j.bucket).push(j); });
  byBucket.forEach(async (jobs, bucket) => {
    try {
      const { data, error } = await sb.storage.from(bucket).createSignedUrls([...new Set(jobs.map((j) => j.path))], 900);
      if (error) throw error;
      const map = new Map((data || []).map((d) => [d.path, d.signedUrl]));
      jobs.forEach((j) => j.resolve(map.get(j.path) || null));
    } catch (_) {
      jobs.forEach((j) => j.resolve(null));
    }
  });
}

function signed(bucket, path) {
  return new Promise((resolve) => {
    pending.push({ bucket, path, resolve });
    if (!timer) timer = setTimeout(flush, 25);
  });
}

// Signed links last 15 minutes, so a cached one is re-signed after 12. A broken image calls dropAsset and retries once.
const SIGN_TTL = 12 * 60 * 1000;
const assetKey = ({ bucket, path, asset }) => `${bucket || ''}|${path || asset || ''}`;
export function dropAsset(spec) { assetCache.delete(assetKey(spec)); }
export function loadAsset({ bucket, path, asset }) {
  const key = assetKey({ bucket, path, asset });
  const hit = assetCache.get(key);
  if (hit && Date.now() - hit.at < SIGN_TTL) return hit.p;
  const p = (async () => {
    if (path) {
      const u = await signed(bucket || 'qb-question-images', path);
      if (u) return u;
    }
    if (asset) {
      const u = await signed('qb-question-images', `pipeline/${asset}`);
      if (u) return u;
      try {
        const { data } = await sb.rpc('app_asset', { p_path: asset });
        if (data && data.b64) return `data:${data.mime || 'image/webp'};base64,${data.b64}`;
      } catch (_) { /* no image */ }
    }
    return null;
  })();
  const entry = { p, at: Date.now() };
  assetCache.set(key, entry);
  // A data: picture never expires; a failed lookup is not kept, so the next view tries again.
  p.then((u) => { if (!u) assetCache.delete(key); else if (u.startsWith('data:')) entry.at = Infinity; });
  return p;
}

// Warms the image cache for questions shown next (signed in one batch, then downloaded by the browser).
export function prefetchImages(questions) {
  const specs = [];
  const walk = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if ((v.type === 'image' || v.type === 'figure' || v.kind === 'image') && (v.path || v.asset)) specs.push({ bucket: v.bucket, path: v.path, asset: v.asset });
    Object.values(v).forEach(walk);
  };
  (questions || []).forEach((q) => walk(q?.stem_blocks));
  specs.slice(0, 12).forEach((spec) => loadAsset(spec).then((u) => { if (u && !u.startsWith('data:')) { const im = new Image(); im.decoding = 'async'; im.src = u; } }).catch(() => {}));
}

export async function loadMySessions(offset = 0) {
  return check(await sb.rpc('app_my_sessions', { p_limit: 30, p_offset: offset })) || [];
}
export async function loadReview(sessionId) {
  return check(await sb.rpc('app_review', { p_session: sessionId }));
}

// Gives up on a promise that never settles, so a stuck request shows a message instead of a spinner forever.
export function withTimeout(promise, ms, what = 'Loading') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => { const e = new Error(`${what} is taking too long. Check your connection and try again.`); e.code = 'timeout'; rej(e); }, ms); }),
  ]).finally(() => clearTimeout(t));
}

// Shared phones: one student's unfinished set, practice and home copies leave with them (tester P23).
// Theme and the first-visit mark stay, since they belong to the device.
export function clearStudentData() { clearStudent(); }
try { sb?.auth?.onAuthStateChange?.((event) => { if (event === 'SIGNED_OUT') clearStudentData(); }); } catch (_) { /* tests */ }

// Last resort for a device stuck on loading: clears this app's saved data and sign-in, then reloads.
export async function resetDevice() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith('cc.boot') || k === 'cc.inprogress' || k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k));
  } catch (_) { /* ignore */ }
  try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch (_) { /* ignore */ }
  try { const regs = await navigator.serviceWorker?.getRegistrations?.(); for (const r of regs || []) await r.unregister(); } catch (_) { /* ignore */ }
  location.reload();
}
