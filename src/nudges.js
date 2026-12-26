// One place that decides whether a tip, a walkthrough step or an upgrade banner may show right now (ledger 80 and 83).
// Every feature entry point has a stable id below; screens mark it with data-feature="<id>" and call featureUsed(id)
// when a student uses it. Rules here: one nudge of any kind a day, never while something is running, never during the
// walkthrough, banners at most twice a week and never in the first 7 days. Which tip to show is src/tips' job.
// Small on purpose: it is in the first download. Everything else about tips loads later.
export const FEATURES = {
  learn_today: 'learn.today', learn_path: 'learn.path', learn_quests: 'learn.quests', focus_timer: 'learn.focus',
  practice_topics: 'practice.topics', practice_papers: 'practice.papers', practice_mistakes: 'practice.mistakes', practice_drills: 'practice.drills',
  arena_live: 'compete.arena', leaderboard: 'compete.board', duels: 'compete.duels', boss: 'compete.boss',
  feed: 'friends.feed', kudos: 'friends.kudos', people: 'friends.people', invite: 'friends.invite', school: 'friends.school', classes: 'friends.classes',
  profile: 'me.profile', profile_edit: 'me.profile_edit', my_code: 'me.my_code', share_profile: 'me.share', badges: 'me.badges',
  credits: 'me.credits', earn: 'me.earn', settings: 'me.settings', help: 'top.help', subject_switch: 'top.subject',
  picture_answer: 'play.picture', ai_marking: 'play.ai_marking', mark_scheme: 'play.mark_scheme',
  // Finished, not just opened. The tip engine counts these; everything else it needs it reads on the server.
  topic_set: 'done.topic_set', quest: 'done.quest', plan_set: 'done.plan_set', grade_view: 'done.grade', goal_change: 'done.goal', share_card: 'done.share_card',
};

// Kept per student, not per browser, because many share a family computer. Only feature ids and day numbers, under a key
// that signing out leaves alone, so one student's tips never use up another's.
let key = 'ccn.anon';
export const hash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
const DAY = 86400e3;
let busy = false; // true while a question, paper, match or timer runs
let touring = false; // true while the first walkthrough is open
export function setBusy(on) { busy = !!on; }
export function setTouring(on) { touring = !!on; }

function state() { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch (_) { return {}; } }
function put(s) { try { localStorage.setItem(key, JSON.stringify(s)); } catch (_) { /* private mode */ } }
export const dayNo = (d = new Date()) => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2027, 0, 1)) / DAY);

// {feature: [first day, last day, number of days]}
export function featureUsed(id) {
  const s = state(); const d = dayNo(); const u = s.used?.[id];
  s.used = { ...(s.used || {}), [id]: Array.isArray(u) ? [u[0], d, u[2] + (u[1] === d ? 0 : 1)] : [d, d, 1] };
  put(s);
}
// One listener for every entry point marked data-feature="<id>" (main.jsx starts it once).
export function watchFeatures() {
  document.addEventListener('click', (e) => { const el = e.target?.closest?.('[data-feature]'); if (el && !el.disabled) featureUsed(el.dataset.feature); }, true);
}
export function wasUsed(id) { return !!state().used?.[id]; }
export function usedDays() { return state().used || {}; }

// Who is signed in, and since when: the account's age keeps banners out of the first week. Without a date, this browser's
// first visit stands in.
export function setNudgeUser(uid, createdAt = null) {
  key = uid ? `ccn.${hash(String(uid))}` : 'ccn.anon';
  const s = state(); const d = Math.min(s.since ?? 1e6, createdAt ? dayNo(new Date(createdAt)) : dayNo());
  if (d !== s.since) { s.since = d; put(s); }
}

// kind: 'tip' | 'walkthrough' | 'banner'. Returns true if one may show now; call shown(kind) when it does.
export function mayShow(kind) {
  if (busy) return false;
  if (kind === 'walkthrough') return true;
  if (touring) return false;
  const s = state(); const d = dayNo();
  if (s.day === d) return false;
  if (kind !== 'banner') return true;
  if (s.since == null) { s.since = d; put(s); return false; }
  return d - s.since >= 7 && (s.banners || []).filter((x) => x > d - 7).length < (s.max ?? 2);
}
export function shown(kind) {
  if (kind === 'walkthrough') return;
  const s = state(); const d = dayNo();
  s.day = d;
  if (kind === 'banner') s.banners = [...(s.banners || []), d].slice(-4);
  put(s);
}
export function setBannerLimit(n) { const s = state(); if (Number.isFinite(n) && s.max !== n) { s.max = n; put(s); } }
export const isBusy = () => busy || touring;
