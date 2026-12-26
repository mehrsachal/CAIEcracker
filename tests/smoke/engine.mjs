// Smoke tests for the progress engine pieces (Home, Me, result lines, setup, warm-up, parent report, Admin).
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, 'mock-api.js');
await esbuild.build({
  entryPoints: [path.join(here, 'engine-entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: path.join(here, 'engine-out.mjs'),
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'error',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /api\.js$/ }, (a) => a.importer.startsWith(src) ? { path: mock } : undefined);
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://x.test/', pretendToBeVisual: true });
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'InputEvent', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle']) Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true });
globalThis.window.scrollTo = () => {};
Object.defineProperty(globalThis, 'location', { value: dom.window.location, configurable: true, writable: true });
const errors = [];
process.on('unhandledRejection', (e) => errors.push(e));
const m = await import(new URL('./engine-out.mjs', import.meta.url));
const { render, h, Home, homeFromEngine, homeData, Results, Profile, TodayCard, ResultLines, MeEngine, Setup, Warmup, ParentReportPage, AdminEngine, countdownCaption, focusCfg,
  logEvent, flushEvents, nextSeries, readCache, setHome, _eventQueue, engineCalls, engineFixtures, isUnder16, suggestCountry } = m;
const root = document.getElementById('root');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $$ = (s) => [...root.querySelectorAll(s)];
const btn = (txt) => $$('button').find((b) => b.textContent.trim().toLowerCase().startsWith(txt.toLowerCase()));
const click = async (el) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await tick(); };
const ok = (c, msg) => { if (!c) { errors.push(new Error('FAIL ' + msg)); console.log('FAIL', msg); } else console.log('ok', msg); };
const text = () => root.textContent;
const primaries = () => $$('.btn-primary').length;
const called = (name) => engineCalls.some((c) => c[0] === name);
const reset = async () => { render(null, root); await tick(); };

// Home: paints from cache with no wait, then the fresh payload; one primary button; ring in words; no XP.
const uid = 'u1';
// The shell's Home reads the engine payload through homeFromEngine (src/shell/adapters.js).
let started = null;
const shellHome = homeFromEngine(engineFixtures.app_home);
render(h(Home, { me: { credits: 2 }, profile: { user_id: uid, streak: 5 }, stats: {}, subject: '9702', resumable: null, home: shellHome,
  onStart: async (c) => { started = c; return null; }, onResume() {}, go() {} }), root);
await tick(60);
ok(text().includes('of 20 min today') && text().includes('6'), 'Home ring shows the engine minutes, labelled in words');
ok(!/\bXP\b/.test(text()), 'no XP on Home');
ok(primaries() === 1, 'exactly one primary button on Home');
ok(/14 min · Physics and Chemistry/.test(text()), 'set line describes today');
ok(text().includes('138') && text().includes('days to Physics Paper 2'), 'countdown tile');
ok(text().includes('Week warrior · 5 of 7 days'), 'next badge tile');
ok(text().includes('9 marks on the table · examined in most papers'), 'Focus next row with marks left');
ok(text().includes('Your 5 day streak ends at midnight') && btn('start 5 min'), 'nudge shows with its action label');
await click(btn("start today's practice")); await tick(40);
ok(called('app_today_set') && started && started.today && started.questions.length === 1, "Start today's practice uses the engine set, questions included");
started = null;
await click($$('.list-row, button').find((b) => b.textContent.includes('Moments') && b.textContent.includes('marks on the table')));
ok(started && started.topicId === 5 && started.limit === 5, 'Focus next starts a 5-part set in one tap');
await click($$('button').find((b) => (b.getAttribute('aria-label') || '').toLowerCase().includes('dismiss') || b.textContent.trim().toLowerCase() === 'not now')); await tick(30);
ok(!text().includes('Your 5 day streak ends at midnight') && engineCalls.some((c) => c[0] === 'app_nudge_action' && c[1].p_action === 'dismiss'), 'dismissing a nudge hides it and tells the server');
await reset();
const hd = await homeData({ user: { id: uid } });
ok(called('app_home') && hd.next_badge.progress === 5 && hd.countdown.subject === 'Physics' && hd.nudge.route === 'start', 'HOME_DATA maps the engine payload for the shell');
setHome(uid, { ...engineFixtures.app_home, nudge: null });
ok(readCache('home_v1', uid).nudge === null, 'engine cache still kept for the engine pieces');

// Today card states
render(h(TodayCard, { home: { ...engineFixtures.app_home, state: 'done', today_minutes: 22 } }), root); await tick();
ok(text().includes("Today's done") && primaries() === 0 && btn('do 5 more'), 'goal reached turns the button secondary');
await reset();
render(h(TodayCard, { home: { ...engineFixtures.app_home, state: 'comeback', nib: { mood: 'sleepy' } } }), root); await tick();
ok(text().includes('Welcome back') && btn('start 5 min'), 'comeback state');
await reset();
render(h(TodayCard, { home: { ...engineFixtures.app_home, set_preview: { crash: true, crash_subject: '9702', crash_component: 2 } } }), root); await tick();
ok(text().includes('Crash mode: Physics Paper 2 questions, timed'), 'crash mode line in the last 14 days');
await reset();
render(h(TodayCard, { home: null }), root); await tick();
ok(text().includes("today's goal") && text().includes('15 min'), 'empty ring shows the goal in words');
await reset();
ok(countdownCaption({ status: 'ok', days: 1, subject: '9702', component: 2 }) === 'Tomorrow: Physics Paper 2', 'countdown tomorrow');
ok(countdownCaption({ status: 'ok', days: 0, subject: '9702', component: 2 }).startsWith('Today: Physics Paper 2'), 'countdown today');
ok(focusCfg({ subject_code: '9702', component: 2, title: 'Paper 2', open_mistakes: 1 }).components[0] === 2, 'paper segment starts that paper');

// Result lines and next action
const engine = { first_quiz: false, today_minutes: 12, goal_minutes: 20,
  lines: [{ kind: 'badge', badge: { id: 'first_steps', name: 'First steps', icon: '*', description: 'Finish your first quiz.' } },
    { kind: 'peer', kind_detail: 'behind', text: 'Students who reach an A here usually redo the Moments questions', action: { label: 'Practise Moments', subject_code: '9702', topic_id: 5 } },
    { kind: 'countdown', countdown: engineFixtures.app_home.countdown },
    { kind: 'next_badge', badge: engineFixtures.app_home.next_badge }],
  predicted: { status: 'ok', subject: '9702', paper: '9702/22/M/J/24', score: 41, max: 60, grade: 'B', next_grade: 'A', next_mark: 46, checked_share: 1 },
  subject_grade: { current: { grade: 'B' }, previous: { grade: 'C' } },
  next_action: { kind: 'focus', title: 'Moments', subject_code: '9702', topic_id: 5, limit: 5 } };
let next = null;
render(h(Results, { data: { res: { marks_awarded: 3, marks_max: 5, engine, profile: { streak: 2 } }, attempts: [], questions: [], cfg: { mode: 'lesson', subject: '9702' } },
  onDone() {}, onRetry() {}, onNext: (c) => { next = c; } }), root);
await tick(80);
ok(!/\bXP\b/.test(text()), 'no XP on the result screen');
ok(text().includes('First steps earned') && text().includes('Students who reach an A here'), 'badge and peer line cards');
ok($$('.result-lines .line').length <= 3, 'at most three line cards');
ok(text().includes('9702/22/M/J/24 · 41/60 ≈ B') && text().includes('A from 46 marks') && text().includes('Physics: B (was C)'), 'predicted grade card');
await click(btn('next: moments'));
ok(next && next.topicId === 5 && next.limit === 5, 'next step starts Focus next');
await reset();
render(h(ResultLines, { engine: { ...engine, first_quiz: true, predicted: null } }), root); await tick();
ok(!text().includes('Students who reach'), 'no peer line on the first quiz');
await reset();

// Me: grids, badges, predicted grades, settings, parent report
render(h(MeEngine, { uid, user: { id: uid }, go() {} }), root); await tick(80);
ok(text().includes('3 h 20 min') && text().includes('212'), 'this week stats');
ok(text().includes('from 3 papers') && text().includes('B ↑'), 'predicted grade with trend');
ok($$('.eng-cell').length === 35, '5-week grid has 35 days');
ok(text().includes('1 of 4 green'), 'subject grid summary');
ok(text().includes('Badges · 1 earned') && $$('.eng-badge.locked').length === 1, 'badges earned, in progress and locked');
ok(!/\bXP\b/.test(text()), 'no XP on Me');
await click($$('.menu-row').find((b) => b.textContent.includes('weekly report'))); await tick(40);
await click([...document.body.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Make a link'))); await tick(40);

ok([...document.body.querySelectorAll('input')].some((i) => i.value.endsWith('#/report/abcdefghijklmnopqrstuvwxyz012345')), 'parent link made and shown once');
await reset();

// Setup: 5 taps to the first question; flag hidden for Years 9 to 11; school row optional
let done = null;
render(h(Setup, { profile: {}, onDone: (p, x) => { done = { p, x }; } }), root); await tick();
ok(text().includes("Hi, I'm Nib. Three quick screens") && primaries() === 1, 'setup screen 1');
await click($$('.choice').find((b) => b.textContent.includes('AS & A Level')));
await click(btn('year 11'));
await click(btn('13 to 15'));
await click(btn('continue'));
await click($$('.choice').find((b) => b.textContent.includes('Physics')));
await click($$('.chip').find((b) => b.textContent.includes('May/June')));
await click(btn('continue')); await tick(40);
ok(called('app_first_quiz'), 'first quiz fetched while screen 3 is open');
ok(text().includes('Pakistan') && text().includes('hidden') && text().includes('Find your school'), 'flag suggested from time zone and hidden for Year 11; school optional');
await tick(450);
await click($$('.uname-field .chip')[0]); await tick(450);
await click(btn('start my first quiz')); await tick(40);
ok(done && done.p.school_year === 11 && done.p.exam_series === 's' && done.p.subjects[0] === '9702' && done.p.onboarded_at, 'setup saves level, year, subjects and exam');
ok(done.x.questions.length === 1 && done.x.subject === '9702', 'first quiz questions handed over');
ok(isUnder16(11) && isUnder16(0) && isUnder16(null) && !isUnder16(12) && isUnder16(12, 'A', 'na') && isUnder16(12, 'A', '13_15') && !isUnder16(13, 'A', '18_plus'), 'under-16 from school year and age range, stricter wins');
ok(suggestCountry('Asia/Dubai') === 'AE' && suggestCountry('America/Lima') === null, 'flag suggestion from time zone');
const ns = nextSeries(new Date('2026-12-26T10:00:00'));
ok(ns[0].label === 'May/June 2027' && ns[1].label === 'Oct/Nov 2027', 'next two exam series from today');
await reset();

// Warm-up
render(h(Warmup, { subjects: ['9702'], onClose() {} }), root); await tick(40);
await click(btn('physics')); await tick(40);
ok(text().includes('The wave equation') || text().includes('The prefix nano'), 'warm-up card shows');
const answer = (t) => (t.includes('wave') ? 'v = fλ' : '10⁻⁹');
await click($$('.option').find((b) => b.textContent === answer(text()))); await tick(400);
await click($$('.option').find((b) => b.textContent === answer(text()))); await tick(500);
ok(text().includes('2 of 2 right') && called('app_drill_finish'), 'warm-up scores and saves');
ok(text().includes('Warmed up earned'), 'warm-up badge shown');
await reset();

// Parent report page
render(h(ParentReportPage, { token: 'abcdefghijklmnopqrstuvwxyz012345' }), root); await tick(40);
ok(text().includes("Ali's week") && text().includes('95 min') && text().includes('Physics: B') && !text().includes('@'), 'parent report shows the week, no contact details');
await reset();

// Admin engine
render(h(AdminEngine, {}), root); await tick(60);
ok(text().includes('Database: 114.4 MB') && text().includes('open Supabase usage'), 'admin stats with Supabase usage link');
await click(btn('grade boundaries')); await tick(40);
ok(text().includes('No boundaries yet') && text().includes('Import CSV'), 'thresholds editor starts empty with CSV import');
await reset();

// Event batching: queued, sent in one call
_eventQueue.length = 0;
logEvent('home_view', 'home'); logEvent('BAD KIND'); logEvent('badge_tap', 'home', { id: 'x' });
ok(_eventQueue.length === 2, 'events queue locally, bad kinds dropped');
const before = engineCalls.filter((c) => c[0] === 'app_log_events').length;
await flushEvents();
const sent = engineCalls.filter((c) => c[0] === 'app_log_events');
ok(sent.length === before + 1 && sent[sent.length - 1][1].p_events.length === 2 && _eventQueue.length === 0, 'one call sends the batch');

console.log(errors.length ? `ERRORS: ${errors.map(String).join(' | ')}` : 'ENGINE ALL GOOD');
process.exit(errors.length ? 1 : 0);
