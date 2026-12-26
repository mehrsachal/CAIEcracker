// Saves Supabase's own request counts for the planner, once a night (called by the database; no sign-in).
// Uses the PLAN_USAGE_TOKEN function secret, which only Sachal sets in Supabase (never in chat or the app): a token
// scoped to this project with only Usage analytics, Read only (it opens just the usage counts endpoint).
// Runs at most once every 6 hours however often it is called. Reads only; it changes nothing in Supabase.
import { db, corsHeaders, fail, json, secret } from './shared.ts';

// This database's own project, from its address (staging asks about staging, live about live).
const REF = (Deno.env.get('SUPABASE_URL') || '').replace(/^https:\/\//, '').split('.')[0];

function sameToken(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  // Only the database's own nightly call, carrying its token.
  const tok = await secret('cron_token').catch(() => null);
  if (!tok || !sameToken(req.headers.get('x-cc-cron') || '', tok)) return fail(req, 401, 'auth', 'Not allowed.');
  if (!/^[a-z0-9]{20}$/.test(REF)) return json(req, { ok: false, reason: 'unknown project' });
  const token = Deno.env.get('PLAN_USAGE_TOKEN') || '';
  if (!token) return json(req, { ok: false, reason: 'no token' });
  // Only a scoped token (one project, Usage analytics read only) is used; a full-access token is refused.
  if (!token.startsWith('sbp_fc')) return json(req, { ok: false, reason: 'full-access token refused, use a scoped one' });
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);   // Pakistan day
  const { data: row } = await db.from('pp_plan_daily').select('usage_at, usage_source').eq('day', today).maybeSingle();
  if (row?.usage_at && Date.now() - new Date(row.usage_at).getTime() < 6 * 3600e3) return json(req, { ok: true, skipped: true });

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/analytics/endpoints/usage.api-counts?interval=1day`, {
      headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal,
    });
    if (!r.ok) return json(req, { ok: false, reason: `supabase answered ${r.status}` });
    const body: any = await r.json().catch(() => ({}));
    const rows: any[] = Array.isArray(body?.result) ? body.result : [];
    let saved = 0;
    for (const x of rows.slice(-3)) {
      const day = String(x.timestamp || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const total = ['total_auth_requests', 'total_rest_requests', 'total_storage_requests', 'total_realtime_requests']
        .reduce((a, k) => a + (Number(x[k]) || 0), 0);
      const { error } = await db.rpc('srv_plan_usage', { p_day: day, p: { api_requests: total } });
      if (!error) saved++;
    }
    return json(req, { ok: true, saved });
  } catch (e) {
    return json(req, { ok: false, reason: (e as any)?.name === 'AbortError' ? 'timed out' : 'could not reach Supabase' });
  } finally { clearTimeout(timer); }
});
