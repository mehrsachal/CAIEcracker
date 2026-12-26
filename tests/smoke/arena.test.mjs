// Smoke tests for the arena, duels, boss question, challenges, admin bots and ghost compare (mock API, jsdom).
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, 'mock-api.js');
await esbuild.build({
  entryPoints: [path.join(here, 'arena-entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: path.join(here, 'arena.out.mjs'),
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'warning',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /api\.js$/ }, (a) => a.importer.startsWith(src) ? { path: mock } : undefined);
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://x.test/', pretendToBeVisual: true });
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'InputEvent', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'Image', 'location', 'navigator']) Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true });
globalThis.window.confirm = () => true;
const errors = [];
process.on('unhandledRejection', (e) => errors.push(e));
const m = await import(new URL('./arena.out.mjs', import.meta.url));
const { Compete, Arena, DuelLinkPage, DuelCreateSheet, MatchResult, AdminArena, GhostCompare, ghostLines, render, h, rpcMocks, rpcCalls, sb } = m;
const root = document.getElementById('root');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $$ = (s) => [...document.querySelectorAll(s)];
const $ = (s) => document.querySelector(s);
const btn = (txt) => $$('button, a.btn').find((b) => b.textContent.trim().toLowerCase().startsWith(txt.toLowerCase()));
const click = async (el, ms = 40) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await tick(ms); };
const ok = (c, msg) => { if (!c) { errors.push(new Error('FAIL ' + msg)); console.log('FAIL', msg); } else console.log('ok', msg); };
const text = () => document.body.textContent;
const called = (n) => rpcCalls.filter((c) => c[0] === n);
const iso = (s) => new Date(Date.now() + s * 1000).toISOString();
const Q = (id) => ({ past_question_id: id, answer_type: 'mcq', stem_blocks: [{ type: 'text', md: `Question ${id}` }], options: [{ id: 'A', blocks: [] }, { id: 'B', blocks: [] }, { id: 'C', blocks: [] }, { id: 'D', blocks: [] }] });

// ---------- Compete ----------
rpcMocks.app_arena_counts = () => ({ enabled: true, counts: { '9702': { waiting: 3, playing: 2 } } });
rpcMocks.app_my_duels = () => [
  { id: 'd1', kind: 'live', subject_code: '9702', status: 'finished', result: 'win', score: 7, credited: 0, done: true, counts: false, opponent: { name: 'Practice Pal', is_bot: true, label: 'Practice bot', score: 5 } },
  { id: 'd2', kind: 'link', subject_code: '9702', status: 'active', done: false, counts: true, opponent: { name: 'Sara', is_bot: false, done: true } },
];
rpcMocks.app_boss = () => [{ subject_code: '9702', week_start: '2026-12-21', tried: 1240, solved_pct: 9, reward: 1, mine: null, school: { tried: 18, target: 25, bonus: 2, unlocked: false } }];
rpcMocks.app_challenges = () => [{ id: 7, title: 'March mock challenge', description: 'Finish 5 timed papers.', kind: 'papers', target: 5, progress: 5, state: 'running', days_left: 3, reward: 3, claimed: false }];
rpcMocks.app_challenge_claim = () => ({ ok: true, credited: 3 });
rpcMocks.app_boss_start = () => ({ done: false, q: Q(77) });
rpcMocks.app_boss_answer = ({ p_choice }) => ({ done: true, correct: p_choice === 'B', answer: 'B', choice: p_choice, credited: 1 });
let went = null;
render(h(Compete, { subject: '9702', go: (r) => { went = r; } }), root); await tick(60);
ok(text().includes('3 students waiting in Physics'), 'compete shows the real waiting count');
ok(text().includes('Won 7–5 vs Practice Pal') && $$('.bot-tag').length >= 1, 'a bot duel in the list carries the Practice bot label');
ok(text().includes('Your turn vs Sara'), 'duel by link waiting on me');
ok(text().includes('9% got it right') && text().includes('1,240 tried') && text().includes('18 of 25'), 'boss card with counts and school progress');
await click(btn('Claim'));
ok(called('app_challenge_claim').length === 1 && text().includes('+3 credits'), 'challenge claimed through the server');
await click(btn('Try it'));
ok(text().includes('Question 77') && !JSON.stringify(called('app_boss_start')).includes('correct'), 'boss question opens without the answer');
await click($$('.sheet .option').find((o) => o.textContent.includes('B')));
await click(btn('Lock in my answer'));
ok(text().includes('You beat the boss') && called('app_boss_answer')[0][1].p_choice === 'B', 'boss answer marked on the server');
await click(btn('Enter arena'));
ok(went === 'arena/live?s=9702', 'enter arena goes to the arena screen with the subject');
render(null, root); await tick();

// ---------- Arena: lobby, wait, practice bot, match, result ----------
let duel = 'intro';
let extraReacts = [];
const players = (my, their, extra = {}) => [
  { player_id: 1, me: true, name: 'Ali', is_bot: false, answered: my, score: extra.ms ?? 0, done: false, result: extra.mr ?? null, credited: 0 },
  { player_id: 2, me: false, name: 'Practice Pal', avatar: '🦊', is_bot: true, label: 'Practice bot', answered: their, score: extra.ts ?? 0, done: false, result: extra.tr ?? null },
];
const view = () => {
  const base = { id: 'D', kind: 'live', subject_code: '9702', n: 2, per_q_s: 45, status: 'active', server_now: new Date().toISOString(), counts: false, reactions: extraReacts };
  if (duel === 'intro') return { ...base, players: players(0, 0), round: { idx: 0, opens_at: iso(3), closes_at: iso(48), answered: false, q: Q(1), q_next: Q(2) } };
  if (duel === 'q0') return { ...base, players: players(0, 1), round: { idx: 0, opens_at: iso(-2), closes_at: iso(43), answered: false, q: Q(1), q_next: Q(2) } };
  if (duel === 'answered') return { ...base, players: players(1, 1), round: { idx: 0, opens_at: iso(-3), closes_at: iso(42), answered: true, choice: 'C' } };
  if (duel === 'reveal') return { ...base, players: players(1, 1, { ms: 1 }), round: { idx: 1, opens_at: iso(1.5), closes_at: iso(46.5), answered: false, q: Q(2) }, last: { idx: 0, answer: 'C', players: { 1: { choice: 'C', correct: true }, 2: { choice: 'A', correct: false } } } };
  return { ...base, status: 'finished', players: players(2, 2, { ms: 2, ts: 1, mr: 'win', tr: 'loss' }), review: [{ idx: 0, answer: 'C', players: { 1: { correct: true, ms: 4000 }, 2: { correct: false } } }, { idx: 1, answer: 'A', players: { 1: { correct: true, ms: 5000 }, 2: { correct: true } } }] };
};
rpcMocks.app_arena_enter = () => ({ enabled: true, bots: true, realtime: true, counts: { '9702': { waiting: 0, playing: 0 } }, open: ['9702', '9701'], question_s: 45, bot_wait_s: 20, active: null });
rpcMocks.app_arena_ping = () => ({ realtime: true, counts: {} });
rpcMocks.app_arena_find = () => ({ status: 'waiting', counts: { waiting: 1, playing: 0 }, waited_s: 0, bot_after_s: 20 });
rpcMocks.app_arena_poll = () => ({ status: 'waiting', counts: { waiting: 1, playing: 0 }, waited_s: 21, bot_ready: true });
rpcMocks.app_arena_bot = () => ({ status: 'matched', duel_id: 'D' });
rpcMocks.app_arena_leave = () => null;
rpcMocks.app_duel_state = () => view();
rpcMocks.app_duel_answer = ({ p_choice }) => { duel = 'answered'; return { ...view(), _choice: p_choice }; };
rpcMocks.app_duel_react = () => ({ ok: true, id: 9 });
rpcMocks.app_duel_link_create = () => ({ duel_id: 'L', code: 'ABCD2345', n: 10 });
render(h(Arena, { subject: '9702', uid: 'u-1', onExit() {} }), root); await tick(80);
ok(text().includes('students in the Physics lobby now') && text().includes('No one\'s in the Physics lobby'), 'lobby shows the live count and the empty state');
ok(sb.channels.some((c) => c.topic === 'arena:s:9702') && sb.channels.some((c) => c.topic === 'arena:u:u-1'), 'lobby opens its private live channels');
await click(btn('Find a match'));
ok(text().includes('Finding a player'), 'matching shows the waiting ring');
await tick(3300);
ok(text().includes('Play a practice bot') && text().includes('Keep waiting') && text().includes('Send a duel link instead'), 'after the wait the three choices show (never an automatic bot)');
await click(btn('Play a practice bot'), 80);
ok(called('app_arena_bot').length === 1, 'the bot match starts only when the student picks it');
ok(text().includes('Practice bot') && text().includes('Practice match · not counted'), 'match intro labels the bot and says it does not count');
ok($('.pav.bot svg') && !text().includes('🦊'), 'bot avatar is the robot line icon, not an emoji');
ok(sb.channels.some((c) => c.topic === 'duel:D') && !sb.channels.some((c) => c.topic.startsWith('arena:s:')), 'lobby channels close, match channel opens');
const fire = async () => { for (const c of sb.channels.filter((x) => x.topic === 'duel:D')) c.handlers.forEach((f) => f({ event: 'tick', payload: {} })); await tick(60); };
duel = 'q0'; await fire();
ok(text().includes('Question 1') && $$('.option').length === 4 && $$('.bot-tag').length >= 1, 'question shows with the bot label on its progress bar');
extraReacts = [{ id: 5, mine: false, code: 'gg' }]; await fire();
ok(!$('.toast-react'), 'an incoming reaction is held during a question');
await click($$('.option').find((o) => o.textContent.includes('C')), 80);
ok(called('app_duel_answer')[0][1].p_choice === 'C' && text().includes('Answer locked in: C'), 'answer goes to the server and locks in');
duel = 'reveal'; await fire();
ok(text().includes('The answer was C') && text().includes('+1'), 'reveal after the round closes');
ok($('.toast-react') && $('.toast-react').textContent === 'GG', 'the held reaction shows in the reveal');
await click($$('.reacts .chip').find((c) => c.textContent === 'GG'));
ok(called('app_duel_react').some((c) => c[1].p_code === 'gg'), 'fixed reactions only, sent by code');
duel = 'done'; await fire();
ok(text().includes('You won 2–1') && $$('.strip span').length === 4 && text().includes('Practice match · not counted'), 'result with per question strip, bot match not counted');
render(null, root); await tick(40);
ok(!sb.channels.some((c) => c.topic === 'duel:D'), 'leaving the screen closes the live connection');

// ---------- Duel by link ----------
let linkDone = false;
rpcMocks.app_duel_link_info = () => ({ found: true, mine: false, subject_code: '9702', n: 10, per_q_s: 45, from: 'Sara', status: 'active', full: false, open_for_me: true });
rpcMocks.app_duel_link_join = () => ({ duel_id: 'L' });
rpcMocks.app_duel_next = () => (linkDone ? { done: true, correct_so_far: 1 } : { done: false, idx: 0, n: 10, served_at: new Date().toISOString(), server_now: new Date().toISOString(), per_q_s: 45, q: Q(5) });
rpcMocks.app_duel_answer = () => { linkDone = true; return { saved: true, done: true, correct_so_far: 1 }; };
rpcMocks.app_duel_state = () => ({ id: 'L', kind: 'link', status: 'active', n: 10, players: [{ player_id: 1, me: true, name: 'Ali', answered: 10 }, { player_id: 2, me: false, name: 'Sara', answered: 10, done: true }] });
render(h(DuelLinkPage, { code: 'ABCD2345', onExit() {} }), root); await tick(60);
ok(text().includes('Sara challenged you'), 'duel link page shows who sent it');
await click(btn('Play the duel'), 80);
ok(text().includes('Question 5'), 'joining serves the first question');
await click($$('.option')[1], 80);
ok(text().includes('Your turn is done') && !text().includes('The answer was'), 'duel by link shows no answers until both finish');
render(null, root); await tick();

// ---------- Group duels, friend challenge, rematch (release 9) ----------
rpcMocks.app_duel_link_create = () => ({ duel_id: 'G', code: 'GRP23456', n: 10, max_players: 3, invited: 1 });
render(h(DuelCreateSheet, { open: true, onClose() {}, friend: 'Sara', friendId: 'u-2', subjects: ['9702'] }), root); await tick(40);
const sheetBtn = (t) => Array.from(dom.window.document.querySelectorAll('.sheet button')).find((b) => b.textContent === t);
await click(sheetBtn('3'));
await click(sheetBtn('Send to Sara'), 60);
const mk = called('app_duel_link_create').slice(-1)[0][1];
ok(mk.p_max === 3 && mk.p_invite.length === 1 && mk.p_invite[0] === 'u-2', 'a challenge from a profile invites that friend, with the seats picked');
ok(dom.window.document.body.textContent.includes('Sara can find it on Compete') && dom.window.document.body.textContent.includes('1 more friend'), 'the sheet says where the friend sees it and that one seat is left for the link');
render(null, root); await tick();
const grp = { id: 'G', kind: 'link', status: 'finished', counts: true, n: 10, subject_code: '9702', players: [
  { player_id: 1, me: true, name: 'Ali', score: 6, result: 'loss' }, { player_id: 2, me: false, name: 'Sara', score: 8, result: 'win' }, { player_id: 3, me: false, name: 'Omar', score: 4, result: 'loss' }] };
rpcMocks.app_duel_rematch_info = () => ({ state: 'offered', from: 'Sara' });
rpcMocks.app_duel_rematch = () => ({ duel_id: 'R', code: 'REM23456', made: false });
let opened = null;
render(h(MatchResult, { st: grp, onAgain() {}, onRematch: (id) => { opened = id; } }), root); await tick(60);
ok(text().includes('You came 2nd of 3') && $$('.group-rank li').length === 3, 'a group duel ranks everyone');
ok(text().includes('Sara wants a rematch'), 'the rematch someone asked for shows on the results');
await click(btn('Play the rematch'), 60);
ok(opened === 'R', 'taking the rematch opens the new duel');
render(null, root); await tick();
render(h(MatchResult, { st: { ...grp, players: [grp.players[0], { ...grp.players[1], is_bot: true }], counts: false }, onAgain() {}, onRematch() {} }), root); await tick(40);
ok(!text().includes('rematch'), 'no rematch against a practice bot');
render(null, root); await tick();

// ---------- Admin: bots and demo preview ----------
let bots = [];
rpcMocks.admin_bots = () => bots;
rpcMocks.admin_save_bot = (a) => { bots = [{ id: 'b1', name: a.p_name, avatar: a.p_avatar, skill: a.p_skill, speed_min_s: a.p_speed_min, speed_max_s: a.p_speed_max, active_hours: a.p_hours, paused: a.p_paused, duels: 0, wins: 0, on_now: true }]; return bots; };
render(h(AdminArena, {}), root); await tick(60);
await click(btn('Add a bot'));
const nameInput = $$('input').find((i) => i.maxLength === 20);
nameInput.value = 'Quiz Owl'; nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true })); await tick();
await click($$('button').find((b) => b.textContent === '🦉'));
await click(btn('Save bot'), 60);
const saved = called('admin_save_bot')[0]?.[1];
ok(saved && saved.p_name === 'Quiz Owl' && saved.p_avatar === '🦉' && saved.p_skill.default === 60, 'admin creates a bot with a name, avatar and skill');
ok(text().includes('Quiz Owl') && $$('.bot-tag').length >= 1, 'bot list shows the label');
await click(btn('Demo preview'));
ok($$('.bot-tag').length === 1, 'preview shows the label by default');
await click($$('[role=switch]').find((b) => b.textContent.includes('Hide')));
ok($$('.bot-tag').length === 0, 'admin-only preview can hide the label');
render(null, root); await tick();

// ---------- Ghost compare ----------
const lines = ghostLines({ me: { marks: 30, max: 40, parts: 20, minutes: 50 }, friends: [{ name: 'Ali', marks: 33, max: 40, minutes: 44 }], average: null });
ok(lines[0] === 'Ali finished this paper 6 min faster and 3 marks higher.', 'ghost line reads like the spec');
rpcMocks.app_ghost = () => ({ me: { marks: 30, max: 40, parts: 20, minutes: 50 }, friends: [], average: { n: 12, marks: 25, max: 40, minutes: 55 } });
render(h(GhostCompare, { paperCode: 'P1' }), root); await tick(60);
ok(text().includes('The average student (12 tried it) finished this paper 5 min slower and 5 marks lower.'), 'ghost falls back to the average student');
render(null, root); await tick();

console.log(errors.length ? `ERRORS: ${errors.map(String).join(' | ')}` : 'ARENA ALL GOOD');
process.exit(errors.length ? 1 : 0);
