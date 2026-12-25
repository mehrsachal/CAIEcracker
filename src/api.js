import { createClient } from '@supabase/supabase-js';

// Public project URL and publishable key (safe in the browser; row-level security protects data).
export const SUPABASE_URL = 'https://huhzbqlixhhvonslybpn.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_MwwwWHmemGJl9wjeD80RKw_JiFRRert';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
});

export const SUBJECTS = [
  { code: '9702', name: 'Physics', short: 'Physics', emoji: '⚛️', color: '#1cb0f6' },
  { code: '9701', name: 'Chemistry', short: 'Chemistry', emoji: '🧪', color: '#ce82ff' },
  { code: '9709', name: 'Mathematics', short: 'Maths', emoji: '📐', color: '#ff9600' },
];

export const DIFFICULTY = [
  { id: 'easy', label: 'Easy', min: 1, max: 2 },
  { id: 'medium', label: 'Medium', min: 3, max: 3 },
  { id: 'hard', label: 'Hard', min: 4, max: 5 },
  { id: 'mixed', label: 'Mixed', min: 1, max: 5 },
];

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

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
};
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
export const startCheckout = (planId) => callFn('billing', { action: 'checkout', plan_id: planId });
export const openPortal = () => callFn('billing', { action: 'portal' });
export const adminUserAction = (body) => callFn('admin-users', body);

export async function loadPlans() {
  return check(await sb.from('pp_plans').select('*').order('sort').order('price_cents')) || [];
}
export async function loadCreditHistory() {
  return check(await sb.rpc('app_credit_history', { p_limit: 30 })) || [];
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
  savePlan: async (plan) => check(await sb.from('pp_plans').upsert({ ...plan, updated_at: new Date().toISOString() }).select().single()),
  deletePlan: async (id) => check(await sb.from('pp_plans').delete().eq('id', id)),
};

export const WEBHOOK_URL = `${SUPABASE_URL}/functions/v1/stripe-webhook`;

export function money(cents, currency = 'usd') {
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
      const { data, error } = await sb.storage.from(bucket).createSignedUrls([...new Set(jobs.map((j) => j.path))], 3600);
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

export function loadAsset({ bucket, path, asset }) {
  const key = `${bucket || ''}|${path || asset || ''}`;
  if (!assetCache.has(key)) {
    assetCache.set(key, (async () => {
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
    })());
  }
  return assetCache.get(key);
}
