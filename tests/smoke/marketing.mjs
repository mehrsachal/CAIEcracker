// Smoke tests for marketing: banner rules, the Android button switch, the calendar maths and the Admin tab.
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, 'mock-api.js');
const out = path.join(here, 'out-marketing.mjs');
await esbuild.build({
  entryPoints: [path.join(here, 'marketing-entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: out,
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'error',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /api\.js$/ }, (a) => (a.importer.startsWith(src) ? { path: mock } : undefined));
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
const vc = new VirtualConsole();
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://x.test/?src=school-abc#/home', pretendToBeVisual: true, virtualConsole: vc });
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'location', 'navigator', 'InputEvent']) {
  Object.defineProperty(globalThis, k, { value: dom.window[k] ?? globalThis[k], configurable: true, writable: true });
}
globalThis.fetch = async () => ({ ok: true });
globalThis.confirm = () => true;
const m = await import(out + '?t=' + Date.now());
let fails = 0;
const ok = (c, name) => { if (c) console.log('ok', name); else { fails++; console.log('FAIL', name); } };
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400000;

ok(m.deviceKind('Mozilla/5.0 (Linux; Android 14)') === 'android' && m.deviceKind('Mozilla/5.0 (iPhone)') === 'ios' && m.deviceKind('Mozilla/5.0 (Windows NT 10.0)') === 'desktop', 'device kind from the browser');
ok(m.pageFor('#/home', true) === 'home' && m.pageFor('#/store', true) === 'store' && m.pageFor('#/admin', true) === null && m.pageFor('#/home', false) === 'landing', 'page names');
const now = Date.now();
ok(m.canShow({ id: 1, frequency: 'daily' }, { 1: [now - 2 * DAY] }, now) && !m.canShow({ id: 1, frequency: 'daily' }, { 1: [now] }, now), 'daily banners show once a day');
ok(!m.canShow({ id: 2, frequency: 'weekly' }, { 2: [now - 3 * DAY] }, now) && m.canShow({ id: 2, frequency: 'weekly' }, { 2: [now - 8 * DAY] }, now), 'weekly banners wait a week');
ok(!m.canShow({ id: 3, frequency: 'once' }, { 3: [now - 99 * DAY] }, now), 'once means once');
const banners = [{ id: 1, placement: 'popup', frequency: 'daily', cta_kind: 'app' }, { id: 2, placement: 'popup', frequency: 'daily', cta_kind: 'store', campaign_id: 7 }, { id: 3, placement: 'home_card', frequency: 'daily', cta_kind: 'none' }, { id: 4, placement: 'top_bar', frequency: 'daily', cta_kind: 'none', campaign_id: 8 }];
let p = m.pickToday(banners, {}, { appReady: false, page: 'home' });
ok(p.pick?.id === 2 && p.fresh, 'app banners wait until the app can be downloaded');
ok(m.pickToday(banners, {}, { appReady: true, page: 'home', shownToday: 1 }).pick === null, 'one marketing item a day across popup, bar and card');
p = m.pickToday(banners, {}, { appReady: true, page: 'practice', shownToday: 1, stickyId: 4 });
ok(p.pick?.id === 4 && !p.fresh, "today's top bar stays up on other pages without counting again");
ok(m.pickToday(banners, {}, { appReady: true, page: 'landing' }).pick?.id === 3 ? false : m.pickToday(banners, {}, { appReady: true, page: 'landing' }).pick?.id === 4, 'no popups on the sign-in page, no home card off Home');
ok(m.pickToday(banners, {}, { appReady: true, page: 'home', firstDay: true }).pick?.id === 3, "no popups on a student's first day");
ok(m.pickToday(banners, {}, { appReady: true, page: 'practice', closed: { c7: 1 } }).pick?.id === 1, 'a closed item stays closed for its campaign');
ok(m.androidTarget({ android_app_source: 'apk' }).kind === 'apk' && m.androidTarget({ android_app_source: 'apk' }).href.endsWith('app/caie-cracker.apk'), 'APK mode serves our file');
ok(m.androidTarget({ android_app_source: 'play', android_play_url: 'https://play.google.com/store/apps/details?id=a.b' }).kind === 'play', 'Play mode links the store');
ok(m.androidTarget({ android_app_source: 'play', android_play_url: null }).kind === 'apk', 'Play mode without a link falls back to the APK');
const bars = m.ganttBars([{ id: 'a', start: '2027-02-01', end: '2027-03-31' }, { id: 'b', start: '2026-01-01', end: '2026-02-01' }], '2027-01-01', '2027-06-30');
ok(bars.length === 1 && bars[0].left > 15 && bars[0].left < 20 && bars[0].width > 30 && bars[0].width < 35, 'calendar bars sit in the right place');

m.captureSourceFromUrl();
ok(JSON.parse(localStorage.getItem('cc.mk.attr')).source === 'school-abc', 'a ?src= code is remembered for sign-up');
m.rememberTouch({ banner_id: 9 });
ok(JSON.parse(localStorage.getItem('cc.mk.attr')).source === 'school-abc', 'first touch wins');

// Admin tab
const state = {
  settings: { android_app_source: 'apk', android_play_url: null, exam_timer_enabled: true, banners_enabled: true, banner_daily_cap: 1, reward_monthly_cap: 30, invite_pay_reward: 20, invite_pay_monthly_friends: 5, invite_pay_after_days: 14, bonus_monthly_cap: 60, founder_offer: { on: true, signup_from: '2027-02-01', signup_to: '2027-03-31', buy_by: '2027-04-30', multiplier: 2 } },
  campaigns: [{ id: 1, name: 'Exam push', kind: 'exam_push', starts_on: new Date().toISOString().slice(0, 10), ends_on: new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10), active: true }],
  banners: [{ id: 5, campaign_id: 1, name: 'Exam push card', placement: 'home_card', audience: 'signed_in', starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 20 * DAY).toISOString(), frequency: 'daily', active: true }],
  scheduled: [{ id: 1, key: 'reward_monthly_cap', value: 15, apply_on: new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10) }],
  vouchers: [{ id: 3, code: 'SCHOOLABC1', kind: 'credits', amount: 15, active: true }],
};
let saved = null;
Object.assign(m.rpcMocks, {
  admin_marketing: () => state,
  admin_mk_set_setting: ({ p_key, p_value }) => { saved = [p_key, p_value]; return { ...state, settings: { ...state.settings, [p_key]: p_value } }; },
  admin_mk_analytics: () => ({ by_banner: [{ banner_id: 5, name: 'Exam push card', impressions: 40, clicks: 10, dismissals: 3, apk_downloads: 0, signups: 2, buyers: 1 }], by_page: [{ page: 'home', kind: 'impression', n: 40 }], by_device: [], by_day: [{ day: '2026-12-26', kind: 'impression', n: 40 }, { day: '2026-12-26', kind: 'click', n: 10 }], by_source: [], vouchers: [] }),
});
const root = document.getElementById('root');
m.render(m.h(m.AdminMarketing, {}), root);
await tick(150);
const text = root.textContent;
ok(text.includes('Serve the APK') && text.includes('Link to Google Play'), 'Admin: Android app switch shows');
ok(root.querySelectorAll('.gantt-bar').length === 2 && root.querySelector('.gantt-today'), 'Admin: calendar draws the campaign, its banner and today');
ok(root.querySelector('.gantt-mark'), 'Admin: scheduled change shows on the calendar');
ok(text.includes('25%') && text.includes('Sign-ups from banners') && text.includes('approximate'), 'Admin: analytics show tap rate and sign-ups, labelled approximate');
ok(text.indexOf('Calendar') < text.indexOf('Campaigns') && text.indexOf('Analytics') < text.indexOf('Serve the APK'), 'Admin: calendar first, switches last');
ok(root.querySelector('.gantt[role="group"]') && [...root.querySelectorAll('.gantt-bar')].every((b) => /, \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}/.test(b.getAttribute('aria-label') || '')), 'Admin: calendar bars are labelled buttons');
const day = (n) => new Date(Date.now() + n * DAY).toISOString();
ok(m.popupClashes({ id: 9, placement: 'popup', active: true, pages: [], devices: [], starts_at: day(0), ends_at: day(5) }, [{ id: 1, name: 'A', placement: 'popup', active: true, pages: ['home'], devices: ['android'], starts_at: day(3), ends_at: day(9) }, { id: 2, name: 'B', placement: 'popup', active: true, pages: ['home'], devices: ['android'], starts_at: day(6), ends_at: day(9) }]).map((b) => b.name).join() === 'A', 'Admin: warns when two popups overlap');
[...root.querySelectorAll('button')].find((b) => b.textContent === 'Link to Google Play').click();
await tick();
ok(saved && saved[0] === 'android_app_source' && saved[1] === 'play', 'Admin: switching to Play saves the setting');
m.render(null, root);
// ---------- upgrade prompts (ledger 58) ----------
m.rpcMocks.app_upgrade_pitch = ({ p_feature }) => ({ banner_id: 9, feature: p_feature, title: 'Answer with a photo of your working', body: 'Picture answers come with paid plans.', cta_label: 'See plans',
  plans: [{ id: 'monthly', name: 'Monthly plan', kind: 'subscription', credits: 60, price_cents: 800, currency: 'usd', photo_answers: 30 }] });
m.setPitchBlocked(true);
ok(m.showUpgrade('photo_answers') === false, 'Upgrade: no prompt during a timed paper or on a help screen');
m.setPitchBlocked(false);
m.render(m.h(m.UpgradeHost, {}), root); await tick(20);
ok(m.showUpgrade('photo_answers') === true, 'Upgrade: tapping a locked feature opens its prompt');
await tick(120);
ok(document.body.textContent.includes('Answer with a photo of your working') && document.body.textContent.includes('Monthly plan') && document.body.textContent.includes('30 picture answers a month'), 'Upgrade: the prompt pitches that feature and the plan that includes it, price from the plans table');
const seePlans = [...document.querySelectorAll('.sheet button')].find((b) => b.textContent === 'See plans');
seePlans && seePlans.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(40);
ok(location.hash === '#/store', 'Upgrade: See plans opens the store');
try { localStorage.removeItem('ccn.anon'); } catch (_) { /* no storage */ }
ok(m.showUpgrade('good_result', { moment: true }) === false, 'Upgrade: no good-moment prompt in the first week');
localStorage.setItem('ccn.anon', JSON.stringify({ since: -4000 })); // an account older than a week
ok(m.showUpgrade('good_result', { moment: true }) === true && m.showUpgrade('last_credit', { moment: true }) === false, 'Upgrade: at most one good-moment prompt a day');
m.render(null, root); await tick();
// Result-screen moment (design must-fix): a small card in the page, not a sheet over the score, and one tap closes it.
localStorage.setItem('ccn.anon', JSON.stringify({ since: -4000 })); // an account older than a week
ok(m.takeMoment() === true && m.takeMoment() === false, 'Upgrade: the result-screen card comes at most once a day');
m.render(m.h(m.UpgradeCard, { feature: 'good_result' }), root); await tick(120);
ok(root.querySelector('.up-card') && !document.querySelector('.sheet') && root.textContent.includes('See plans'), 'Upgrade: the result-screen card sits in the page, not over it');
root.querySelector('.up-card-close').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(20);
ok(!root.querySelector('.up-card'), 'Upgrade: one tap closes the card');
m.rpcMocks.app_upgrade_pitch = () => ({ minor: true });
m.render(null, root); await tick();
m.render(m.h(m.UpgradeCard, { feature: 'good_result' }), root); await tick(120);
ok(!root.querySelector('.up-card'), 'Upgrade: no result-screen card for under-16s');
m.render(null, root); await tick();
if (fails) { console.log(`MARKETING TESTS: ${fails} FAILED`); process.exit(1); }
console.log('MARKETING TESTS ALL GOOD');
