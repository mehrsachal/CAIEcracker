// Tip engine: pure functions, no AI, no network, no storage. Runs on the phone, tested by tests/smoke/tips.mjs.
// The nightly learning is in SQL (pp__tip_nightly); the limits and words come from the server (app_tips).
// pickTip(facts, state, cfg, weights, now) -> { id, step, kind, group, stage, held, why } or null (say nothing).
// facts  = what the server already knows about this student (app_home)          now = { day, hour } local
// state  = { f:{feature:[firstDay,lastDay,times]}, t:{tip:[timesShown,lastDay,'i'|'o'|'x'|'u'|'l', lapses, extra]}, h:[[day,id,group,'i'|'o'|'x']...],
//           r:{tip:day} = introduced by the first walkthrough, so the tip starts with its second wording }
//          i = ignored so far, o = opened but not used, x = closed for good, u = used, l = lapsed reminder shown
// Days are whole numbers (days since 1 Jan 2027). Conditions are plain code because the site's CSP bars evaluating text as code.

export const FIRST = {
  exam_date: (f) => f.sets >= 1 && !f.exam_set,
  mistakes: (f) => f.sets >= 2 && f.mistakes_open >= 5,
  topics: (f) => f.sets >= 2,
  quests: (f) => f.sets >= 2,
  friend_add: (f) => f.sets >= 1 && f.friends === 0,
  school_add: (f) => f.sets >= 1 && !f.school_set,
  drills: (f) => f.sets >= 3 && f.has_drills,
  timed_paper: (f) => f.sets >= 3 && f.answers >= 30 && f.papers_open,
  ai_check: (f) => f.written_self >= 2 && f.checks_left >= 1,
  duel_friend: (f) => f.sets >= 5 && f.friends >= 1,
  vs_bot: (f) => f.sets >= 5 && f.friends === 0,
  arena: (f) => f.sets >= 8 && f.accuracy >= 0.4,
  boss: (f) => f.sets >= 10 && f.boss_open,
  study_plan: (f) => f.exam_set && f.exam_days != null && f.exam_days <= 120,
  focus_timer: (f) => f.study_days >= 3,
  daily_goal: (f) => f.study_days >= 5 && f.goal_misfit,
  leaderboard: (f) => f.study_days >= 4,
  grade: (f) => f.papers >= 1,
  share_card: (f) => f.badges >= 3,
  parent_report: (f) => f.study_days >= 7,
  school_page: (f) => f.school_set && f.school_mates >= 3,
  share_earn: (f) => f.study_days >= 7,
  photo_left: (f) => f.paid && f.photo_left >= 3 && f.written_self >= 1,
  downloads: (f) => f.paid && f.downloads_left >= 1,
  streak_due: (f, now) => f.streak >= 3 && f.streak_due && now.hour >= 18,
  exam_soon: (f) => f.exam_days != null && f.exam_days >= 7 && f.exam_days <= 30,
  idle_topic: (f) => f.idle_topic != null,
  badge_close: (f) => f.badge_progress >= 0.8,
  friend_passed: (f, now, likesCompete) => f.friend_passed != null && likesCompete,
};
const NEED = {
  mistakes: (f) => (f.mistakes_open >= 10 ? 1.25 : 1),
  timed_paper: (f) => (f.exam_days != null && f.exam_days <= 90 ? 1.25 : 1),
};
const SOON = new Set(['exam_date', 'mistakes', 'friend_add', 'school_add']);                              // goals, or had nothing to show on day one: may follow after a day
const STUDY = new Set(['study', 'papers', 'habit', 'me']);

export function stageOf(f, lim) {
  if (!f.sets) return 'new';
  if (f.account_days <= 0) return 'day1';
  if (f.away >= 3) return 'back';
  if (f.exam_days != null && f.exam_days >= 0 && f.exam_days <= lim.exam_from) return 'exam';
  if (f.account_days <= 7) return f.study_days <= 2 ? 'day2' : 'week1';
  if (f.active7 >= 5 && f.minutes7 >= 150) return 'heavy';
  return 'steady';
}

// Small stable hash so every device of a student makes the same choice.
export function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ (h >>> 15)) >>> 0; }

// Ignoring tips makes them rarer; opening one brings the usual number back.
export function weekLimit(state, lim) {
  let run = 0;
  for (let i = (state.h || []).length - 1; i >= 0 && state.h[i][3] !== 'o'; i--) run++;
  return Math.max(1, lim.tips_per_week - (run >= 4 ? 2 : run >= 2 ? 1 : 0));
}

// Reasons to say nothing at all right now. Returns a word for Admin's "why", or null.
export function quiet(f, state, lim, now) {
  if (!lim.on) return 'off';
  if (f.tips_off) return 'student switched tips off';
  if (f.busy) return 'busy';                                            // quiz, paper, mock, focus timer, payment, support, sign-up, any sheet open
  if (f.account_days <= 0 || !f.sets) return 'first day';
  if (now.hour >= lim.quiet_from || now.hour < lim.quiet_to) return 'late';
  if (f.exam_today) return 'exam day';
  if (f.away >= 3) return 'just back';                                   // away = days since they last studied, not counting today
  if (lim.exam_hush && f.exam_days != null && f.exam_days <= lim.exam_hush) return 'exam hush';
  if (f.slot_used_today) return 'one a day';                            // tip, banner, popup or upgrade card, whichever came first
  const last7 = (state.h || []).filter((x) => x[0] > now.day - 7).length;
  if (last7 >= weekLimit(state, lim)) return 'weekly limit';
  return null;
}

export function pickTip(f, state, cfg, weights = {}, now) {
  const lim = cfg.limits;
  const q = quiet(f, state, lim, now);
  if (q) return { id: null, why: q };
  const stage = stageOf(f, lim);
  const basic = lim.under18_basic && f.under18;                          // fixed order, nothing learned
  const hist = state.h || [];
  const lastGroup = hist.length ? hist[hist.length - 1][2] : null;
  const closed = {}; Object.entries(state.t || {}).forEach(([id, t]) => { if (t[2] === 'x') { const g = groupOf(cfg, id); closed[g] = (closed[g] || 0) + 1; } });
  const compete = ['duel_friend', 'arena', 'leaderboard', 'boss'].some((k) => state.f?.[k]);
  const badSet = f.last_set_pct != null && f.last_set_pct < lim.low_score_pct;
  const out = [];

  for (const r of cfg.reminders) {
    if (r.active === false || (f.under16 && !r.under16)) continue;
    if (r.stages !== 'any' && !r.stages.split(' ').includes(stage)) continue;
    const t = state.t?.[r.id];
    if (t && (t[2] === 'x' || now.day - t[1] < r.every_days)) continue;
    if (!r.on_open && (!f.set_done_today || badSet)) continue;
    if (r.on_open && f.set_done_today) continue;                         // already studied: nothing to remind
    if (!FIRST[r.id](f, now, compete)) continue;
    out.push({ id: r.id, kind: 'reminder', group: 'reminder', step: 1, words: 1, first: false, score: r.tier === 1 ? 100 - out.length : r.score });
  }

  // Feature tips wait until a set is finished today, and never follow a hard one.
  if (f.set_done_today && !badSet) {
    for (const x of cfg.features) {
      if (x.active === false || (f.under16 && !x.under16)) continue;
      if (x.flag && !f.flags?.[x.flag]) continue;
      if (closed[x.group] >= 2) continue;                                // closed two of this kind: that kind stops
      let fit = x.fit[stage] || 0;
      if (!fit || (stage === 'exam' && !STUDY.has(x.group))) continue;
      const use = state.f?.[x.id]; const t = state.t?.[x.id];
      if (t?.[2] === 'x') continue;
      const toured = state.r?.[x.id];                                     // the walkthrough already said the first wording
      const shows = toured != null ? lim.shows - 1 : lim.shows;
      let step = 1; let lapsed = false; let restart = false;
      if (use) {
        // Used, then dropped: one light reminder, twice at most, only for features meant to be used again.
        lapsed = x.regular && use[2] <= 3 && now.day - use[1] >= lim.lapsed_after
          && (!t || t[2] !== 'l' || now.day - t[1] >= lim.lapsed_every) && (!t || now.day - t[1] >= lim.lapsed_after) && (t?.[3] || 0) < lim.lapsed_max;
        if (!lapsed) continue;
        step = 2;
      } else if (t) {
        const extra = t[0] >= shows && toured != null && stage === 'exam' && fit >= 2 && !t[4];   // one fresh start when exams come near, with the first wording, which only the walkthrough used
        if (t[0] >= shows && !extra) continue;
        const gap = t[2] === 'o' ? lim.opened_gap : lim.gaps[Math.min(t[0], lim.gaps.length) - 1];
        if (now.day - t[1] < (extra ? 30 : gap)) continue;
        step = t[0] + 1; restart = extra;
      } else if (toured != null && now.day - toured < (SOON.has(x.id) ? lim.tour_gap_soon : lim.tour_gap)) continue;
// Which of the three wordings: always one this student hasn't seen. None left means the tip is finished.
      const words = restart ? 1 : (t?.[0] || 0) + 1 + (toured != null || t?.[3] > 0 || (lapsed && !t) ? 1 : 0);
      if (words > 3) continue;
      const first = !use && !t;                                            // first tip for this feature: the only kind the learning counts
      if (!FIRST[x.id](f, now, compete)) continue;
      const need = NEED[x.id] ? NEED[x.id](f) : 1;
      const learned = basic || !lim.learning ? 1 : weights.tip?.[`${x.id}|${stage}`] ?? weights.tip?.[x.id] ?? 1;
      const lastUsed = Object.entries(state.f || {}).sort((a, b) => b[1][0] - a[1][0])[0]?.[0];
      const next = basic || !lim.learning ? 1 : weights.pair?.[`${lastUsed}>${x.id}`] ?? 1;
      const fresh = x.launched_day != null && now.day - x.launched_day <= 21 ? 1.3 : 1;
      const tired = lapsed ? 1 : lim.tired[Math.min(t?.[0] || 0, lim.tired.length - 1)];   // new things first, follow-ups after
      const variety = x.group === lastGroup && stage !== 'exam' ? 0.7 : 1;
      // The two goals of the first two weeks, a first quiz and then people, go ahead of every other feature when they are due.
      const goal = x.goal && f.account_days <= lim.goal_days ? 50 : 0;
      const score = goal + fit * need * learned * next * fresh * tired * variety;
      out.push({ id: x.id, kind: lapsed ? 'lapsed' : 'feature', group: x.group, step, words, first, score, order: x.order, parts: { goal, fit, need, learned, next, fresh, tired, variety } });
    }
  }
  const ok = out.filter((c) => c.score >= lim.min_score).sort((a, b) => b.score - a.score || (a.order || 0) - (b.order || 0));
  if (!ok.length) return { id: null, why: 'nothing worth saying', stage };
  // One pick in ten takes the runner-up, so quieter features keep getting a fair test.
  let c = ok[0];
  if (lim.learning && !basic && c.score < 50 && ok[1] && hash(`${f.uid}|${now.day}|x`) % lim.explore_1_in === 0) c = { ...ok[1], explored: true };
  // Held back (the server decides who): log the pick, draw nothing.
  return { ...c, stage, held: !!f.held };
}
const groupOf = (cfg, id) => cfg.features.find((x) => x.id === id)?.group || 'reminder';

// What happened to the tip: 'i' seen, 'o' button pressed, 'x' closed. Call once with 'i' when it has been seen for 2 seconds, then again if o or x.
export function note(state, pick, what, day) {
  const s = { r: { ...(state.r || {}) }, f: { ...(state.f || {}) }, t: { ...(state.t || {}) }, h: [...(state.h || [])] };
  const old = s.t[pick.id] || [0, 0, 'i', 0, 0];
  const first = what === 'i';
  const st = what === 'i' && pick.kind === 'lapsed' ? 'l' : what;
  s.t[pick.id] = [old[0] + (first ? 1 : 0), day, what === 'x' ? 'x' : st, (old[3] || 0) + (first && pick.kind === 'lapsed' ? 1 : 0),
    old[4] || (first && old[0] >= (state.r?.[pick.id] != null ? 2 : 3) ? 1 : 0)];
  if (first) s.h.push([day, pick.id, pick.group, 'i']); else if (s.h.length) s.h[s.h.length - 1] = [...s.h[s.h.length - 1].slice(0, 3), what];
  s.h = s.h.slice(-12);
  return s;
}
// The feature was really used (finished, not just opened).
export function used(state, id, day) {
  const u = state.f?.[id];
  return { ...state, f: { ...(state.f || {}), [id]: u ? [u[0], day, u[2] + (u[1] === day ? 0 : 1)] : [day, day, 1] } };
}

// The walkthrough: call after each stop. Rows the student saw are marked as introduced; things done by hand count as used.
export function tourStop(state, stop, under16, day) {
  let s = { ...state, r: { ...(state.r || {}) } };
  const rows = stop.rows ? stop.rows.filter((x) => x.who === 'all' || !under16) : [stop];
  for (const row of rows) for (const id of row.tips) s.r[id] ??= day;
  for (const id of stop.used || []) s = used(s, id, day);
  return s;
}
export function tourOrder(tour, f) {
  const soon = f.exam_days != null && f.exam_days >= 0 && f.exam_days <= tour.exam_soon_days;
  return soon ? tour.exam_soon_order.map((id) => tour.stops.find((s) => s.id === id)) : tour.stops;
}
