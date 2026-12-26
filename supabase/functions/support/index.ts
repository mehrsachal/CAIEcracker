// Student support: one message in, one checked reply out. The rules live in policy.ts, the limits, ladder and log
// in the database (20261227_S01_support.sql). This function can only send a message and save the result: it has
// no way to refund, add credits or change an account.
import { db, corsHeaders, fail, getUser, json, readJson, secret } from './shared.ts';
import { callOpenRouter, parseJson } from './openrouter.ts';
import { MAX_TEXT, SCHEMA, buildMessages, checkAnswer, langOf, redact, scan, stripSecrets } from './policy.ts';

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  const user = await getUser(req);
  if (!user) return fail(req, 401, 'auth', 'Sign in to use support.');
  let body: any;
  try { body = await readJson(req, 20_000); } catch { return fail(req, 413, 'too_large', 'That message is too long.'); }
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
    const payload: any = {
      model: p.model, messages: buildMessages(p.articles || [], p.lang, p.history || []),
      response_format: { type: 'json_schema', json_schema: { name: 'support_reply', strict: true, schema: SCHEMA } },
      reasoning: { effort: p.effort }, max_tokens: 1500,
    };
    if (p.fallback && p.fallback !== p.model) payload.models = [p.model, p.fallback];
    const out = await callOpenRouter(payload, apiKey!, 30_000);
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
