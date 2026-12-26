// Smoke tests for group E: teacher area, classes, vouchers, renewal reminder and cancel, drills, admin.
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, 'mock-api.js');
const out = path.join(here, 'out-schools.mjs');
await esbuild.build({
  entryPoints: [path.join(here, 'schools-entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: out,
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'error',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /api\.js$/ }, (a) => (a.importer.startsWith(src) ? { path: mock } : undefined));
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
import { VirtualConsole } from 'jsdom';
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => { if (!/Not implemented: navigation/.test(e.message)) console.error(e); });
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://x.test/#/classes?code=abcd-2345', pretendToBeVisual: true, virtualConsole: vc });
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'InputEvent', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'location', 'navigator', 'Blob']) {
  Object.defineProperty(globalThis, k, { value: dom.window[k] ?? globalThis[k], configurable: true, writable: true });
}
const errors = [];
process.on('unhandledRejection', (e) => errors.push(e));
const m = await import(out + '?t=' + Date.now());
const { DrillsTab, render, h, Teacher, Classes, Drills, DrillPlayer, AdminSchools, RenewalNotice, VoucherBox, PlanRow, Store, S, rpcCalls, schoolsMock } = m;
const root = document.getElementById('root');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const btn = (txt) => $$('button').find((b) => b.textContent.trim().toLowerCase().startsWith(txt.toLowerCase()));
const click = async (el, ms = 40) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await tick(ms); };
const type = async (el, v) => { if (!el) throw new Error('missing input'); el.value = v; el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); await tick(); };
const submit = async (form) => { form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); await tick(60); };
const waitFor = async (fn, ms = 3000) => { const t0 = Date.now(); let v; while (!(v = fn()) && Date.now() - t0 < ms) await tick(25); return v; };
const ok = (c, msg) => { if (!c) { errors.push(new Error('FAIL ' + msg)); console.log('FAIL', msg); } else console.log('ok', msg); };
const fresh = async (vnode) => { render(null, root); await tick(); render(vnode, root); await tick(60); };
const called = (name) => rpcCalls.filter((c) => c[0] === name);

// ---- pure helpers ----
{
  const spec = { pins: [{ id: 'a', x: 0.2, y: 0.2, answer: 'Ammeter' }, { id: 'v', x: 0.8, y: 0.8, answer: 'Voltmeter' }], extra: ['Fuse'] };
  ok(JSON.stringify(S.gradeChoices('label', spec, { a: 'Ammeter', v: 'Fuse' })) === '["v"]', 'label grading finds the wrong pin');
  ok(JSON.stringify(S.choiceOptions('label', spec)) === '["Ammeter","Fuse","Voltmeter"]', 'label options mix in distractors');
  const ms = { spots: [{ id: 'x', x: 0.5, y: 0.5, r: 0.1 }, { id: 'y', x: 0.1, y: 0.1, r: 0.05 }] };
  ok(JSON.stringify(S.gradeMistakes(ms, [{ x: 0.55, y: 0.52 }, { x: 0.9, y: 0.9 }])) === '["y"]', 'mistake grading by tap radius');
  ok(JSON.stringify(S.gradeOrder({ steps: [{ id: '1' }, { id: '2' }, { id: '3' }] }, ['1', '3', '2'])) === '["2","3"]', 'order grading by position');
  ok(S.svgProblem('<svg viewBox="0 0 4 3"><script>alert(1)</script></svg>') && S.svgProblem('<svg><a href="https://x">x</a></svg>') && !S.svgProblem('<svg viewBox="0 0 4 3"><rect/></svg>'), 'svg check refuses scripts and links');
  ok(Math.abs(S.svgRatio('<svg viewBox="0 0 400 300">') - 0.75) < 1e-9, 'svg aspect ratio from viewBox');
  const soon = new Date(Date.now() + 2 * 86400e3).toISOString();
  ok(S.renewalInfo({ subscription: { status: 'active', current_period_end: soon }, settings: { renewal_reminder_days: 3 } })?.due === true, 'renewal due 2 days out');
  ok(S.renewalInfo({ subscription: { status: 'active', current_period_end: soon, cancel_at_period_end: true }, settings: {} })?.due === false, 'no reminder once cancelled');
  ok(S.renewalInfo({ subscription: { status: 'active', current_period_end: soon }, settings: { renewal_reminder_days: 0 } })?.due === false, 'reminder off at 0 days');
  ok(S.rupeeHint(800, 'usd', 280) === 'about Rs 2,240' && S.rupeeHint(800, 'pkr', 280) === null, 'rupee hint for dollar prices');
  ok(S.normaliseCode(' abcd-2345 ') === 'ABCD2345', 'class code normalised');
}

// ---- teacher applies, uploads proof ----
await fresh(h(Teacher, { me: { credits: 5 }, go() {} }));
ok(root.textContent.includes('Teachers can make classes'), 'teacher apply form shows');
await type($('input[autocomplete="name"]'), 'Ms Khan');
await type($('input[placeholder^="Start typing"]'), 'Lahore Gr');
await click(await waitFor(() => $$('button').find((b) => b.textContent.includes('Lahore Grammar School'))));
ok(root.textContent.includes('Lahore Grammar School') && btn('change'), 'school picked from search');
await click($$('button.chip').find((b) => b.textContent.includes('Physics')));
await submit($('form'));
const apply = called('app_teacher_apply').pop();
ok(apply && apply[1].p_school_id === 7 && apply[1].p_full_name === 'Ms Khan' && apply[1].p_subjects.includes('9702'), 'apply sends name, school id and subjects');
ok(root.textContent.includes('Proof that you teach') && root.textContent.includes('we delete it as soon as we decide'), 'pending screen asks for proof and explains ID deletion');
{
  const input = $$('input[type=file]')[1];
  const file = new dom.window.File(['%PDF-1.4'], 'id.pdf', { type: 'application/pdf' });
  Object.defineProperty(input, 'files', { value: [file] });
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true })); await tick(80);
  ok(schoolsMock.uploads.some((p) => /^00000000-0000-0000-0000-00000000000b\/id-[A-Za-z0-9]{8,40}\.pdf$/.test(p)) && called('app_teacher_add_doc').length === 1, 'ID uploads to own folder and is recorded');
  ok(root.textContent.includes('Sent'), 'uploaded proof marked sent');
  const bad = new dom.window.File(['x'], 'a.gif', { type: 'image/gif' });
  ok(S.proofProblem(bad) && S.proofProblem({ type: 'application/pdf', size: 6e6 }), 'wrong type and big files refused before upload');
}

// ---- approved teacher: classes, codes, credits ----
schoolsMock.teacher = { status: 'approved', full_name: 'Ms Khan', school_id: 7, school_name: 'Lahore Grammar School', subjects: ['9702'], pool: 40 };
await fresh(h(Teacher, { me: { credits: 5 }, go() {} }));
ok(root.textContent.includes('Class credit pool') && root.textContent.includes('40') && root.textContent.includes('Your classes (1 of 2)'), 'teacher home with pool and class count');
await click($$('button').find((b) => b.textContent.includes('AS Physics B')), 80);
ok(root.textContent.includes('Ali') && root.textContent.includes('12 questions this week'), 'class students listed with activity');
await click(btn('single use code'));
ok(root.textContent.includes('ABCD2345'), 'single use code made and shown');
await click(btn('give credits to all'));
await click(btn('give 10 credits'), 60);
const alloc = called('app_teacher_allocate').pop();
ok(alloc && alloc[1].p_each === 5 && alloc[1].p_users === null && /^[0-9a-f-]{36}$/.test(alloc[1].p_request), 'credits given to the whole class with a request id');
ok(!/message/i.test(root.textContent.replace(/messages? you/gi, '')), 'no messaging controls in teacher area');

// ---- student joins a class from a link ----
await fresh(h(Classes, { go() {} }));
ok($('input[aria-label="Class code"]').value === 'ABCD2345', 'join link fills the code');
ok(root.textContent.includes("They can't message you"), 'join screen explains what the teacher sees');
await submit($('form'));
ok(root.textContent.includes('You joined AS Physics B') && root.textContent.includes('Ms Khan'), 'student joins the class');
await type($('input[aria-label="Class code"]'), 'zzzz9999'); await submit($('form'));
ok(root.textContent.includes("couldn't find that code"), 'bad code explained');

// ---- voucher in the Store, renewal reminder, one-tap cancel ----
const soon = new Date(Date.now() + 2 * 86400e3).toISOString();
const subMe = { credits: 3, profile: { timezone: 'Asia/Karachi' }, settings: { stripe_ready: true, usd_pkr_rate: 280, renewal_reminder_days: 3 }, subscription: { status: 'active', plan_id: 'monthly', current_period_end: soon, cancel_at_period_end: false } };
await fresh(h(Store, { me: subMe, refreshMe() {} }));
ok(root.textContent.includes('Your monthly plan renews on') && root.textContent.includes('Cancel my plan in one tap'), 'store shows renewal reminder and one-tap cancel');
ok(!root.textContent.includes('about Rs') && root.textContent.includes('Card payments are in US dollars'), 'card prices in dollars, with no guess by country');
await type($('input[aria-label="Voucher code"]'), 'welcome10');
await submit($('form.voucher-box'));
ok(root.textContent.includes('10 credits added'), 'credit voucher redeemed');
await click(btn('cancel my plan in one tap'), 60);
ok(schoolsMock.invokes.some(([n, b]) => n === 'billing' && b.action === 'cancel'), 'cancel asks the billing function for the portal cancel page');
await fresh(h(PlanRow, { me: subMe, go() {} }));
ok(root.textContent.includes('Cancel my monthly plan'), 'Me has a cancel row');
await fresh(h(RenewalNotice, { me: { ...subMe, subscription: { ...subMe.subscription, current_period_end: new Date(Date.now() + 10 * 86400e3).toISOString() } } }));
ok(!root.textContent.includes('renews'), 'no reminder 10 days out');

// ---- drills ----
dom.reconfigure({ url: 'https://x.test/#/drills' });
await fresh(h(Drills, { go() {} }));
ok(root.textContent.includes('Practical drills') && root.textContent.includes('Name the parts') && root.textContent.includes('Put in order'), 'drill list shows');
await fresh(h(DrillsTab, { go() {}, subject: '9701' }));
ok(root.textContent.includes('Put in order') && !root.textContent.includes('Name the parts') && $$('button.chip.on').map((b) => b.textContent).join() === 'Chemistry' && root.textContent.includes('60 second warm-up'),
  'Practice > Drills opens on the subject picked in Practice');
await click($$('button.chip').find((b) => b.textContent === 'All'));
ok(root.textContent.includes('Name the parts'), 'Drills can still show all subjects');
await fresh(h(DrillPlayer, { id: 11, onExit() {} }));
ok($('.drill-pic img') && $('.drill-pic img').getAttribute('src').startsWith('data:image/svg+xml'), 'drill picture shown through an img');
ok(btn('check').disabled, 'check waits until every pin has an answer');
await click($$('.drill-spot')[0]); await click($$('.sheet .chip').find((b) => b.textContent === 'Ammeter'));
await click($$('.drill-spot')[1]); await click($$('.sheet .chip').find((b) => b.textContent === 'Fuse'));
await click(btn('check'), 80);
const att = called('app_drill_attempt').pop();
ok(att && att[1].p_drill === 11 && JSON.stringify(att[1].p_missed) === '["v"]', 'drill sends only the missed items');
ok(root.textContent.includes('You got 1 of 2') && root.textContent.includes('streak: 4 days') && root.textContent.includes('Voltmeter'), 'drill result with streak and the right answer');
await fresh(h(DrillPlayer, { id: 12, onExit() {} }));
ok($$('.drill-steps li').length === 3 && $$('.drill-steps .mv').length === 6, 'order drill with move buttons');
await click(btn('check'), 80);
ok(called('app_drill_attempt').pop()[1].p_drill === 12, 'order drill graded and sent');

// ---- admin ----
await fresh(h(AdminSchools, {}));
await tick(60);
ok(root.textContent.includes('Ms Khan') && root.textContent.includes('Lahore Grammar School'), 'admin sees pending teachers');
await click($$('button').find((b) => b.textContent.includes('Ms Khan')), 60);
ok(document.body.textContent.includes('ID card') && document.body.textContent.includes('Files are deleted as soon as you approve'), 'admin review shows files and the deletion rule');
await click($$('button').find((b) => b.textContent.trim() === 'Approve'), 80);
ok(schoolsMock.uploads.includes('removed:t1/id-abcdefgh12.pdf') && called('admin_teacher_docs_deleted').length >= 1, 'proof files deleted after the decision');
await click($$('button.chip').find((b) => b.textContent === 'Vouchers'), 60);
ok(root.textContent.includes('WELCOME10') && root.textContent.includes('used 3 of 100'), 'admin voucher list');
await click($$('button.chip').find((b) => b.textContent === 'Drills'), 60);
ok(root.textContent.includes('Name the parts') && root.textContent.includes('Put in order'), 'admin drill list');
await click(btn('+ new drill'), 40);
ok(root.textContent.includes('Upload an SVG picture'), 'drill editor asks for an SVG');
{
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300"/></svg>';
  const input = $('input[type=file][accept^="image/svg"]');
  const file = new dom.window.File([svg], 'd.svg', { type: 'image/svg+xml' });
  if (!file.text) file.text = async () => svg;
  Object.defineProperty(input, 'files', { value: [file] });
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true })); await tick(80);
  ok(root.textContent.includes('never copy exam figures') && $('.drill-pic img'), 'uploaded SVG shows in the pin tool');
  const pic = $('.drill-pic');
  pic.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300 });
  pic.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, clientX: 100, clientY: 150 })); await tick(40);
  ok($$('.drill-pic .drill-pin').length === 1 && $('.drill-pic .drill-pin').style.left === '25%' && $('.drill-pic .drill-pin').style.top === '50%', 'tapping the picture adds a pin at the right place');
}
await click(btn('‹ all drills'), 60);
await click($$('button.chip').find((b) => b.textContent === 'Settings'), 60);
ok(root.textContent.includes('On the base plan') && root.textContent.includes('Renewal reminder'), 'admin school settings');

console.log(errors.length ? `ERRORS: ${errors.map(String).join(' | ')}` : 'SCHOOLS ALL GOOD');
process.exit(errors.length ? 1 : 0);
