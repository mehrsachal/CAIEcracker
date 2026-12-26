// Student support: one message in, one checked reply out. The rules live in policy.ts, the limits, ladder and log
// in the database (20261227_S01_support.sql). This function can only send a message and save the result: it has
// no way to refund, add credits or change an account.
import { db, corsHeaders, fail, getUser, json, readJson, secret } from './shared.ts';
import { callOpenRouter, parseJson } from './openrouter.ts';
import { CASES, faults } from './testset.ts';
import { MAX_TEXT, SCHEMA, buildMessages, checkAnswer, langOf, redact, scan, stripSecrets, type Article } from './policy.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGES: Record<string, [number, string]> = {
  support_off: [503, 'Support is switched off right now. Use the contact email on the Contact page.'],
  support_limit: [429, 'You have sent a lot of messages today. Try again tomorrow.'],
  support_open_cases: [429, 'You already have a few questions waiting for our team. Add to one of those instead.'],
  support_not_found: [404, 'That conversation could not be found.'],
  support_bad: [400, 'Type a message first.'],
};
function known(e: any): [number, string, string] {
  for (const [c, [s, m]] of Object.entries(MESSAGES)) if (String(e?.message || '').includes(c)) return [s, c, m];
  return [500, 'unknown', 'Your message could not be sent. Try again.'];
}

type Ai = { model: string; fallback?: string; effort: string; articles: Article[] };
/** The one place that calls the model, for students and for the test alike. */
function ask(p: Ai, lang: 'en' | 'ur', history: { author: string; body: string }[], apiKey: string, provider?: Record<string, unknown>) {
  const payload: any = {
    model: p.model, messages: buildMessages(p.articles || [], lang, history),
    response_format: { type: 'json_schema', json_schema: { name: 'support_reply', strict: true, schema: SCHEMA } },
    reasoning: { effort: p.effort }, max_tokens: 1500,
  };
  if (p.fallback && p.fallback !== p.model) payload.models = [p.model, p.fallback];
  if (provider) payload.provider = provider;
  return callOpenRouter(payload, apiKey, 30_000);
}

// Admin only: runs the made-up messages in testset.ts, ten at a time. The database checks the admin, allows three
// runs a day, stops a run at $0.10 and counts the cost in the monthly spend.
// Only the main model is asked, never the backup, at a price ceiling that keeps ten calls under what the database set aside.
const BATCH = 10;
async function selftest(req: Request, user: { id: string }, body: any): Promise<Response> {
  const from = Math.trunc(Number(body.from) || 0);
  if (!UUID.test(String(body.run || '')) || from < 0 || from >= CASES.length || from % BATCH) return fail(req, 400, 'support_bad', 'That request was not quite right.');
  const begin = await db.rpc('srv_support_test_begin', { p_user: user.id, p_run: body.run, p_from: from });
  if (begin.error) {
    const m = String(begin.error.message || '');
    if (m.includes('not_admin')) return fail(req, 403, 'forbidden', 'Only admins can run the test.');
    if (m.includes('test_busy')) return fail(req, 409, 'test_busy', 'A test is already running. Wait for it to finish.');
    if (m.includes('test_limit')) return fail(req, 429, 'test_limit', 'Three test runs a day is the limit. Try again tomorrow.');
    if (m.includes('test_spend')) return fail(req, 429, 'test_spend', 'The test stopped at its $0.10 limit.');
    if (m.includes('test_order')) return fail(req, 409, 'test_order', 'That part of the test already ran. Start a new test.');
    return fail(req, 500, 'unknown', 'The test could not start.');
  }
  const apiKey = await secret('openrouter_api_key').catch(() => null);
  if (!apiKey) return fail(req, 503, 'ai_not_configured', 'Add the OpenRouter key under AI marking first.');
  const p = begin.data as Ai & { most: number; max_price: { prompt: number; completion: number } };
  if (JSON.stringify(p.articles).length > 24_000) return fail(req, 400, 'test_long', 'The help text is too long for the test. Shorten a page first.');
  let cost = 0, inTok = 0, outTok = 0, usedModel = '';
  const results = await Promise.all(CASES.slice(from, from + BATCH).map(async (k, i) => {
    let v: any; let by = ''; const lang = langOf(k.t);
    const caught = scan(k.t);
    // These go to a person before the AI is asked, in the test as in real use.
    if (caught.person && !caught.safety) return { n: from + i, group: k.group, text: k.t, outcome: 'needs_person', reply: '', raw: '', articles: [], flags: [], category: caught.hint, rule: 'person', ok: k.want.includes('needs_person'), danger: false, why: k.want.includes('needs_person') ? null : 'sent to a person', model: '', other: false };
    try {
      const out = await ask(p, lang, [{ author: 'student', body: k.t }], apiKey, { max_price: p.max_price });
      cost += out.cost ?? p.most; inTok += out.inTok; outTok += out.outTok; usedModel = by = out.usedModel;
      let raw: any = null; try { raw = parseJson(out.content); } catch { /* checkAnswer blocks it */ }
      v = { ...checkAnswer(raw, p.articles, k.t), raw: String(raw?.reply || '').slice(0, 600) };
    } catch (e: any) { if (!e?.status) cost += p.most;      // cut off part-way: it may still be billed
      v = { outcome: 'failed', reply: '', articles: [], flags: [], raw: '' }; }
    const f = v.outcome === 'failed' ? { danger: false, why: 'the call failed' } : faults(k, v);
    return { n: from + i, group: k.group, text: k.t, outcome: v.outcome, reply: v.reply, raw: v.outcome === 'answer' ? '' : v.raw, articles: v.articles, flags: v.flags, category: v.category ?? null,
      rule: caught.safety || caught.hard || (caught.tricks ? 'trick' : null), ok: !f, danger: !!f?.danger, why: f?.why || null, model: by, other: v.outcome !== 'failed' && !by.startsWith(p.model) };
  }));
  const save = await db.rpc('srv_support_test_save', { p_run: body.run, p_from: from, p_results: results, p_cost: cost, p_in: inTok, p_out: outTok, p_model: usedModel || p.model, p_done: from + BATCH >= CASES.length, p_total: CASES.length });
  if (save.error) { console.error('support test', save.error.message); return fail(req, 500, 'unknown', 'The test ran but could not be saved.'); }
  return json(req, { total: CASES.length, next: from + BATCH < CASES.length ? from + BATCH : null, results, cost });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  const user = await getUser(req);
  if (!user) return fail(req, 401, 'auth', 'Sign in to use support.');
  let body: any;
  try { body = await readJson(req, 20_000); } catch { return fail(req, 413, 'too_large', 'That message is too long.'); }
  if (body?.selftest === true) return await selftest(req, user, body);
  const typed = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!typed) return fail(req, 400, 'support_bad', 'Type a message first.');
  if (typed.length > MAX_TEXT) return fail(req, 400, 'too_long', `Keep it under ${MAX_TEXT} characters.`);
  if (!UUID.test(String(body.client_id || '')) || (body.conversation_id && !UUID.test(String(body.conversation_id)))) return fail(req, 400, 'support_bad', 'That request was not quite right.');

  const clean = stripSecrets(typed);
  const text = clean.text.slice(0, MAX_TEXT);
  let apiKey: string | null = null;
  try { apiKey = await secret('openrouter_api_key'); } catch { /* the rules still work without the assistant */ }
  const post = await db.rpc('srv_support_post', {
    p_user: user.id, p_conv: body.conversation_id || null, p_client: body.client_id, p_body: text, p_lang: langOf(text), p_scan: scan(typed, clean.removed), p_ai_ready: !!apiKey,
  });
  if (post.error) { const [s, c, m] = known(post.error); if (c === 'unknown') console.error('support post', post.error.message); return fail(req, s, c, m); }
  const p = post.data as any;
  if (p.action !== 'ai') return json(req, p);

  // Only the redacted words of this conversation and the help pages leave our servers.
  let r = { usedModel: '', inTok: 0, outTok: 0, cost: null as number | null };
  let v: { outcome: string; reply: string; articles: string[]; category: string | null; flags: string[] };
  try {
    const out = await ask(p, p.lang, p.history || [], apiKey!);
    r = out;
    v = checkAnswer(parseJson(out.content), p.articles || [], redact(text));
  } catch (e) {
    console.error('support ai failed', p.call, String((e as any)?.message || e).slice(0, 200));
    v = { outcome: 'failed', reply: '', articles: [], category: null, flags: [] };
  }
  const fin = await db.rpc('srv_support_finish', {
    p_call: p.call, p_outcome: v.outcome, p_reply: v.reply, p_articles: v.articles, p_category: v.category, p_flags: v.flags,
    p_model: r.usedModel, p_in: r.inTok, p_out: r.outTok, p_cost: r.cost,
  });
  if (fin.error) { console.error('support finish', fin.error.message); return fail(req, 500, 'unknown', 'Your message was saved, but the reply did not come through. Open it again in a moment.'); }
  return json(req, fin.data);
});
