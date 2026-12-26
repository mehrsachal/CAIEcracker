// The tip engine's phone and laptop side: asks the server what it knows, picks at most one tip, keeps track of what
// happened to it. Loaded only on Learn › Today, in Help and in Settings.
import { loadTips, syncTips, unhideTips } from '../api/tips.js';
import { dayNo, isBusy, mayShow, setBannerLimit, shown, usedDays } from '../nudges.js';
import { FIRST, note, pickTip, stageOf } from './engine.js';
import { patchTips, readTipState, readTips, writeTipState } from './store.js';

// Where each button goes. Opening a study plan or the exam date is the screen's own job (onOpen).
export const TARGET = {
  friend_add: 'friends/people', school_add: 'friends/school', exam_date: 'me/study', mistakes: 'practice/mistakes', topics: 'practice/topics',
  quests: 'home/quests', drills: 'practice/drills', timed_paper: 'practice/papers', ai_check: 'practice/topics', duel_friend: 'arena/duels', vs_bot: 'arena/arena',
  arena: 'arena/arena', boss: 'arena/boss', study_plan: 'home', focus_timer: 'focus', daily_goal: 'me/study', leaderboard: 'arena/board', grade: 'me/stats',
  share_card: 'me/stats', parent_report: 'me/study', school_page: 'friends/school', share_earn: 'earn', photo_left: 'practice/topics', downloads: 'practice/papers',
  streak_due: 'home', exam_soon: 'home', idle_topic: 'practice/topics', badge_close: 'me/badges', friend_passed: 'arena/duels',
};
export const ICON = {
  friend_add: 'userPlus', school_add: 'school', exam_date: 'calendar', mistakes: 'review', topics: 'practice', quests: 'target', drills: 'zap', timed_paper: 'clock', ai_check: 'check',
  duel_friend: 'swords', vs_bot: 'bot', arena: 'zap', boss: 'target', study_plan: 'calendar', focus_timer: 'clock', daily_goal: 'flame', leaderboard: 'trophy', grade: 'chart',
  share_card: 'share', parent_report: 'heart', school_page: 'school', share_earn: 'coin', photo_left: 'eye', downloads: 'paper',
  streak_due: 'flame', exam_soon: 'calendar', idle_topic: 'practice', badge_close: 'badge', friend_passed: 'swords',
};
// What only this device sees. Days needed before it counts as used (looking once isn't using).
const SEEN = { 'done.topic_set': ['topics', 1], 'done.quest': ['quests', 1], 'done.plan_set': ['study_plan', 1], 'done.grade': ['grade', 1], 'done.goal': ['daily_goal', 1],
  'done.share_card': ['share_card', 1], 'compete.board': ['leaderboard', 2], 'friends.school': ['school_page', 2] };

function withSeen(state) {
  const u = usedDays(); const f = { ...state.f };
  for (const [id, [tip, need]] of Object.entries(SEEN)) {
    const d = u[id];
    if (Array.isArray(d) && d[2] >= need) { const o = f[tip]; f[tip] = o ? [Math.min(o[0], d[0]), Math.max(o[1], d[1]), Math.max(o[2], d[2])] : [...d]; }
  }
  return { ...state, f };
}

// One call, then what's kept: the limits and words stay on the device until their version changes.
export async function refresh(uid) {
  const kept = readTips(uid);
  const r = await loadTips(kept.config ? kept.v || 0 : 0);
  if (!r?.on) { patchTips(uid, { off: true, at: Date.now() }); return null; }
  const config = r.config || kept.config;
  const state = withSeen(merge(r.state, kept.state));
  patchTips(uid, { off: false, v: r.v, config, weights: r.weights || {}, state, at: Date.now() });
  setBannerLimit(config?.limits?.banners_per_week);
  return { config, weights: r.weights || {}, state, facts: r.facts || {} };
}
// The server's copy leads. What this device saw since the last sync is added; a closed tip stays closed.
function merge(server = {}, local = {}) {
  const t = { ...(server.t || {}) };
  for (const [id, v] of Object.entries(local.t || {})) if (!t[id] || (t[id][2] !== 'x' && (v[2] === 'x' || v[1] > t[id][1] || (v[1] === t[id][1] && v[0] > t[id][0])))) t[id] = v;
  const f = { ...(local.f || {}), ...(server.f || {}) };
  const last = (h) => (h && h.length ? h[h.length - 1][0] : -1e6);
  return { f, t, r: { ...(local.r || {}), ...(server.r || {}) }, h: last(local.h) > last(server.h) ? local.h : server.h || [] };
}

const push = (uid, stage, pick, what) => syncTips({ state: readTipState(uid), stage, tip: { id: pick.id, step: pick.step, what } }).catch(() => {});

// Returns {pick, words} to draw, or null. Asks the server only when a tip could show: the day's slot is free and
// either a set is finished today, or one of the two reminders that make sense on opening could apply.
export async function tipFor({ uid, subject, subjectName, setDone = false, streak = 0, examDays = null, now = new Date() }) {
  const day = dayNo(now); const kept = readTips(uid);
  if (isBusy()) return null;
  // Today's tip stays put until it's used or closed; it isn't a second tip.
  const cur = kept.today;
  const lim = kept.config?.limits;
  if (cur?.day === day && lim && (now.getHours() >= lim.quiet_from || now.getHours() < lim.quiet_to)) return null;
  if (cur?.day === day) return cur.over || (cur.pick.on_open && setDone) ? null : { pick: cur.pick, words: cur.words, stage: cur.stage, again: true };
  if (!mayShow('tip')) return null;
  const reminder = !setDone && ((streak >= 3 && now.getHours() >= 18) || (examDays != null && examDays >= 7 && examDays <= 30));
  if (!setDone && !reminder) return null;
  const asked = `${day}:${setDone ? 1 : 0}`; // once on opening, once after a set, and not again for three hours
  if (kept.asked === asked && Date.now() - (kept.at || 0) < 3 * 3600e3) return null;
  patchTips(uid, { asked });
  const r = await refresh(uid);
  if (!r) return null;
  const facts = { ...r.facts, busy: isBusy(), slot_used_today: r.facts.slot_used_today || !mayShow('tip') };
  const pick = pickTip(facts, r.state, r.config, r.weights, { day, hour: now.getHours() });
  if (!pick?.id) return null;
  const stage = pick.stage || stageOf(facts, r.config.limits);
  if (pick.held) { // measured, never drawn: how many use the feature without a tip
    writeTipState(uid, note(readTipState(uid), pick, 'i', day)); shown('tip'); push(uid, stage, pick, 'i');
    patchTips(uid, { today: { day, pick, over: true } });
    return null;
  }
  const row = r.config.features.find((x) => x.id === pick.id) || r.config.reminders.find((x) => x.id === pick.id);
  const words = wordsFor(row, pick, { ...facts, subject: subjectName });
  return { pick: { ...pick, on_open: !!row.on_open, topic: facts.idle_topic_id, subject: facts.idle_subject || subject }, words, stage };
}

const fill = (t, f) => { let ok = true; const s = String(t || '').replace(/\{(\w+)\}/g, (_, k) => { if (f[k] == null || f[k] === '') { ok = false; return ''; } return f[k]; }); return ok ? s : null; };
export function wordsFor(row, pick, facts) {
  const list = row.says ? [row.says[(pick.words || 1) - 1], ...row.says] : [row];
  for (const w of list) { const bold = fill(w?.bold, facts); const line = fill(w?.line, facts); if (bold && line) return { bold, line, button: row.button }; }
  return { bold: row.where || '', line: '', button: row.button };
}

// Called once when the card has been on screen for two seconds, then for its button or its ×.
export function tipSeen(uid, t) { if (t.again) return; const day = dayNo(); writeTipState(uid, note(readTipState(uid), t.pick, 'i', day)); shown('tip'); patchTips(uid, { today: { day, pick: t.pick, words: t.words, stage: t.stage } }); push(uid, t.stage, t.pick, 'i'); }
export function tipDone(uid, t, what) {
  const cur = readTips(uid).today;
  if (cur?.day !== dayNo()) tipSeen(uid, { ...t, again: false }); // closed or used within two seconds still counts as shown
  writeTipState(uid, note(readTipState(uid), t.pick, what, dayNo()));
  patchTips(uid, { today: { ...(readTips(uid).today || {}), over: true } });
  push(uid, t.stage, t.pick, what);
}

export async function unhide(uid) { const r = await unhideTips(); if (r?.state) writeTipState(uid, withSeen(r.state)); return r?.back || 0; }

// Help › Things to try: what fits this student and hasn't been used yet. Asked for, so it isn't a tip and uses no slot.
export async function thingsToTry(uid, limit = 6) {
  const r = await refresh(uid);
  if (!r) return [];
  const now = { day: dayNo(), hour: new Date().getHours() };
  return r.config.features.filter((x) => x.active !== false && !(r.facts.under16 && !x.under16) && (!x.flag || r.facts.flags?.[x.flag]) && !r.state.f[x.id] && FIRST[x.id]?.(r.facts, now, false))
    .sort((a, b) => a.order - b.order).slice(0, limit)
    .map((x) => ({ id: x.id, ...wordsFor(x, { words: 1 }, r.facts), icon: ICON[x.id] || 'target', to: TARGET[x.id] || 'home' }));
}
