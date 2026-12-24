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
  return check(await sb.rpc('app_ready_counts'));
}

export async function loadQuestions({ subject, unitId = null, topicId = null, dmin = 1, dmax = 5, limit = 6, mode = 'new', exclude = [] }) {
  return check(await sb.rpc('app_questions', {
    p_subject: subject, p_unit_id: unitId, p_topic_id: topicId, p_dmin: dmin, p_dmax: dmax,
    p_limit: limit, p_mode: mode, p_exclude: exclude,
  })) || [];
}

export async function loadPapers(subject) {
  return check(await sb.rpc('app_papers', { p_subject: subject })) || [];
}

export async function loadPaper(paperCode) {
  return check(await sb.rpc('app_paper', { p_paper_code: paperCode })) || [];
}

export async function loadStats(subject = null) {
  return check(await sb.rpc('pp_my_stats', { p_subject: subject }));
}

export async function loadProfile(user) {
  const rows = check(await sb.from('pp_profiles').select('*').eq('user_id', user.id).limit(1));
  if (rows && rows[0]) return rows[0];
  const name = user.user_metadata?.display_name || (user.email || '').split('@')[0];
  return check(await sb.from('pp_profiles').upsert({ user_id: user.id, display_name: name }).select().single());
}

export async function saveProfile(user, patch) {
  return check(await sb.from('pp_profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('user_id', user.id).select().single());
}

export async function completeSession({ mode, subject, attempts, unitId = null, topicId = null, dmin = null, dmax = null, paperCode = null, startedAt = null }) {
  return check(await sb.rpc('pp_complete_session', {
    p_mode: mode, p_subject: subject, p_attempts: attempts, p_unit_id: unitId, p_topic_id: topicId,
    p_dmin: dmin, p_dmax: dmax, p_paper_code: paperCode, p_started_at: startedAt, p_local_date: localDate(),
  }));
}

// Figures: first the qb_assets table (via RPC), then the Storage bucket the pipeline fills.
const assetCache = new Map();
export function loadAsset(path) {
  if (!assetCache.has(path)) {
    assetCache.set(path, (async () => {
      try {
        const { data } = await sb.rpc('app_asset', { p_path: path });
        if (data && data.b64) return `data:${data.mime || 'image/webp'};base64,${data.b64}`;
      } catch (_) { /* fall through */ }
      try {
        const { data } = await sb.storage.from('qb-question-images').createSignedUrl(path, 3600);
        if (data && data.signedUrl) return data.signedUrl;
      } catch (_) { /* no image */ }
      return null;
    })());
  }
  return assetCache.get(path);
}
