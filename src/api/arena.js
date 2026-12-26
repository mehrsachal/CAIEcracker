// Arena, duels, challenges, boss question, radar and ghost compare: thin wrappers over the server's app_* calls.
// Every answer is marked on the server; the client never receives a correct option before a round closes.
import { sb } from '../api.js';

function check({ data, error }) {
  if (error) {
    const e = new Error(error.message || String(error));
    e.hint = error.hint || null;
    throw e;
  }
  return data;
}
const rpc = async (name, args) => check(await sb.rpc(name, args));

// ---------- live arena ----------
export const arenaCounts = () => rpc('app_arena_counts');
export const arenaEnter = (realtime = true) => rpc('app_arena_enter', { p_realtime: realtime });
export const arenaPing = (realtime = true) => rpc('app_arena_ping', { p_realtime: realtime });
export const arenaFind = (subject, topicId = null) => rpc('app_arena_find', { p_subject: subject, p_topic: topicId });
export const arenaPoll = () => rpc('app_arena_poll');
export const arenaPlayBot = () => rpc('app_arena_bot');
export const arenaLeave = () => rpc('app_arena_leave');

// ---------- duels (live and by link) ----------
export const duelState = (duelId, since = 0) => rpc('app_duel_state', { p_duel: duelId, p_since: since });
export const duelNext = (duelId) => rpc('app_duel_next', { p_duel: duelId });
export const duelAnswer = (duelId, idx, choice) => rpc('app_duel_answer', { p_duel: duelId, p_idx: idx, p_choice: choice });
export const duelLeave = (duelId) => rpc('app_duel_leave', { p_duel: duelId });
export const duelReact = (duelId, code) => rpc('app_duel_react', { p_duel: duelId, p_code: code });
export const myDuels = (limit = 20) => rpc('app_my_duels', { p_limit: limit });
export const duelLinkCreate = (subject, topicId = null, max = 2, invite = null) =>
  rpc('app_duel_link_create', { p_subject: subject, p_topic: topicId, p_max: max, p_invite: invite && invite.length ? invite : null });
export const duelInvites = async () => (await rpc('app_duel_invites')) || [];
export const duelRematch = (duelId) => rpc('app_duel_rematch', { p_duel: duelId });
export const duelRematchInfo = (duelId) => rpc('app_duel_rematch_info', { p_duel: duelId });
// Subjects a friend and I both study (friends only), for "Challenge" on their profile.
export const duelSharedSubjects = async (user) => (await rpc('app_duel_shared_subjects', { p_user: user })) || [];
export const duelLinkInfo = (code) => rpc('app_duel_link_info', { p_code: code });
export const duelLinkJoin = (code) => rpc('app_duel_link_join', { p_code: code });
export function duelLink(code) { return `${location.origin}${location.pathname}#/duel/${encodeURIComponent(code)}`; }

// Fixed reactions only (no free text between students). Codes match the server's list.
export const REACTIONS = [
  { code: 'gl', text: 'Good luck' }, { code: 'nice', text: 'Nice one' }, { code: 'close', text: 'Close' }, { code: 'gg', text: 'GG' },
  { code: 'e_clap', text: '👏' }, { code: 'e_fire', text: '🔥' }, { code: 'e_muscle', text: '💪' }, { code: 'e_target', text: '🎯' }, { code: 'e_brain', text: '🧠' },
];
export const reactionText = (code) => (REACTIONS.find((r) => r.code === code) || {}).text || '';

// ---------- challenges, boss, radar, ghost ----------
export const loadChallenges = () => rpc('app_challenges');
export const claimChallenge = (id) => rpc('app_challenge_claim', { p_id: id });
export const loadBoss = () => rpc('app_boss');
export const bossStart = (subject) => rpc('app_boss_start', { p_subject: subject });
export const bossAnswer = (subject, choice) => rpc('app_boss_answer', { p_subject: subject, p_choice: choice });
export const loadRadar = () => rpc('app_radar');
export const loadGhost = (paperCode) => rpc('app_ghost', { p_paper_code: paperCode });

// ---------- admin ----------
export const adminArena = {
  settings: () => rpc('admin_arena_settings'),
  setSettings: (patch) => rpc('admin_set_arena_settings', { p: patch }),
  live: () => rpc('admin_arena_live'),
  bots: () => rpc('admin_bots'),
  saveBot: (b) => rpc('admin_save_bot', {
    p_id: b.id || null, p_name: b.name, p_avatar: b.avatar, p_skill: b.skill,
    p_speed_min: Number(b.speed_min_s), p_speed_max: Number(b.speed_max_s), p_hours: b.active_hours || [], p_paused: !!b.paused,
  }),
  pauseBot: (id, paused) => rpc('admin_pause_bot', { p_id: id, p_paused: paused }),
  deleteBot: (id) => rpc('admin_delete_bot', { p_id: id }),
  challenges: () => rpc('admin_challenges'),
  saveChallenge: (id, c) => rpc('admin_save_challenge', { p_id: id || null, p: c }),
  deleteChallenge: (id) => rpc('admin_delete_challenge', { p_id: id }),
  boss: () => rpc('admin_boss'),
  setBoss: (subject, pqId) => rpc('admin_set_boss', { p_subject: subject, p_past_question_id: Number(pqId) }),
};
export const BOT_AVATARS = ['🤖', '🦊', '🐼', '🦉', '🐯', '🐙', '🐧', '🐢', '🦁', '🐨', '🐸', '🦝'];

// ---------- Realtime (arena screen only) ----------
// Opens private broadcast channels the server writes to. Students cannot send on them. Returns a close function,
// which the arena screen calls when the student leaves the lobby or the match. If Realtime fails, the caller
// keeps polling (onStatus(false)).
export function listen(topics, onEvent, onStatus = () => {}) {
  if (!sb.loadRealtime) { onStatus(false); return () => {}; }
  let closed = false;
  let rt = null;
  const chans = [];
  (async () => {
    try { rt = await sb.loadRealtime(); } catch (_) { onStatus(false); return; }
    try { if (rt.setAuth) await rt.setAuth(); } catch (_) { /* polling covers it */ }
    if (closed) return;
    for (const t of topics) {
      const ch = rt.channel(t, { config: { private: true } });
      ch.on('broadcast', { event: '*' }, (m) => onEvent(t, m.event, m.payload || {}));
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') onStatus(true);
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') onStatus(false);
      });
      chans.push(ch);
    }
  })();
  return () => {
    closed = true;
    chans.forEach((c) => { try { rt?.removeChannel(c); } catch (_) { /* ignore */ } });
  };
}

// The server clock is the referee: keep the offset so countdowns match it.
export function clockOffset(serverNow) {
  const t = Date.parse(serverNow);
  return Number.isFinite(t) ? t - Date.now() : 0;
}
