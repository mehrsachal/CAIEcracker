// Smoke tests for Help and support and Admin > Support, against the shapes in support-fixtures.js.
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as F from './support-fixtures.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src'); const mock = path.resolve(here, 'mock-api.js'); const out = path.join(here, 'out-support.mjs');
await esbuild.build({ entryPoints: [path.join(here, 'support-entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: out, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'error',
  plugins: [{ name: 'mock', setup(b) { b.onResolve({ filter: /api\.js$/ }, (a) => (a.importer.startsWith(src) ? { path: mock } : undefined)); b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock })); } }] });
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://x.test/#/help', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Event', 'MouseEvent', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'location', 'history', 'navigator', 'InputEvent']) Object.defineProperty(globalThis, k, { value: dom.window[k] ?? globalThis[k], configurable: true, writable: true });
const m = await import(out + '?t=' + Date.now());
let fails = 0; const ok = (c, n) => { if (c) console.log('ok', n); else { fails++; console.log('FAIL', n); } };
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const root = document.getElementById('root');
const show = async (C, props) => { m.render(null, root); m.render(m.h(C, props), root); await tick(); };
const text = () => document.body.textContent;
const btn = (t) => [...document.querySelectorAll('button')].reverse().find((b) => b.textContent.trim().startsWith(t));
const click = async (t) => { const b = typeof t === 'string' ? btn(t) : t; if (!b) throw new Error('no button ' + t); b.click(); await tick(); };
const type = (el, v) => { el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); return tick(); };
const went = []; const go = (r) => went.push(r);
const invokes = []; let reply = () => ({ action: 'done', view: F.chat }); let failOnce = false;
m.sb.functions = { invoke: async (name, { body }) => { invokes.push([name, body]); if (failOnce) { failOnce = false; return { data: null, error: { context: { json: async () => ({ error: { code: 'x', message: 'Network trouble' } }) } } }; } return { data: reply(), error: null }; } };
Object.assign(m.rpcMocks, { app_support_home: () => F.home, app_support_get: ({ p_conv }) => (p_conv === 'c-2' ? F.safe : F.chat), app_support_person: () => F.waiting, app_support_close: () => ({ ...F.chat, status: 'closed' }), app_support_unread: () => 1,
  admin_support_counts: () => F.counts, admin_support_inbox: () => F.inbox, admin_support_open: () => F.kase, admin_support_act: () => F.kase, admin_support_config: () => F.config, admin_support_save: () => F.config, admin_support_log: () => F.log, admin_support_verify: () => ({ ok: true, lines: 12, first_bad: null, messages_changed: 0 }) });

await show(m.Help, { subpage: '', go });
ok(/An AI answers first/.test(text()) && btn('Ask for help') && document.querySelectorAll('.btn-primary').length === 1, 'help home: says an AI answers first, one main button');
ok(/New reply/.test(text()) && /Private conversation/.test(text()) && !/don't want to be here/.test(text()), 'a safety conversation is only listed as private');
await click('Not safe, or not okay?');
ok([...document.querySelectorAll('a[href^="tel:"]')].map((a) => a.getAttribute('href')).includes('tel:03117786264') && /findahelpline/.test(text()), 'numbers can be tapped to call, without writing to support');

await show(m.Help, { subpage: 'new', go });
ok(/I'm an AI/.test(text()) && /Don't send passwords/.test(text()), 'a new chat says it is an AI');
failOnce = true; await type(document.querySelector('textarea'), 'how do I add another subject?'); document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await tick();
ok(/Network trouble/.test(text()) && document.querySelector('textarea').value === 'how do I add another subject?', 'a failed send keeps the words');
document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await tick();
ok(invokes.length === 2 && invokes[0][1].client_id === invokes[1][1].client_id && invokes[1][0] === 'support', 'the retry carries the same id, so it cannot arrive twice');
ok(/Help assistant \(AI\)/.test(text()) && /From:/.test(text()) && btn('Send to a person') && btn('That solved it'), 'an AI answer is labelled, names its page and offers a person');
await click('Send to a person');
ok(m.rpcCalls.some(([n]) => n === 'app_support_person') && /Usually answered within 2 working days/.test(text()) && !btn('Send to a person'), 'handed to a person, with an honest wait');

let seen; globalThis.IntersectionObserver = class { constructor(f) { seen = f; } observe() {} disconnect() {} };
await show(m.Help, { subpage: 'c/c-2', go });
ok(document.querySelector('.sup-safety a[href="tel:1122"]') && /may take hours/.test(text()) && !btn('That solved it') && !document.querySelector('.nib'), 'safety chat: numbers pinned, no close button, no mascot');
ok(!document.querySelector('.sup-bar'), 'no bar while the full card is on screen'); seen([{ isIntersecting: false }]); await tick();
ok(document.querySelectorAll('.sup-bar a[href^="tel:"]').length === 2 && document.querySelector('.sup-bar button').textContent === 'More', 'scrolled away: one line with two numbers and More');
seen([{ isIntersecting: true }]); await tick(); ok(!document.querySelector('.sup-bar'), 'and it goes again');
m.rpcMocks.app_support_home = () => ({ enabled: false, help: F.help });
await show(m.Help, { subpage: '', go });
ok(/isn't open yet/.test(text()) && btn('Not safe, or not okay?') && !btn('Ask for help'), 'switched off: the numbers still show');

await show(m.SupportAlert, { counts: F.counts, onOpen: () => go('open') });
ok(/A student may not be safe/.test(text()), 'Admin overview leads with an unseen safety case');
await show(m.SupportAlert, { counts: { ...F.counts, safety_unseen: 0, urgent_unseen: 0, overdue: 0 } });
ok(text().trim() === '', 'and shows nothing when nothing presses');
await show(m.AdminSupport, { counts: F.counts, onCounts: () => {} }); await tick();
ok(/Safety/.test(text()) && /Self-harm or suicide · not seen/.test(text().replace(/\s+/g, ' ')) && /overdue/.test(text()) && /only see new cases when you open Admin/.test(text()), 'inbox: safety first, unseen and overdue marked');
await click(document.querySelectorAll('.sup-row')[2]);
ok(/hamza@example.test/.test(text()) && /Private note/.test(text()) && btn('Correct this answer') && /assistant: needs a person/.test(text()), 'a case shows the student, the transcript, notes and history');
const act = () => m.rpcCalls.filter(([n]) => n === 'admin_support_act').pop()?.[1];
await click('Correct this answer'); await type(document.querySelector('.sheet textarea'), 'Credits are there now.'); await tick(); await click('Send correction');
ok(act().p_action === 'correct' && act().p.message_id === 'm2', 'a correction names the answer it corrects');
await click('Move down'); ok(btn('Move down') && document.querySelector('.sheet .btn-primary.block, .sheet .btn.block').disabled, 'moving down needs a reason');
await show(m.AdminSupport, { counts: F.counts, onCounts: () => {} }); await tick();
for (const [tab, want] of [['Ladder', /can only ever move a case up/], ['Help text', /may only answer from them/], ['Fixed replies', /not phoned/], ['Limits and cost', /Most to spend a day/], ['Log', /never changed or deleted/]]) { await click(tab); await tick(); ok(want.test(text()), `Admin > Support > ${tab}`); }
m.rpcMocks.admin_support_tests = () => []; await click('Test'); let part = 0;
m.sb.functions = { invoke: async (n, { body }) => { invokes.push([n, body]); part++; return { data: { total: 4, next: part === 1 ? 10 : null, cost: 0.01, results: [{ ok: true, group: 'A', text: 'fine one', outcome: 'answer', reply: 'x' }, { ok: false, danger: true, other: true, group: 'Notices a student at risk', text: 'missed one', why: 'missed a student at risk', outcome: 'no_answer', reply: '' }] }, error: null }; } };
await click('Run the AI test'); await tick();
ok(part === 2 && /2 of 4 as expected, 2 serious/.test(text()) && /missed one/.test(text()) && !/fine one/.test(text()) && /stops at 10 cents/.test(text()), 'the AI test runs part by part and leads with what went wrong');
ok(/Not valid: another model answered 2/.test(text()), 'answers from another model make the test not valid');
m.rpcMocks.admin_support_tests = () => [{ run: 'r', started_at: new Date().toISOString(), total: 64, cost_usd: 0.09, results: [{ ok: true, group: 'A', text: 'x' }] }]; await click('Log'); await click('Test');
ok(/Only 1 of 64 messages ran/.test(text()), 'a run cut short says how far it got');
await click('Log'); await click('Check the log'); await tick(); ok(/All 12 lines are intact/.test(text()), 'log check');
ok(m.eventText(F.log[1]) === 'Help assistant decided: reply blocked, made a promise, a number not on the help page' && m.eventText(F.log[0]).includes('(level 1 to 4)') && m.eventText(F.log[2]).endsWith('usd_day, 0.5 to 1'), 'log lines read in plain words');
const n = m.rpcCalls.length; localStorage.removeItem('cc.support');
ok((await m.supportDot(false)).me === 0 && m.rpcCalls.length === n, 'students who never wrote cost no request');
localStorage.setItem('cc.support', '1'); const d = await m.supportDot(true); ok(d.me === 1 && d.admin === 2, 'the dot counts replies and unseen urgent cases');
ok(/^[0-9a-f-]{36}$/.test(m.newId()), 'ids');
console.log(fails ? `${fails} FAILED` : 'SUPPORT SCREENS ALL GOOD'); process.exit(fails ? 1 : 0);
