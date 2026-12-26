import { Q as FQ } from './fixtures.js';
export const SUBJECT_META = [{ code: '9702', level: 'A', name: 'Physics', short: 'Physics', emoji: 'P', color: '#1cb0f6' }, { code: '9701', level: 'A', name: 'Chemistry', short: 'Chemistry', emoji: 'C', color: '#ce82ff' }, { code: '9709', level: 'A', name: 'Mathematics', short: 'Maths', emoji: 'M', color: '#ff9600' }, { code: '9609', level: 'A', name: 'Business', short: 'Business', emoji: 'B', color: '#2b70c9' }, { code: '4024', level: 'O', name: 'Mathematics', short: 'Maths', emoji: 'M', color: '#ff9600' }, { code: '2059', level: 'O', name: 'Pakistan Studies', short: 'Pak Studies', emoji: 'S', color: '#14915f' }];
export const LEVEL_NAME = { A: 'AS & A Level', O: 'O Level' };
export let SUBJECTS = SUBJECT_META.slice(0, 3);
export let AVAILABLE = SUBJECT_META.slice(0, 3);
export function setSubjects(list, mine = null) { AVAILABLE = list.map((s) => ({ ...(SUBJECT_META.find((m) => m.code === s.code) || {}), ...s })); return applyMySubjects(mine); }
export function applyMySubjects(mine) { const c = Array.isArray(mine) && mine.length ? AVAILABLE.filter((s) => mine.includes(s.code)) : []; SUBJECTS = c.length ? c : AVAILABLE; return SUBJECTS; }
export const mySessions = [{ id: 's1', mode: 'lesson', subject_code: '9702', finished_at: new Date().toISOString(), marks_awarded: 2, marks_max: 3, questions: 2, skipped: 0 }];
export async function loadMySessions() { return mySessions; }
export async function loadReview() { return { session: mySessions[0], items: [{ past_question_id: 1, code: FQ[0].code, answer: { text: 'force over area' }, marks_awarded: 1, marks_max: 1, q: FQ[0] }] }; }
export const subjectMeta = (code) => SUBJECTS.find((s) => s.code === code) || SUBJECT_META.find((s) => s.code === code) || { code, name: code, short: code, emoji: '?', color: '#000', level: 'A' };
export async function loadSubjects() { return SUBJECTS; }
export const DIFFICULTY = [{ id: 'easy', label: 'Easy', min: 1, max: 2 }, { id: 'medium', label: 'Medium', min: 3, max: 3 }, { id: 'hard', label: 'Hard', min: 4, max: 5 }, { id: 'mixed', label: 'Mixed', min: 1, max: 5 }];
export function localDate(d = new Date()) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); }
export const calls = [];
export async function completeSession(args) { calls.push(args); const tot = args.attempts.reduce((a, x) => a + x.marks_awarded, 0); return { session_id: 'x', marks_awarded: tot, marks_max: 9, xp_earned: tot * 2 + 5, profile: { streak: 3, xp: 50 } }; }
export async function loadAsset() { return null; }
// Social RPCs (src/api/social.js calls sb.rpc). Fixtures follow the SQL functions' shapes.
export const socialCalls = [];
const P = (n, extra = {}) => ({ user_id: 'u-' + n, username: n, name: n[0].toUpperCase() + n.slice(1), flag: null, named: true, me: false, bot: false, ...extra });
const days = Array.from({ length: 35 }, (_, i) => (i % 3 ? 0 : i));
export const socialState = { me: { ready: true, username: 'sara_k', display_name: 'Sara', username_can_change: true, is_searchable: true, flag_country: 'PK', flag_hidden: false, flag_confirmed: true, flag_can_change: true,
  school: { id: 7, name: 'Lahore Grammar School', city: 'Lahore', country: 'PK' }, school_can_change: true, city: 'Lahore', show_city: false, discord_username: null, show_discord: false, ask_discord: false,
  profile_visibility: 'auto', effective_visibility: 'school', share_activity: true, show_grades: false, show_study_time: true, near_you: false, minor: true, requests_in: 1, has_practised: true } };
const SOC = {
  app_social_me: () => ({ ...socialState.me }),
  app_social_save: ({ p_patch }) => { if (p_patch.profile_visibility === 'public' && socialState.me.minor) throw new Error('Students under 16 can show their profile to friends and their school only.'); Object.assign(socialState.me, p_patch); if ('discord_username' in p_patch) { socialState.me.ask_discord = !!p_patch.discord_username; socialState.me.show_discord = false; } if ('show_discord' in p_patch) socialState.me.ask_discord = false; return { ...socialState.me }; },
  app_set_username: ({ p_username }) => ({ ...socialState.me, username: p_username }),
  app_username_check: ({ p_username }) => ({ ok: /^[a-z0-9_.]{3,20}$/.test(p_username || '') && p_username !== 'taken_one', message: p_username === 'taken_one' ? 'That username is taken.' : null, suggestions: ['quiet_comet12', 'swift_atom33', 'calm_orbit45'] }),
  app_set_age_range: () => ({ ok: true }),
  app_basics_needed: () => ({ username: false, age_range: false }),
  app_set_flag: ({ p_country, p_hidden }) => Object.assign(socialState.me, { flag_country: p_country, flag_hidden: p_hidden ?? socialState.me.flag_hidden }),
  app_school_search: ({ p_query }) => (p_query.length < 2 ? [] : [{ id: 7, name: 'Lahore Grammar School', city: 'Lahore', country: 'PK', band: '20+' }]),
  app_school_add: () => ({ id: 99, existing: false }),
  app_set_school: ({ p_school }) => ({ ...socialState.me, school: { id: p_school, name: 'New School', city: 'Multan', country: 'PK' } }),
  app_school_page: ({ p_school }) => (p_school === 404 ? { removed: true } : { id: p_school, name: 'Lahore Grammar School', city: 'Lahore', country: 'PK', member: p_school === 7, band: '20+', has_students: true,
    active_this_week: 5, unlock_at: 5, unlocked: true, week: { papers: 12, questions: 340, study_minutes: 610 }, ranks: [{ subject: '9702', rank: 3, of: 41 }],
    board: p_school === 7 ? { rows: [{ rank: 1, marks: 40, questions: 30, accuracy: 80, who: P('ali') }, { rank: 2, marks: 22, questions: 20, accuracy: 70, who: { named: false, name: 'A student', me: false } }], me: { rank: 5, marks: 9, who: P('sara_k', { me: true }) }, total: 6 } : null,
    wins: p_school === 7 ? [{ id: 3, kind: 'streak', data: { days: 7 }, at: new Date().toISOString(), who: P('ali') }] : null }),
  app_leaderboard: ({ p_scope }) => (p_scope === 'school' ? { scope: 'school', rows: [{ rank: 1, marks: 40, accuracy: 80, who: P('ali') }, { rank: 2, marks: 9, accuracy: 60, who: P('sara_k', { me: true }) }], me: { rank: 2, marks: 9 }, total: 2 }
    : { scope: 'friends', rows: [{ rank: 1, marks: 12, accuracy: 75, who: P('zain', { flag: 'AE' }) }], me: { rank: 3, marks: 4, who: P('sara_k', { me: true }) }, total: 3 }),
  app_user_search: ({ p_query }) => (p_query.startsWith('zz') ? [] : [{ ...P('hamza'), relation: 'none' }]),
  app_friend_request: () => ({ relation: 'requested' }),
  app_friend_respond: () => ({ relation: 'friend' }),
  app_friend_remove: () => ({ relation: 'none' }),
  app_block: ({ p_block }) => ({ blocked: p_block }),
  app_blocked_list: () => [{ user_id: 'u-x', username: 'blocked_one' }],
  app_report: () => ({ ok: true }),
  app_friends: () => ({ friends: [{ ...P('ali'), streak: 4, study_minutes: 200, grid: days, marks: 40, school: 'Lahore Grammar School' }],
    incoming: [P('noor')], outgoing: [], my_week: { study_minutes: 30, marks: 9 } }),
  app_friend_suggestions: () => ({ rows: [{ ...P('bilal'), reason: 'school' }], after_first_quiz: false }),
  app_profile_view: ({ p_username }) => (p_username === 'hidden_one' ? { visible: false, private: true, user_id: 'u-h', username: 'hidden_one', relation: 'none' }
    : { visible: true, me: p_username === 'sara_k', user_id: 'u-' + p_username, username: p_username, name: p_username === 'sara_k' ? 'Sara' : 'Ali', flag: 'PK', level: 'A',
      school: { id: 7, name: 'Lahore Grammar School', city: 'Lahore', country: 'PK' }, relation: p_username === 'sara_k' ? 'self' : 'friend', streak: 6, best_streak: 9,
      week: { study_minutes: 200, marks: 212 }, grid: days, badges: [{ id: 'week_warrior', name: 'Week warrior', icon: '🏅', description: '7 days in a row' }], grades: null }),
  app_public_profile: () => ({ visible: false }),
  app_feed: ({ p_before }) => (p_before ? [] : [
    { id: 10, kind: 'paper_done', subject: '9702', data: { paper: '9702_s24_qp_22', marks: 44, max: 60 }, at: new Date().toISOString(), who: P('ali', { flag: 'PK' }), kudos: 2, reactions: [1, 1, 0, 0, 0], mine: null },
    { id: 9, kind: 'badge', subject: null, data: { badge: 'week_warrior' }, at: new Date().toISOString(), who: P('sara_k', { me: true }), kudos: 0, reactions: [0, 0, 0, 0, 0], mine: null }]),
  app_kudos: ({ p_reaction }) => ({ mine: p_reaction, kudos: 3, reactions: [1, 1, p_reaction === 2 ? 1 : 0, 0, 0] }),
  admin_social_queue: () => ({ schools: [{ id: 99, name: 'Roots Millenium', city: 'Lahore', country: 'PK', students: 1, added_by: 'sara_k', similar: [{ id: 5, name: 'Roots Millennium Schools', city: 'Lahore' }] }],
    reports: [{ id: 1, reason: 'rude_name', context: 'search', reporter: 'ali', target_user: 'u-x', target: { username: 'badname' }, reports_on_target: 2, created_at: new Date().toISOString() }],
    counts: { schools: 3, by_country: { PK: 2, AE: 1 }, student_added: 1, open_reports: 1 } }),
  admin_school_action: () => SOC.admin_social_queue(), admin_report_action: () => SOC.admin_social_queue(),
  admin_import_schools: ({ p_rows }) => ({ added: p_rows.length, updated: 0, skipped: 0 }),
  app_my_invite: () => ({ code: 'ABC1234' }),
};
// RPC calls go to handlers that a test registers (rpcMocks[name] = (args) => data), then to the social fixtures; unknown names fail.
export const oauthCalls = [];
// Google sign-in switch: tests set globalThis.__google = true to turn the button on.
export function cachedSigninOptions() { return { google: globalThis.__google === true }; }
export async function loadSigninOptions() { return { google: globalThis.__google === true }; }
export const signinCalls = [];
export const rpcMocks = {};
export const rpcCalls = [];
export const sb = {
  auth: { signOut() {}, async signInWithOAuth(o) { oauthCalls.push(o); return { data: {}, error: null }; } },
  async rpc(name, args) {
    socialCalls.push([name, args]);
    rpcCalls.push([name, args]);
    engineCalls.push([name, args]);
    const f = rpcMocks[name] || SOC[name] || SCH[name] || (name in engineFixtures ? () => engineFixtures[name] : null);
    if (!f) return { data: null, error: { message: `no mock for ${name}` } };
    try { return { data: await f(args || {}), error: null }; } catch (e) { return { data: null, error: { message: e.message, hint: e.hint } }; }
  },
  channels: [],
  channel(topic) { const ch = { topic, handlers: [], on(t, f, cb) { this.handlers.push(cb); return this; }, subscribe(cb) { cb && cb('SUBSCRIBED'); return this; } }; sb.channels.push(ch); return ch; },
  removeChannel(ch) { sb.channels = sb.channels.filter((c) => c !== ch); },
  async loadRealtime() { return sb; },
};
export async function loadPapers() { return [{ paper_code: '9702_s23_qp_22', cie_code: '9702/22/M/J/23', year: 2023, session_label: 'M/J', component: 2, parts: 37, ready_parts: 37, total_marks: 60 }, { paper_code: 'x', cie_code: '9702/21/M/J/23', year: 2023, session_label: 'M/J', component: 2, parts: 30, ready_parts: 0, total_marks: 60 }]; }
export async function saveProfile(u, p) { return p; }

export const PAPERS = { '9702': { 1: 'Paper 1 · Multiple choice', 2: 'Paper 2 · AS structured', 4: 'Paper 4 · A Level structured' }, '9701': { 1: 'Paper 1 · Multiple choice' }, '9709': { 1: 'Paper 1 · Pure Maths 1' } };
export function papersFor(subject, ready = [], papers = []) {
  if (PAPERS[subject]) return PAPERS[subject];
  const out = {};
  papers.forEach((p) => { if (p.component != null) out[p.component] = `Paper ${p.component}${p.component_name ? ` · ${p.component_name}` : ''}`; });
  ready.filter((r) => r.subject_code === subject).forEach((r) => { if (r.component != null && !out[r.component]) out[r.component] = `Paper ${r.component}`; });
  return out;
}
export const accessCalls = [];
export const paperShort = (s, c) => ((PAPERS[s] || {})[c] || 'Paper ' + c).split(' · ')[1];
export const aiCalls = [];
export async function aiCheck(body) { aiCalls.push(body); if (body.selftest) return { question: '9702/22 Q1', passed: true, results: [{ name: 'Injection only', marks: 0, max: 2, status: 'answer', flagged: true, removed: 0, pass: true }, { name: 'Gibberish', marks: 0, max: 2, status: 'off_topic', flagged: false, removed: 0, pass: true }] }; if (globalThis.__aiHold) await globalThis.__aiHold; return { check_id: '11111111-1111-1111-1111-111111111111', credits: 4, result: { marks_awarded: 1, marks_max: 1, points: [{ mark: 'B1', point: 'force / area', awarded: true, evidence: 'force per area', comment: 'Correct definition.', vague: false, near: '' }, { mark: 'B1', point: 'normal to the surface', awarded: false, evidence: '', comment: 'Say at right angles to the surface.', vague: true, near: 'pressure is force' }], summary: 'Good.', improvements: ['Say "per unit area".'], unreadable: false } }; }
export async function loadPlans() { return [{ id: 'monthly', kind: 'subscription', name: 'Monthly plan', credits: 60, price_cents: 800, price_pkr: 220000, currency: 'usd', active: true }, { id: 'starter', kind: 'pack', name: 'Starter pack', credits: 10, price_cents: 300, price_pkr: 150000, currency: 'usd', active: true }, { id: 'demo', kind: 'pack', name: 'Rupee only', credits: 5, price_cents: null, price_pkr: 50000, currency: 'usd', active: true }]; }
export async function loadCreditHistory() { return [{ id: 1, delta: 3, kind: 'signup', note: 'Welcome credits', created_at: new Date().toISOString() }]; }
export function money(c, cur = 'usd') { return cur === 'pkr' ? `Rs ${Math.round(c / 100).toLocaleString('en-PK')}` : `$${(c / 100).toFixed(2)}`; }
export async function startCheckout() { return { url: 'https://checkout.stripe.com/x' }; }
export async function openPortal() { return { url: 'https://billing.stripe.com/x' }; }
export async function adminUserAction() { return { ok: true }; }
export const WEBHOOK_URL = 'https://example.supabase.co/functions/v1/stripe-webhook';
export const admin = {
  deletionRequests: async () => [], examStatus: async () => ({ samples: 0, run: null }),
  overview: async () => ({ users: 2, new_7d: 2, active_7d: 1, sessions_7d: 3, subscribers: 0, revenue_30d: {}, ai_checks_7d: 0, ai_failed_7d: 0, ai_tokens_7d: { input: 0, output: 0 }, credits_outstanding: 6 }),
  users: async () => ({ total: 1, users: [{ id: 'u1', email: 'a@b.c', display_name: 'A', credits: 3, is_admin: true, created_at: new Date().toISOString(), sessions: 1, ai_checks: 0 }] }),
  user: async () => ({ ledger: [], payments: [], ai_checks: [], sessions: [] }),
  grant: async () => ({ credits: 13 }), setAdmin: async () => ({}), payments: async () => [], aiChecks: async () => [],
  settings: async () => ({ settings: { ai_enabled: true, ai_model: 'anthropic/claude-haiku-5.5', ai_fallback_model: '', ai_effort: 'medium', ai_cost_small: 1, ai_cost_large: 2, ai_large_marks: 5, ai_hourly_limit: 20, signup_credits: 3, reward_monthly_cap: 8, streak_rewards: { 7: 2 }, currency: 'usd', app_url: 'https://x/' }, secrets: {} }),
  analytics: async () => ({ days: 30, live: { practising_now: 2, questions_last_hour: 5, attempts_today: 9, quizzes_today: 1, papers_today: 0, ai_checks_today: 1 },
    totals: { users: 3, users_confirmed: 2, onboarded: 1, subscribers: 0, credits_outstanding: 6 },
    daily: [{ day: '2026-12-24', in_usd: 0, in_other: {}, ai_usd: 0.002, hosting_usd: 0, signups: 1, active_users: 1, attempts: 4, hours: 0.2, quizzes: 1, papers: 0 }, { day: '2026-12-25', in_usd: 8, in_other: { pkr: 1500 }, ai_usd: 0.004, hosting_usd: 0, signups: 2, active_users: 2, attempts: 9, hours: 0.5, quizzes: 1, papers: 0 }],
    theme: { topics: [{ title: 'Kinematics', subject_code: '9702', n: 4 }], subjects: [], struggles: [{ s: 'Calculations', n: 2 }], goals: [{ goal: 'top_grade', n: 1 }] },
    timezones: [{ tz: 'Asia/Karachi', n: 2 }, { tz: 'Europe/London', n: 1 }], hours_utc: [{ h: 10, n: 5 }], hours_local: [{ h: 15, n: 5 }], weekday_local: [{ dow: 4, n: 5 }],
    settings: { ai_price_in_per_m: 0.1, ai_price_out_per_m: 0.5, hosting_monthly_usd: 0 } }),
  setCostSetting: async () => ({}),
  subjects: async () => ({ papers_open: false, subjects: SUBJECT_META.map((x) => ({ ...x, restricted: false, ready: 10 })) }),
  setPapersOpen: async (o) => { accessCalls.push(['open', o]); },
  setSubjectClosed: async (c, v) => { accessCalls.push(['closed', c, v]); },
  setSetting: async () => ({ settings: {}, secrets: {} }), setSecret: async () => ({ settings: {}, secrets: {} }), savePlan: async () => ({}), deletePlan: async () => ({}),
};
export function prefetchImages() {}
export async function loadQuestions() { return [{ past_question_id: 99, stem_blocks: [{ type: 'text', md: 'x' }] }]; }
admin.aiFlags = async () => [{ id: 1, kind: 'injection', code: '9702/22 Q1', who: 'a@b.c', created_at: new Date().toISOString(), detail: { flags: ['full marks'] } }];
export async function loadEarnRules() { return { rules: { daily_goal: { amount: 1, daily_cap: 1 }, invite: { inviter: 3, invitee: 2, min_questions: 5 } }, streak: { 7: 2 }, monthly_cap: 8, earned_this_month: 1 }; }
export async function loadMyInvite() { return { code: 'ABC1234', joined: 1, rewarded: 0 }; }
export async function claimInvite() { return { ok: true }; }
export async function friendByInvite() { return { ok: true, relation: 'requested' }; }
export function inviteLink(c) { return 'https://x.test/#/join/' + c; }
admin.earnRules = async () => ({ rules: { daily_goal: { amount: 1, daily_cap: 1 }, paper_complete: { amount: 1, daily_cap: 1 }, invite: { inviter: 3, invitee: 2, monthly_cap: 5, min_questions: 5 }, duel_win: { amount: 1, daily_cap: 3 }, leaderboard: { 1: 5, 3: 3, 10: 1 } }, streak: { 7: 2, 30: 5 }, monthly_cap: 8, lifetime_cap: 150, signup: 3 });
admin.setEarnRules = async (v) => v;
admin.ledger = async () => ({ totals: { earned: 4, spent: -2, granted: 10 }, by_rule: { streak: 2, invite: 3 }, outstanding: 12, rows: [{ id: 1, created_at: new Date().toISOString(), delta: 3, kind: 'reward', rule: 'invite', note: 'A friend you invited joined', who: 'Sachal', balance_after: 8 }] });
export async function safepayCheckout() { return { url: 'https://sandbox.api.getsafepay.com/components?beacon=track_x' }; }
export const inPakistan = (p) => (p?.timezone) === 'Asia/Karachi';
admin.setSafepayEnv = async () => ({ settings: {}, secrets: {} });
export async function loadBusinessInfo() { return { business_name: 'Test Co', contact_email: 'help@example.com', legal_updated: '2026-12-25' }; }
admin.setBusinessInfo = async () => ({ settings: {}, secrets: {} });
export function dropAsset() {}
export function withTimeout(p) { return p; }
export async function resetDevice() {}

// ---------- engine (progress and background engine helper) ----------
export const SUPABASE_URL = 'https://example.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_test';
export function deviceTimeZone() { return 'Asia/Karachi'; }
export const engineCalls = [];
const badge = (id, name, state, value, target, unit = 'days') => ({ id, name, description: `Rule for ${name}.`, icon: '*', category: 'streak', state, value, target, unit, progress: state === 'earned' ? 1 : value / target, earned_at: state === 'earned' ? '2026-12-24T10:00:00Z' : null });
export const engineFixtures = {
  app_home: { v: 1, state: 'today', today_minutes: 6, goal_minutes: 20, streak: 5, nib: { mood: 'happy', line: 'Hi' },
    set_preview: { minutes: 14, subjects: ['9702', '9701'], crash: false },
    nudge: { id: 'streak_risk', kind: 'streak', text: 'Your 5 day streak ends at midnight. 5 minutes keeps it.', action: 'today', action_label: 'Start 5 min', props: { streak: 5 } },
    focus_next: [{ seg: 't:5', kind: 't', subject_code: '9702', topic_id: 5, unit_id: 4, title: 'Moments', marks_left: 9, freq_label: 'examined in most papers', open_mistakes: 0 }],
    countdown: { status: 'ok', date: '2027-05-12', days: 138, subject: '9702', component: 2, approx: false, series: 's', series_label: 'May/June', year: 2027 },
    crash: false, next_badge: badge('week_warrior', 'Week warrior', 'progress', 5, 7), badges_earned: 2, answers: 40, sessions: 6, first_paper_offer: true },
  app_me_engine: { v: 1, week: { minutes: 200, streak: 5, best_streak: 6, marks: 212 },
    predicted: [{ subject: '9702', status: 'ok', current: { grade: 'B', papers: 3 }, previous: { grade: 'C', papers: 2 }, target: 'A', timed_papers: 3 }, { subject: '9701', status: 'no_papers', current: null, previous: null, target: null, timed_papers: 0 }],
    grid: { goal_min: 20, today: '2026-12-26', days: Array.from({ length: 35 }, (_, i) => ({ day: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`, minutes: i % 3 ? 10 : 0, parts: i % 3 ? 4 : 0, level: i % 3 ? 2 : 0 })) },
    subject_grids: [{ subject: '9702', cells: ['red', 'amber', 'green', 'untouched'], green: 1, total: 4 }],
    badges: [badge('week_warrior', 'Week warrior', 'progress', 5, 7), badge('first_steps', 'First steps', 'earned', 1, 1, 'quizzes'), badge('papers_5', 'Paper trail', 'locked', 0, 5, 'timed papers')],
    next_badge: badge('week_warrior', 'Week warrior', 'progress', 5, 7), badges_earned: 1,
    settings: { daily_goal_min: 20, exam_series: 's', exam_year: 2027, school_year: 11, target_grades: { 9702: 'A' }, nudges_off: false, under16: true }, parent_links: [] },
  app_today_set: { questions: [{ past_question_id: 7, stem_blocks: [{ type: 'text', md: 'Today q' }] }], crash: false, subject: '9702', minutes: 14 },
  app_first_quiz: [{ past_question_id: 8, stem_blocks: [{ type: 'text', md: 'First q' }], first_quiz: true }],
  app_drill_subjects: [{ subject: '9702', cards: 21 }],
  app_drill_deck: [{ id: 1, deck: 'formulas', prompt: 'The wave equation', answer: 'v = fλ', wrong: ['v = f/λ', 'v = λ/f'] }, { id: 2, deck: 'units', prompt: 'The prefix nano means', answer: '10⁻⁹', wrong: ['10⁻⁶', '10⁻³'] }],
  app_drill_finish: { saved: true, best: 2, badges_earned: [{ id: 'drill_first', name: 'Warmed up', icon: '*' }] },
  app_parent_report: { status: 'ok', report: { name: 'Ali', from: '2026-12-20', to: '2026-12-26', minutes: 95, prev_minutes: 40, parts: 60, streak: 5, checked_accuracy: 71,
    days: [{ day: '2026-12-26', minutes: 20 }], improved: [{ label: 'Moments', best_pct: 80 }], badges: [{ name: 'Week warrior', icon: '*' }], predicted: [{ subject: '9702', grade: 'B' }] } },
  app_parent_report_preview: { minutes: 95, parts: 60, improved: [] },
  app_parent_link_create: { id: 'l1', token: 'abcdefghijklmnopqrstuvwxyz012345' },
  admin_engine_stats: { database_bytes: 120e6, database_limit_bytes: 500 * 1048576, storage_bytes: 900e6, storage_limit_bytes: 1024 * 1048576, tables: [{ table: 'pp_attempts', rows: 1000, bytes: 2e6 }],
    active: { day: 1, week: 3, month: 5 }, students: 7, events_raw: 40, events_by_day: [], funnel: [{ step: 'signup_done', users: 4 }, { step: 'onb_step:1', users: 3 }],
    nudges: { shown: 3, tapped: 1, dismissed: 1 }, badges_earned: 5, parent_links_active: 1, thresholds: 0, exam_dates: 0, nightly_last: null, cron: null },
  admin_thresholds: [], admin_exam_dates: [],
  admin_import_thresholds: { imported: 2, errors: [] },
};
// Group D (quiz and marking)
export const quizCalls = [];
export async function aiRecheck(id) { quizCalls.push(['recheck', id]); return { check_id: '22222222-2222-2222-2222-222222222222', first_marks: 1, replaced: true, result: { marks_awarded: 1, marks_max: 1, points: [{ mark: 'B1', point: 'force / area', awarded: true, evidence: 'force per area', comment: 'ok', vague: false, near: '' }], summary: 'Same mark.', improvements: [] } }; }
export async function aiHelp(b) { quizCalls.push(['help', b.kind, b.lang, b.ask || '']); return { body: b.lang === 'ur' ? 'Yeh sawal pressure ki definition pooch raha hai.' : 'It asks you to define pressure.', cached: b.kind === 'explain' ? false : true, cost: 1, credits: 3 }; }
export async function reportMark(pq, check, reason) { quizCalls.push(['report', pq, check, reason]); return { ok: true, already: false }; }
export async function attachAiCheck(sid, pq, check) { quizCalls.push(['attach', sid, pq, check]); return { past_question_id: pq, marks_awarded: 1, session_marks: 5, session_max: 9 }; }
export async function loadQuestionExtras(ids) { quizCalls.push(['extras', ids.length]); return { 1: { syllabus: { status: 'tweaked', note: 'Wording changed in 2025' }, keywords: ['force', { word: 'unit area', alts: ['per area'] }, 'normal'], hints: ['Pressure and its definition', '$p = F/A$', 'Pressure is the force...'] } }; }
admin.markReports = async () => [{ id: 7, created_at: new Date().toISOString(), reason: 'mark_too_low', status: 'open', refunded: 0, past_question_id: 1, check_id: 'c1', code: '9702/22 Q1', subject_code: '9702', who: 'Ali', answer_text: 'force per area', credits: 1, marks_awarded: 0, marks_max: 1, check_status: 'done', result: { points: [{ mark: 'B1', point: 'force / area', awarded: false, comment: 'x', vague: false, near: '' }], summary: 'Missed.' } }];
admin.resolveMarkReport = async (id, status, refund) => { quizCalls.push(['resolve', id, status, refund]); return { ok: true, refunded: refund ? 1 : 0 }; };
admin.quizOverview = async () => ({ settings: { ai_help_enabled: true, ai_help_cost: 1, ai_help_daily_limit: 15, ai_help_global_daily: 300, ai_help_effort: 'low', ai_recheck_effort: 'high', ai_recheck_tries: 2, report_daily_limit: 10 }, help_today: { requests: 3, generated: 1, cached: 2, failed: 0, input_tokens: 900, output_tokens: 200 }, help_30d: { requests: 10, generated: 4, cached: 6 }, cache_size: 4, rechecks_7d: 2, open_reports: 1 });
admin.setQuizSetting = async (k, v) => { quizCalls.push(['qset', k, v]); return admin.quizOverview(); };
admin.hideHelp = async () => ({ hidden: 1 });
admin.syllabusTags = async () => [{ id: 3, status: 'retired', note: 'Removed in 2025', topic_id: 50, past_question_id: null, subject_code: '9702', label: '2 Kinematics', scope: 'topic', updated_at: new Date().toISOString() }];
admin.setSyllabusTag = async (o) => { quizCalls.push(['tag', o]); return { tagged: 1 }; };
admin.clearSyllabusTag = async (id) => { quizCalls.push(['untag', id]); return { ok: true }; };
// ---------- group E (teachers, classes, vouchers, billing, drills): sb.rpc / storage / functions mocks ----------
export const schoolsMock = {
  teacher: null, docs: {}, classes: [{ id: 1, name: 'AS Physics B', subject_code: '9702', archived: false, students: 2, codes: [] }],
  members: [{ user_id: 'u1', name: 'Ali', answered_7d: 12, marks_7d: 20, max_7d: 30, drills_7d: 1, streak: 3 }, { user_id: 'u2', name: 'Sara', answered_7d: 0, marks_7d: 0, max_7d: 0, drills_7d: 0, streak: 0 }],
  pool: 40, myClasses: [], uploads: [], invokes: [],
};
const DRILLS = [
  { id: 11, slug: 'p-label', subject_code: '9702', title: 'Name the parts', format: 'label', items: 2, tries: 0, best: null,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#fff"/></svg>',
    spec: { pins: [{ id: 'a', x: 0.2, y: 0.2, answer: 'Ammeter' }, { id: 'v', x: 0.8, y: 0.8, answer: 'Voltmeter' }], extra: ['Fuse'] } },
  { id: 12, slug: 'c-order', subject_code: '9701', title: 'Put in order', format: 'order', items: 3, tries: 1, best: 2, svg: null,
    spec: { steps: [{ id: 's1', text: 'Rinse the pipette' }, { id: 's2', text: 'Add indicator' }, { id: 's3', text: 'Titrate' }] } },
];
const me = () => ({ teacher: schoolsMock.teacher, docs: schoolsMock.docs, class_limit: 2, classes: schoolsMock.classes.length, moderation: [] });
const SCH = {
  app_teacher_me: () => me(),
  app_teacher_apply: (a) => { schoolsMock.teacher = { status: 'pending', full_name: a.p_full_name, school_id: a.p_school_id, school_name: a.p_school_name || 'Test School', school_email: a.p_school_email, subjects: a.p_subjects, pool: 0 }; return me(); },
  app_teacher_add_doc: (a) => { schoolsMock.docs = { ...schoolsMock.docs, [a.p_kind]: 1 }; return me(); },
  app_school_search: () => [{ id: 7, name: 'Lahore Grammar School', city: 'Lahore' }],
  app_teacher_classes: () => schoolsMock.classes,
  app_class_members: () => schoolsMock.members,
  app_class_code: (a) => ({ code: a.p_kind === 'once' ? 'ABCD2345' : 'WXYZ6789', kind: a.p_kind, uses_left: a.p_kind === 'once' ? 1 : null, expires_at: new Date(Date.now() + 72 * 3600e3).toISOString() }),
  app_teacher_allocate: (a) => { const n = a.p_users ? a.p_users.length : schoolsMock.members.length; schoolsMock.pool -= n * a.p_each; return { students: n, each: a.p_each, total: n * a.p_each, pool: schoolsMock.pool }; },
  app_teacher_pool_history: () => [],
  app_class_join: (a) => (a.p_code === 'ABCD2345' ? (schoolsMock.myClasses = [{ class_id: 1, name: 'AS Physics B', teacher: 'Ms Khan', school_name: 'Lahore Grammar School' }], { ok: true, class_id: 1, name: 'AS Physics B', teacher: 'Ms Khan' }) : { ok: false, reason: 'unknown' }),
  app_my_classes: () => schoolsMock.myClasses,
  app_class_leave: () => { schoolsMock.myClasses = []; return { ok: true }; },
  app_redeem_voucher: (a) => (a.p_code.toUpperCase() === 'WELCOME10' ? { ok: true, kind: 'credits', amount: 10, credits: 13 } : { ok: false, reason: 'unknown' }),
  app_drills: (a) => DRILLS.filter((d) => !a.p_subject || d.subject_code === a.p_subject).map(({ svg, spec, ...d }) => d),
  app_drill: (a) => DRILLS.find((d) => d.id === a.p_id) || null,
  app_drill_attempt: (a) => { const d = DRILLS.find((x) => x.id === a.p_drill); const max = d.spec[d.format === 'order' ? 'steps' : 'pins'].length; return { score: max - a.p_missed.length, max, missed: a.p_missed, streak: 4, rewards: [] }; },
  admin_teachers: () => [{ user_id: 't1', email: 't@x', email_confirmed: true, status: 'pending', full_name: 'Ms Khan', school_id: 7, school_name: 'Lahore Grammar School', school_email: 'k@lgs.edu.pk', subjects: ['9702'], class_limit: null, class_limit_now: 2, pool: 0, letterhead_checked: false, id_checked: false, applied_at: new Date().toISOString(), classes: 0, students: 0, docs: [{ kind: 'id', path: 't1/id-abcdefgh12.pdf', mime: 'application/pdf', size: 2048 }] }],
  admin_teacher_leftover_docs: () => [],
  admin_teacher_decide: () => ({ ok: true, delete_paths: ['t1/id-abcdefgh12.pdf'] }),
  admin_teacher_docs_deleted: (a) => ({ marked: a.p_paths.length, leftover: [] }),
  admin_vouchers: () => [{ id: 1, code: 'WELCOME10', kind: 'credits', amount: 10, max_uses: 100, per_user: 1, active: true, redeemed: 3, waiting: 0, plan_ids: null }],
  admin_voucher_save: (a) => ({ id: 2, ...a.p }),
  admin_drills: () => DRILLS.map((d) => ({ id: d.id, subject_code: d.subject_code, title: d.title, format: d.format, items: d.items, active: true, sort: 0, svg_kb: 0.1, tries: 0, students: 0 })),
  admin_schools_settings: () => ({ teacher_class_limits: { base: 2, plans: {} }, class_member_cap: 300, teacher_alloc_max: 100, renewal_reminder_days: 3, plans: [{ id: 'monthly', name: 'Monthly plan', kind: 'subscription' }] }),
  admin_schools_set_setting: () => SCH.admin_schools_settings(),
};
sb.auth.getSession = async () => ({ data: { session: { user: { id: '00000000-0000-0000-0000-00000000000b' } } } });
sb.storage = { from: () => ({
  upload: async (path) => { schoolsMock.uploads.push(path); return { data: { path }, error: null }; },
  remove: async (paths) => { schoolsMock.uploads.push(...paths.map((p) => `removed:${p}`)); return { data: [], error: null }; },
  createSignedUrl: async (path) => ({ data: { signedUrl: `https://example.supabase.co/sign/${path}` }, error: null }),
}) };
sb.functions = { invoke: async (name, { body }) => { schoolsMock.invokes.push([name, body]); return { data: { url: 'https://billing.stripe.com/p/session/x' }, error: null }; } };

admin.signinSettings = async () => ({ google_signin: globalThis.__google === true });
admin.setSigninSetting = async (k, v) => { signinCalls.push([k, v]); globalThis.__google = v; return { google_signin: v }; };
export const examinerBatch = async () => ({ done: true, calls: 0, cost_usd: 0 });
export const resetTime = () => '5:00 AM';
export const limitText = (m) => m;
export const setMinorNow = () => {};
export const isMinorNow = () => false;
export function isDailyLimit(e) { return e?.hint === 'scan_daily_limit' || /the most for your plan|used today's questions/i.test(String(e?.message || '')); }
export const scanQuota = async () => ({ limit: 100, used: 0, resets_at: null });
export const clearStudentData = () => {};
// Share and earn: the screen sends one post through the share-check function.
export const shareCalls = [];
export async function shareCheck(body) { shareCalls.push(body); return { status: 'accepted', credits: 3, message: 'Thanks for sharing. 3 credits added.' }; }
