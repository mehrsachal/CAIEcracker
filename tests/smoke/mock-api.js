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
export const sb = { auth: { signOut() {} } };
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
export async function loadPlans() { return [{ id: 'pk-pass', kind: 'pack', provider: 'safepay', name: 'Monthly pass (rupees)', credits: 40, price_cents: 150000, currency: 'pkr', active: true }, { id: 'monthly', kind: 'subscription', name: 'Monthly plan', credits: 60, price_cents: 800, currency: 'usd', active: true }, { id: 'starter', kind: 'pack', name: 'Starter pack', credits: 10, price_cents: 300, currency: 'usd', active: true }]; }
export async function loadCreditHistory() { return [{ id: 1, delta: 3, kind: 'signup', note: 'Welcome credits', created_at: new Date().toISOString() }]; }
export function money(c, cur = 'usd') { return cur === 'pkr' ? `Rs ${Math.round(c / 100).toLocaleString('en-PK')}` : `$${(c / 100).toFixed(2)}`; }
export async function startCheckout() { return { url: 'https://checkout.stripe.com/x' }; }
export async function openPortal() { return { url: 'https://billing.stripe.com/x' }; }
export async function adminUserAction() { return { ok: true }; }
export const WEBHOOK_URL = 'https://example.supabase.co/functions/v1/stripe-webhook';
export const admin = {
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
