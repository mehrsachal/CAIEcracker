// One place that decides whether a tip, a walkthrough step or an upgrade banner may show right now (hook for the tip
// engine, ledger 80 and 83). Every feature entry point has a stable id below; screens mark it with data-feature="<id>"
// and call featureUsed(id) when a student uses it. The tip engine replaces mayShow() and reads these ids; until then
// mayShow keeps the rule from the design spec: at most one nudge a day, never during a question, paper or timer.
export const FEATURES = {
  learn_today: 'learn.today', learn_path: 'learn.path', learn_quests: 'learn.quests', focus_timer: 'learn.focus',
  practice_topics: 'practice.topics', practice_papers: 'practice.papers', practice_mistakes: 'practice.mistakes', practice_drills: 'practice.drills',
  arena_live: 'compete.arena', leaderboard: 'compete.board', duels: 'compete.duels', boss: 'compete.boss',
  feed: 'friends.feed', kudos: 'friends.kudos', people: 'friends.people', invite: 'friends.invite', school: 'friends.school', classes: 'friends.classes',
  profile: 'me.profile', profile_edit: 'me.profile_edit', my_code: 'me.my_code', share_profile: 'me.share', badges: 'me.badges',
  credits: 'me.credits', earn: 'me.earn', settings: 'me.settings', help: 'top.help', subject_switch: 'top.subject',
  picture_answer: 'play.picture', ai_marking: 'play.ai_marking', mark_scheme: 'play.mark_scheme',
};

const KEY = 'cc.nudge';
let busy = false; // true while a question, paper or timer runs
export function setBusy(on) { busy = !!on; }

function state() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; } }
function put(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* private mode */ } }

export function featureUsed(id) { const s = state(); s.used = { ...(s.used || {}), [id]: Date.now() }; put(s); }
// One listener for every entry point marked data-feature="<id>" (main.jsx starts it once).
export function watchFeatures() {
  document.addEventListener('click', (e) => { const el = e.target?.closest?.('[data-feature]'); if (el && !el.disabled) featureUsed(el.dataset.feature); }, true);
}
export function wasUsed(id) { return !!state().used?.[id]; }

// kind: 'tip' | 'walkthrough' | 'banner'. Returns true if one may show now; call shown(kind) when it does.
export function mayShow(kind) {
  if (busy) return false;
  if (kind === 'walkthrough') return true;
  const s = state(); const day = new Date().toDateString();
  return s.lastDay !== day;
}
export function shown(kind) { const s = state(); if (kind !== 'walkthrough') s.lastDay = new Date().toDateString(); put(s); }
