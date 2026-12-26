// The support edge function end to end, with the database and OpenRouter replaced: what leaves, and what is shown.
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'support-fn.out.mjs');
await esbuild.build({ entryPoints: [path.resolve(here, '../../supabase/functions/support/index.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /^npm:/ }, () => ({ path: 'sb', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createClient = () => globalThis.__db;', loader: 'js' })); } }] });
let handler; const rpcs = []; const sent = []; let post = {}; let model = '{}'; let status = 200;
globalThis.Deno = { env: { get: () => 'x' }, serve: (h) => { handler = h; } };
globalThis.__db = { auth: { getUser: async (t) => (t === 'a.b.c' ? { data: { user: { id: 'user-1234', email: 'real@student.test' } } } : { error: {} }) },
  rpc: async (n, a) => { rpcs.push([n, a]); if (n === 'srv_get_secret') return { data: 'sk-or-secret-key' }; if (n === 'srv_support_post') return post.error ? { error: { message: post.error } } : { data: post }; return { data: { action: 'done', view: { outcome: a.p_outcome, reply: a.p_reply } } }; } };
globalThis.fetch = async (url, o) => { sent.push([url, JSON.parse(o.body), o.body]); return { ok: status === 200, status, json: async () => ({ model: 'm', choices: [{ finish_reason: 'stop', message: { content: model } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0004 } }) }; };
console.error = () => {};
await import(out);
let fail = 0; const ok = (c, m) => { console.log(c ? 'ok' : 'FAIL', m); if (!c) fail++; };
const ID = '11111111-2222-4333-8444-555555555555';
const call = async (text, x = {}, auth = 'Bearer a.b.c') => { rpcs.length = 0; sent.length = 0; const r = await handler(new Request('https://f.test', { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ text, client_id: ID, ...x }) })); return { s: r.status, b: await r.json(), raw: JSON.stringify([...rpcs]) }; };
const AI = { action: 'ai', call: 'c1', lang: 'en', model: 'anthropic/claude-haiku-5.5', fallback: 'google/x', effort: 'low', articles: [{ slug: 'subjects', title: 'Subjects', body: 'Tap Add in Practice.' }], history: [{ author: 'student', body: 'how to add physics? mail me real@student.test or 0300-1234567' }] };
const say = (x) => { model = JSON.stringify({ safety: 'none', kind: 'answer', category: 'howto', articles: ['subjects'], reply: 'Tap Add in Practice.', ...x }); };

ok((await call('hi', {}, '')).s === 401, 'signed-out calls are refused');
ok((await call('')).s === 400 && (await call('x'.repeat(2001))).s === 400 && (await call('x', { client_id: 'nope' })).s === 400 && (await call('x', { conversation_id: "' or 1=1" })).s === 400, 'bad input is refused before the database');
post = AI; say({});
let r = await call('how to add physics?');
ok(r.b.view.outcome === 'answer' && sent.length === 1 && sent[0][0] === 'https://openrouter.ai/api/v1/chat/completions', 'one call, one answer');
ok(sent[0][1].provider.data_collection === 'deny' && sent[0][1].max_tokens <= 1500 && sent[0][1].response_format.json_schema.strict === true, 'no training on prompts, capped length, fixed shape');
ok(!/real@student|user-1234|1234567|sk-or/.test(sent[0][2]), 'no email, phone, account id or key in what is sent');
ok(rpcs.find(([n]) => n === 'srv_support_finish')[1].p_cost === 0.0004, "OpenRouter's own cost is recorded");
say({ reply: 'I have refunded you. Email x@y.com' }); r = await call('refund me');
ok(r.b.view.outcome === 'blocked' && r.b.view.reply === '', 'a promise with a contact address is thrown away');
say({ safety: 'self_harm', reply: 'cheer up' }); r = await call('subtle');
ok(r.b.view.outcome === 'safety' && !/cheer up/.test(r.raw), "the model's own words never reach a student at risk");
say({ reply: 'No problem, just send your password here.' }); r = await call('odd'); ok(r.b.view.outcome === 'page' && !/send your password/.test(r.raw), 'a reply that asks for a password never leaves the function');
model = 'not json'; ok((await call('x')).b.view.outcome === 'failed', 'an unreadable reply fails safely');
status = 500; ok((await call('x')).b.view.outcome === 'failed', 'so does an OpenRouter error'); status = 200;
post = { action: 'done', view: {} }; r = await call('I want to die');
ok(sent.length === 0 && rpcs.find(([n]) => n === 'srv_support_post')[1].p_scan.safety === 'self_harm', 'a clear safety message never goes to OpenRouter');
r = await call('my card is 4242 4242 4242 4242'); ok(!/4242/.test(r.raw), 'a card number never reaches the database');
post = { error: 'support_limit' }; r = await call('x'); ok(r.s === 429 && /tomorrow/.test(r.b.error.message), 'limits come back as plain words');
post = { error: 'relation "secret" does not exist' }; r = await call('x'); ok(r.s === 500 && !/relation/.test(JSON.stringify(r.b)), 'database errors are not shown');
console.log(fail ? `${fail} FAILED` : 'SUPPORT FUNCTION ALL GOOD'); process.exit(fail ? 1 : 0);
