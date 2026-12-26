// Smoke tests for the walkthrough and the tip engine (ledger 80, 83, 84), all on made-up students.
// 1 the rules on random moments, 2 five simulated students using the real client code for 60 days, 3 the screens.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, 'mock-api.js');
const out = path.join(here, 'out-tour.mjs');
await esbuild.build({
  entryPoints: [path.join(here, 'tour-entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: out,
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'error',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /(^|\/)api\.js$/ }, (a) => (a.importer.startsWith(src) ? { path: mock } : undefined));
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) console.error(e); });
const dom = new JSDOM('<!doctype html><div id="app"></div><div id="root"></div>', { url: 'https://x.test/#/home', pretendToBeVisual: true, virtualConsole: vc });
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'InputEvent', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'location', 'navigator', 'history', 'Image'])
  Object.defineProperty(globalThis, k, { value: dom.window[k] ?? globalThis[k], configurable: true, writable: true });
const errors = []; process.on('unhandledRejection', (e) => errors.push(e));
const M = await import(`${out}?t=${Date.now()}`);
const { render, h, Setup, openTour, resumeTour, isTourOpen, STOPS, stopsFor, readTour, TipSlot, HelpExtras, TipSettings, AdminTips, T, E, S, N, rpcCalls, rpcMocks, calls } = M;
const root = document.getElementById('root');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.querySelector(s); const $$ = (s) => [...document.querySelectorAll(s)];
const btn = (t, at = document) => [...at.querySelectorAll('button, a.btn')].find((b) => b.textContent.trim().toLowerCase().startsWith(t.toLowerCase()));
const click = async (el, ms = 40) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await tick(ms); };
const key = async (k, ms = 60) => { await tick(40); (document.activeElement || document.body).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); await tick(ms); };
const type = async (el, v, ms = 40) => { el.value = v; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); await tick(ms); };
const until = async (f, ms = 3000) => { const t = Date.now(); let v; while (!(v = f()) && Date.now() - t < ms) await tick(20); return v; };
let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok', m); };
const called = (n) => rpcCalls.filter((c) => c[0] === n);

// The limits and words exactly as the migration seeds them.
const mig = fs.readdirSync(path.resolve(here, '../../supabase/migrations')).find((f) => f.includes('_y01_'));
const cfg = JSON.parse(fs.readFileSync(path.resolve(here, '../../supabase/migrations', mig), 'utf8').split('$cfg$')[1]);
const lim = cfg.limits;
let seed = 7; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return ((seed >>> 8) & 0xffffff) / 0x1000000; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const facts = (p = {}) => ({ uid: `u${ri(0, 1e6)}`, account_days: ri(0, 90), sets: ri(0, 14), study_days: ri(0, 12), away: rnd() < 0.2 ? ri(3, 20) : ri(0, 2), exam_set: rnd() < 0.5, exam_days: rnd() < 0.5 ? ri(0, 150) : null,
  mistakes_open: ri(0, 15), friends: ri(0, 2), has_drills: rnd() < 0.7, answers: ri(0, 80), papers_open: rnd() < 0.9, written_self: ri(0, 4), checks_left: ri(0, 3), accuracy: rnd(), boss_open: rnd() < 0.5,
  goal: 20, goal_misfit: rnd() < 0.3, papers: ri(0, 2), badges: ri(0, 5), school_set: rnd() < 0.5, school_mates: ri(0, 6), paid: rnd() < 0.2, photo_left: ri(0, 30), downloads_left: ri(0, 5), streak: ri(0, 9), streak_due: rnd() < 0.5,
  idle_topic: rnd() < 0.2 ? 'Moments' : null, badge_progress: rnd(), friend_passed: rnd() < 0.2 ? 'Ali' : null, active7: ri(0, 7), minutes7: ri(0, 300), set_done_today: rnd() < 0.7, last_set_pct: ri(0, 100),
  slot_used_today: rnd() < 0.1, busy: rnd() < 0.1, tips_off: rnd() < 0.05, under16: rnd() < 0.5, exam_today: rnd() < 0.02, flags: { quests: true, boss: true, focus_timer: true, share_earn: rnd() < 0.5 }, ...p });

// ---------- 1. the rules ----------
{
  let shown = 0; let broke = 0;
  for (let i = 0; i < 60000; i++) {
    const f = facts(); const now = { day: 100, hour: ri(0, 23) }; const p = E.pickTip(f, { f: {}, t: {}, h: [] }, cfg, {}, now);
    if (!p.id) continue; shown++;
    const x = cfg.features.find((y) => y.id === p.id);
    if (f.busy || f.tips_off || f.slot_used_today || !f.sets || f.account_days <= 0 || now.hour < 6 || now.hour >= 23 || f.away >= 3 || f.exam_today) broke++;
    if (f.under16 && ['share_earn', 'photo_left', 'downloads', 'arena', 'school_page', 'friend_passed'].includes(p.id)) broke++;
    if (p.id === 'downloads') broke++; // never before Cambridge's written permission
    if (x && (!f.set_done_today || f.last_set_pct < 40 || (p.stage === 'exam' && ['compete', 'friends'].includes(x.group)))) broke++;
  }
  ok(shown > 5000 && broke === 0, `60,000 random moments: ${shown} tips, ${broke} rule breaks`);
  const said = new Set(STOPS.flatMap((s) => [...(s.used || []), ...(s.tips || []), ...(s.places || []).flatMap((p) => p.items.flatMap((x) => x.tips))]));
  ok(cfg.features.every((x) => said.has(x.id) !== ['photo_left', 'downloads', 'share_earn'].includes(x.id)), 'every feature is on a walkthrough stop, except the paid and earning ones');
  ok(STOPS.map((s) => s.id).slice(0, 4).join() === 'first_q,set_done,classmates,invite', 'a quiz first, then school and friends');
  ok(stopsFor({ examDays: 20 }).map((s) => s.id).slice(0, 4).join() === 'first_q,set_done,where,classmates' && stopsFor({ examDays: 20 }).length === STOPS.length, 'exams close: study stops come first, nothing is lost');
  ok(stopsFor({ off: ['group', 'first_q'] }).length === STOPS.length - 1, 'Admin can switch a stop off, but not the first quiz');
  const words = JSON.stringify([cfg.features.map((x) => x.says), STOPS]);
  ok(!/don't miss|hurry|last chance|falling behind|only today|unlimited|upgrade/i.test(words), 'no pressure or selling words');
  ok(cfg.features.every((x) => x.says.length === 3 && x.says.every((s) => s.bold.length <= 44 && s.line.length <= 70) && T.TARGET[x.id] && T.ICON[x.id]) && cfg.reminders.every((x) => T.TARGET[x.id] && T.ICON[x.id]), 'every tip has three short wordings, an icon and a place to go');
}

// ---------- 2. five simulated students, 60 days, the real client code and a pretend server ----------
const RealDate = Date; let offset = 0;
const FakeDate = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); } static now() { return RealDate.now() + offset; } };
{
  globalThis.Date = FakeDate;
  const base = new RealDate(); base.setHours(17, 0, 0, 0);
  const people = [
    { name: 'New', comes: (d) => d % 4 !== 3, friends: 0 },
    { name: 'Quiet', comes: (d) => d === 0 || d === 5 || d === 19 || d === 40, friends: 0 },
    { name: 'Returning', comes: (d) => d < 6 || d > 20, friends: 1 },
    { name: 'Heavy', comes: () => true, friends: 3, school: true, mins: 260 },
    { name: 'Under-16', comes: (d) => d % 3 !== 2, friends: 1, under16: true, exam: 80 },
    { name: 'Closes everything', comes: () => true, friends: 0, close: true },
  ];
  for (const w of people) {
    localStorage.clear(); const uid = `sim-${w.name}`; seed = 11;
    // the pretend server: one tip a day like pp_nudge_log, and a copy of the state for the second device
    const srv = { state: {}, log: {}, held: false };
    let sets = 0; let study = 0; let last = 0; let streak = 0; const seenOn = {}; const closed = {}; const all = []; let duringBusy = 0; let after = 0; let night = 0; const recent = [];
    let f = null;
    rpcMocks.app_tips = ({ p_v }) => ({ on: true, v: 1, config: p_v === 1 ? null : cfg, weights: {}, state: srv.state, facts: { ...f, slot_used_today: !!srv.log[N.dayNo()] } });
    rpcMocks.app_tip_sync = ({ p }) => { if (p.state) srv.state = JSON.parse(JSON.stringify(p.state)); if (p.tip) { const d = N.dayNo(); if (srv.log[d] && srv.log[d] !== p.tip.id) return { ok: false, why: 'one a day' }; srv.log[d] = p.tip.id; } return { ok: true }; };
    for (let d = 0; d < 60; d++) {
      const at = (hr) => { offset = base.getTime() + d * 86400e3 + (hr - 17) * 3600e3 - RealDate.now(); };
      if (!w.comes(d)) continue;
      const away = d - last; streak = away <= 1 ? streak + 1 : 1; study++; recent.push(d);
      const mk = (doneToday) => facts({ uid, account_days: d, sets, study_days: study, away: d ? away : 0, exam_set: w.exam != null, exam_days: w.exam != null ? w.exam - d : null, mistakes_open: Math.min(20, sets * 2), friends: w.friends, school_set: !!w.school, answers: sets * 6,
        streak, streak_due: true, active7: recent.filter((x) => x > d - 7).length, minutes7: w.mins || 60, set_done_today: doneToday, last_set_pct: ri(35, 95), busy: false, tips_off: false, under16: !!w.under16, exam_today: w.exam === d, paid: false, held: false, goal_misfit: study === 6, badges: Math.floor(study / 4) });
      N.setNudgeUser(uid, new RealDate(base.getTime()));
      const open = async (hr, doneToday, busy) => {
        at(hr); f = mk(doneToday); N.setBusy(busy);
        const t = await T.tipFor({ uid, subject: '9702', subjectName: 'Physics', setDone: doneToday, streak, examDays: f.exam_days });
        N.setBusy(false);
        if (!t) return;
        if (busy) duringBusy++;
        if (hr >= 23 || hr < 6) night++;
        (seenOn[d] ??= new Set()).add(t.pick.id);
        if (closed[t.pick.id]) after++;
        if (!t.again) all.push({ d, id: t.pick.id, bold: t.words.bold, line: t.words.line });
        T.tipSeen(uid, t);
        const r = rnd();
        if (w.close || r < 0.15) { T.tipDone(uid, t, 'x'); closed[t.pick.id] = true; } else if (r < 0.5) T.tipDone(uid, t, 'o');
        await Promise.resolve();
      };
      await open(16, false, false);          // opens the app
      await open(17, false, true);           // in the middle of a question
      sets += ri(1, 2); last = d;
      await open(18, true, true);            // a timer or a match is running
      await open(18, true, false);           // back on Learn after a set
      await open(20, true, false);           // and again in the evening
      const mine = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])); localStorage.clear();
      await open(21, true, false);           // on another computer the same evening
      localStorage.clear(); Object.entries(mine).forEach(([k, v]) => localStorage.setItem(k, v));
      await open(23, true, false);           // late
    }
    const days = Object.keys(seenOn).length;
    ok(Object.values(seenOn).every((s) => s.size === 1), `${w.name}: never two tips in a day (${days} tips in 60 days)`);
    ok(duringBusy === 0 && night === 0, `${w.name}: nothing during a question, match or timer, and nothing late at night`);
    ok(after === 0, `${w.name}: closed tips stay closed (${Object.keys(closed).length} closed)`);
    const ds = all.map((x) => x.d); ok(ds.every((d) => ds.filter((x) => x > d - 7 && x <= d).length <= 3), `${w.name}: never more than three in any seven days`);
    ok(!all.some((x) => x.d === 0), `${w.name}: no tips on the first day`);
    if (w.under16) ok(!all.some((x) => ['arena', 'school_page', 'share_earn', 'photo_left', 'downloads', 'friend_passed'].includes(x.id)), 'Under-16: nothing meant for 16 and over');
    if (w.name === 'Quiet') ok(days <= 3, 'Quiet: hardly any tips');
    if (w.name === 'Returning') ok(!all.some((x) => x.d === 21), 'Returning: nothing on the day they come back');
    if (w.name === 'New') ok(['friend_add', 'school_add'].includes(all[0]?.id) && ['friend_add', 'school_add'].includes(all[1]?.id), 'New: friends and school come first');
    const feat = all.filter((x) => cfg.features.some((y) => y.id === x.id)).map((x) => x.bold); ok(new Set(feat).size === feat.length, `${w.name}: the same words never show twice`);
  }
  // the shared slot with banners
  localStorage.clear(); offset = 0; N.setNudgeUser('b1', new RealDate(RealDate.now() - 3 * 86400e3)); ok(!N.mayShow('banner'), 'no upgrade banner in the first week');
  N.setNudgeUser('b2', new RealDate(RealDate.now() - 30 * 86400e3)); ok(N.mayShow('banner') && N.mayShow('tip'), 'later, a banner may show');
  N.shown('banner'); ok(!N.mayShow('tip') && !N.mayShow('banner'), 'a banner uses up the day: no tip after it');
  offset = 86400e3; N.shown('banner'); offset = 2 * 86400e3; ok(!N.mayShow('banner') && N.mayShow('tip'), 'two banners a week at most');
  N.setNudgeUser('b1'); ok(N.mayShow('tip'), 'on a shared computer the other student keeps their own slot'); N.setTouring(true); ok(!N.mayShow('tip') && !N.mayShow('banner'), 'nothing else shows during the walkthrough'); N.setTouring(false);
  globalThis.Date = RealDate; offset = 0; localStorage.clear();
}

// ---------- 3. the screens ----------
const mcq = (id, right = 'B') => ({ past_question_id: id, answer_type: 'mcq', marks: 1, subject_code: '9702', stem_blocks: [{ type: 'text', md: `Question ${id}` }], options: ['A', 'B', 'C', 'D'].map((x) => ({ id: x, blocks: [{ type: 'text', md: `${x} says ${id}` }] })), correct_answer: { option: right } });
let quests = { set: false, avatar: false, round: false, no_round: false, chest: false, credits: 0 };
let tourCfg = { on: true, off: [], reward: 2, contacts: false, exam_soon_days: 45, exam_days: null, school: false, avatar: null, under16: false, age: '16_17' };
Object.assign(rpcMocks, {
  app_tour: () => ({ ...tourCfg, quests }), app_tour_quiz: () => ({ kind: 'mcq', subject: '9702', questions: [mcq(1), mcq(2), mcq(3)] }),
  app_tour_round: () => ({ ok: true, subject: '9702', bot: { name: 'Practice bot', avatar: '🤖', is_bot: true }, plan: [{ ok: true, ms: 10 }, { ok: false, ms: 10 }, { ok: false, ms: 9000 }], questions: [mcq(11), mcq(12), mcq(13)] }),
  app_tour_round_done: ({ p_choices }) => { quests = { ...quests, round: true }; return { mine: p_choices.filter((x) => x === 'B').length, theirs: 1, quests }; },
  app_tour_chest: () => { quests = { ...quests, chest: true, credits: 2 }; return { ok: true, credits: 2, balance: 5, quests }; },
  app_set_look: () => { quests = { ...quests, avatar: true }; return { ok: true }; }, app_tip_sync: () => ({ ok: true }), app_log_events: () => ({ saved: 1 }),
});
const user = { id: 'uid-1' }; const profile = { user_id: 'uid-1', username: 'sara_k', subjects: ['9702'], under16: false, age_range: '16_17' };
const h1 = () => $('#cc-tour h1')?.textContent || '';

// set-up: two screens, a username already filled in, then the walkthrough
{
  let saved = null; let gone = false;
  rpcMocks.app_username_check = ({ p_username }) => ({ ok: !!p_username, message: null, suggestions: ['steady_orbit', 'quiet_comet'] });
  const draw = () => render(gone ? null : h(Setup, { profile: { user_id: 'uid-1' }, onDone: async (p) => { saved = p; gone = true; draw(); } }), root);
  draw(); await tick();
  ok($('.dots').getAttribute('aria-label') === 'Step 1 of 2', 'set-up has two screens');
  await click(btn('AS & A Level')); await click(btn('Year 12')); await click(btn('16 to 17')); await click(btn('Continue'));
  await until(() => $('.uname-field input')?.value); ok($('.uname-field input').value === 'steady_orbit', 'a free username is filled in');
  await click($$('.choice').find((x) => /Physics/.test(x.textContent))); await click(btn('Not sure yet')); await until(() => !btn('Start my first quiz').disabled);
  await click(btn('Start my first quiz')); await until(() => h1());
  ok(saved?.subjects?.[0] === '9702' && saved.onboarded_at, 'set-up saves the profile'); ok(h1() === "Let's get one right", 'the walkthrough opens on a question');
  ok(called('app_tour_quiz').length === 1, 'the first questions are fetched once, while the screen is open'); ok(document.getElementById('app').inert === true && !N.mayShow('tip'), 'the app behind it is out of reach and stays quiet');
}
// a laptop with only a keyboard, from the first question to the end
{
  const main = () => $('#cc-tour .tour-main:not(:disabled)');
  await key('b'); ok(/first one right/.test($('#cc-tour').textContent) && $('.option.right'), 'pressing B answers and celebrates the first right answer');
  await key('Enter'); ok(h1() === 'Next one', 'Enter moves on'); await key('1'); ok(/The answer is B/.test($('#cc-tour').textContent), 'a wrong answer is told plainly'); await key('Enter'); await key('B'); await key('Enter');
  await until(() => h1() !== 'Last one'); ok(calls.at(-1).attempts.length === 3 && calls.at(-1).attempts[1].marks_awarded === 0, 'the set is saved with real marks'); quests.set = true;
  ok(['First set done', 'Your first badge'].includes(h1()), 'the badge is named only when it was earned'); await key('Enter');
  ok(h1() === 'Find your classmates', 'then classmates'); ok(btn('Not now', $('#cc-tour')) && getComputedStyle(btn('Not now', $('#cc-tour'))), 'saying no is a full button');
  await click(btn('Find my school')); await type($('.sheet input[type=search]'), 'lah', 320); await click($$('.sheet .row')[0], 80);
  await until(() => /Already here/.test($('#cc-tour').textContent)); ok(/Bilal/.test($('#cc-tour').textContent), 'school saved, classmates shown'); await click(btn('Add', $('#cc-tour'))); ok(/Asked/.test($('#cc-tour').textContent), 'a friend request is one press');
  await click(main()); ok(h1() === 'Study with a friend', 'then an invite'); await until(() => btn('Copy my link'));
  ok(btn('Copy my link').classList.contains('tour-main') && btn('Email') && btn('WhatsApp') && /ABC1234/.test($('.tour-code').textContent), 'on a laptop: copy, email and a code to type, with WhatsApp and QR as extras');
  ok(/^mailto:\?subject=/.test(btn('Email').getAttribute('href')) && /^https:\/\/wa\.me\/\?text=/.test(btn('WhatsApp').getAttribute('href')), 'the student sends it themselves'); ok(!btn('Pick a contact'), 'no contact picker unless Admin turned it on');
  await click(btn('QR code'), 120); ok($('.sheet svg[role=img]'), 'the QR code draws on the device'); await key('Escape'); await click(btn('Continue', $('#cc-tour')));
  ok(h1() === 'Pick your look', 'then an avatar'); await click($$('.tour-avatars button')[2]); await click(btn('Looks good'), 80);
  ok(h1() === 'Beat the practice bot' && /Bot/.test($('.tour-bot').textContent), 'then a round against a labelled bot'); await key('Enter');
  for (let i = 0; i < 3; i++) { await key('b'); await key('Enter', 60); }
  await until(() => /You beat the practice bot/.test($('#cc-tour').textContent)); ok(/3 : 1/.test($('#cc-tour').textContent), 'the score comes from the server'); await key('Enter');
  ok(h1() === 'Open your chest' && $$('.tour-quests .done').length === 3, 'three starter quests done'); await key('Enter', 80); ok(/You earned 2 credits/.test($('#cc-tour').textContent), 'the chest gives real credits'); await key('Enter', 80);
  ok(h1() === 'Your weekly group', 'the weekly group'); await key('Enter');
  ok(h1() === 'Where things are' && $$('.tour-where section').length === 5 && $$('.tour-where li').length >= 20, 'one last stop: the five tabs and what is in each'); await click($$('.tour-where .tab')[2]); ok(/Duels/.test($('.tour-where .on').textContent), 'on a phone a press shows that tab'); await click(main()); ok(!isTourOpen() && document.getElementById('app').inert === false, 'and back to the app');
  const end = called('app_tip_sync').at(-1)[1].p; ok(end.tour.stop === 'end' && end.tour.secs >= 0, 'the end is reported once'); ok(end.state.f.vs_bot && end.state.f.quests && end.state.r.friend_add != null && end.state.r.mistakes == null, 'the tip engine knows what was tried and introduced; a name alone is neither');
}
// skip, resume, under-16, exam soon
{
  quests = { ...quests, chest: false, round: false }; tourCfg = { ...tourCfg, school: false, age: 'u13', under16: true };
  localStorage.removeItem('cc.tour');
  await openTour({ uid: 'uid-2', profile: { ...profile, under16: true, age_range: 'u13' }, subject: '9702' }); await until(() => h1());
  await key('b'); await key('Enter'); await key('b'); await key('Enter'); await key('b'); await key('Enter'); await until(() => /badge|First set/.test(h1())); await key('Enter');
  ok(/Check with a parent first/.test($('#cc-tour').textContent), 'under-16s are told to check with a parent before adding a school'); await click(btn('Not now', $('#cc-tour'))); await until(() => btn('Copy my link'));
  ok(!btn('WhatsApp') && btn('Copy my link'), 'under 13: no WhatsApp button');
  ok(readTour('uid-2').id === 'invite' && readTour('uid-1') === null, 'the place is kept for this student only');
  await click($('.tour-skip')); ok(!isTourOpen(), 'Skip leaves at once'); ok(called('app_tip_sync').at(-1)[1].p.tour.stop === 'invite', 'and says where'); ok(called('app_tip_sync').at(-1)[1].p.state.r.friend_add == null, 'a skipped stop is not counted as introduced');
  ok(!(await resumeTour({ uid: 'uid-2', profile, subject: '9702' })), 'nobody is pulled back in after skipping');
  const kept = readTour('uid-2'); delete kept.left; M.writeTour(kept);
  ok(await resumeTour({ uid: 'uid-2', profile, subject: '9702' }), 'after a reload within 30 minutes it carries on'); await until(() => h1()); ok(h1() === 'Study with a friend', 'at the same stop'); await click($('.tour-skip'));
  M.writeTour({ ...kept, at: Date.now() - 31 * 60000 }); ok(!(await resumeTour({ uid: 'uid-2', profile, subject: '9702' })), 'later than that, only Help offers it');
  await openTour({ uid: 'uid-3', profile: { ...profile, under16: true }, subject: '9702', again: true }); await until(() => h1());
  const names = []; while (isTourOpen() && names.length < 20) { names.push(...$$('.tour-where li').map((b) => b.textContent)); await click(btn('Not now', $('#cc-tour')) || $('#cc-tour .tour-main'), 60); }
  ok(names.includes('Duels') && !names.includes('Live arena') && !names.includes('School'), 'under-16s are not shown the live arena or the school page');
  tourCfg = { ...tourCfg, on: false }; await openTour({ uid: 'uid-4', profile, subject: '9702' }); await tick(80); ok(!isTourOpen(), 'switched off in Admin, it never opens'); tourCfg = { ...tourCfg, on: true };
}
// the tip card, Help and Settings
{
  localStorage.clear(); N.setNudgeUser('uid-5', new Date(Date.now() - 5 * 86400e3)); let went = null;
  const f = facts({ uid: 'x', account_days: 5, sets: 5, study_days: 3, away: 0, friends: 0, school_set: false, exam_set: false, exam_days: null, set_done_today: true, last_set_pct: 80, busy: false, tips_off: false, slot_used_today: false, under16: false, exam_today: false, held: false, streak: 0 });
  rpcMocks.app_tips = () => ({ on: true, v: 1, config: { ...cfg, limits: { ...lim, quiet_from: 24, quiet_to: 0 } }, weights: {}, state: {}, facts: f });
  const slot = (done) => render(h(TipSlot, { uid: 'uid-5', subject: '9702', subjectName: 'Physics', setDone: done, streak: 0, examDays: null, go: (r) => { went = r; } }), root);
  const n0 = called('app_tips').length; slot(false); await tick(60); ok(!$('.tip-card') && called('app_tips').length === n0, 'before a set there is no tip and no request');
  slot(true); await until(() => $('.tip-card')); ok($$('.tip-card .btn').length === 1 && $('.tip-x').getAttribute('aria-label'), 'after a set: one tip, one button, one ×');
  await tick(2150); ok(called('app_tip_sync').at(-1)[1].p.tip.what === 'i', 'it counts as shown after two seconds in view');
  render(null, root); slot(true); await tick(60); ok($('.tip-card'), 'the same tip is still there on coming back');
  await click($('.tip-go')); ok(went && !$('.tip-card') && called('app_tip_sync').at(-1)[1].p.tip.what === 'o', 'the button opens the feature'); render(null, root); slot(true); await tick(60); ok(!$('.tip-card'), 'and no second tip that day'); render(null, root);
  rpcMocks.app_tips_unhide = () => ({ ok: true, back: 2, state: {} }); render(h(TipSettings, { uid: 'uid-5', off: false, onToggle() {} }), root); await click(btn('Show hidden tips again')); ok(/2 hidden tips/.test(root.textContent), 'Settings brings hidden tips back');
  render(null, root); render(h(HelpExtras, { uid: 'uid-5', profile, subject: '9702', go() {} }), root); await until(() => /Things to try/.test(root.textContent)); ok(btn('Take the tour') || /Take the tour/.test(root.textContent), 'Help offers the tour and things to try'); render(null, root);
}
// Admin
{
  let sent = null;
  const d = { config: cfg, weights: {}, tour_config: { on: true, off: [], reward: 2, invite_contacts: false, exam_soon_days: 45 }, tips: [{ tip: 'mistakes', shown: 120, opened: 40, closed: 9, used_first: 30, shown_first: 100, used_without: 4, held_back: 25 }],
    back: [{ held: false, students: 200, back7: 90, first_quiz: 160, with_school: 80, with_friend: 60 }, { held: true, students: 22, back7: 8, first_quiz: 18, with_school: 7, with_friend: 5 }], tour: [{ stop: 'end', n: 150, avg_secs: 170 }, { stop: 'invite', n: 50, avg_secs: 60 }], stages: { steady: 40, quiet: 12 }, moves: [] };
  rpcMocks.admin_tips = () => d; rpcMocks.admin_save_tips = ({ p }) => { sent = p; return d; };
  render(h(AdminTips, {}), root); await until(() => /The two goals/.test(root.textContent));
  ok(/80%/.test(root.textContent) && /25% left|50 left here/.test(root.textContent), 'Admin shows the goals and where the walkthrough loses people'); ok($$('.bar-row.warn').length === 1, 'and marks the stop that loses more than 15%');
  await click(btn('Turn off')); ok(sent.tour.off.length === 1, 'a stop can be switched off'); await click(btn('Wrong answers count too')); ok(btn('Save') && $$('.fits select').length === 6, 'each tip can be edited'); render(null, root);
}
{ // Every tip opens a page that exists: an unknown sub-page silently falls back to the last one the student had open.
  const read = (f) => fs.readFileSync(path.join(src, 'screens', f), 'utf8');
  const subs = (f) => [...read(f).match(/SUBS = \[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map((x) => x[1]);
  const pages = { home: ['quests'], arena: subs('ArenaHome.jsx'), friends: subs('social/Friends.jsx'), me: [...subs('MeTab.jsx'), 'study', 'progress'], practice: ['topics', 'papers', 'mistakes', 'drills'], focus: [], earn: [] };
  const lost = Object.entries(T.TARGET).filter(([, r]) => { const [tab, sub] = r.split('/'); return !pages[tab] || (sub && !pages[tab].includes(sub)); });
  ok(!lost.length, `every tip opens a real page${lost.length ? `: ${lost}` : ''}`);
}
ok(errors.length === 0, `no stray errors${errors.length ? `: ${errors[0]?.message}` : ''}`);
fs.rmSync(out, { force: true });
console.log(bad ? `TOUR AND TIPS: ${bad} FAILED` : 'TOUR AND TIPS ALL GOOD');
process.exit(bad ? 1 : 0);
