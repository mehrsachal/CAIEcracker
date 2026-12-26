// Looks at each part of CAIE Cracker and saves one row per part (Admin › System).
// Called every 10 minutes by the database (no sign-in; the save is ignored if a round ran in the last 8 minutes),
// and by an admin opening the page (signed in, live, always saved and returned).
// Only free endpoints: no AI tokens are spent. Addresses come from the status_targets setting.
import { db, corsHeaders, fail, getUser, json, secret } from './shared.ts';

/** Same length and every character compared, so the time taken says nothing about the token. */
function sameToken(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

type Result = { service: string; level: 'ok' | 'slow' | 'down' | 'not_set'; ms?: number; code?: number; detail?: string };
const SLOW_MS = 2500;
const SB = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY') || '';

async function probe(service: string, url: string, opts: { headers?: Record<string, string>; upBelow?: number; okCodes?: number[] } = {}): Promise<Result> {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { method: 'GET', headers: opts.headers || {}, signal: ctl.signal, redirect: 'follow' });
    await r.body?.cancel();
    const ms = Date.now() - t0;
    const up = opts.okCodes ? opts.okCodes.includes(r.status) : r.status < (opts.upBelow ?? 400);
    if (!up) return { service, level: 'down', ms, code: r.status, detail: `answered ${r.status}` };
    return { service, level: ms > SLOW_MS ? 'slow' : 'ok', ms, code: r.status };
  } catch (e) {
    return { service, level: 'down', ms: Date.now() - t0, detail: (e as any)?.name === 'AbortError' ? 'no answer in 8 s' : 'could not connect' };
  } finally { clearTimeout(timer); }
}

async function round(): Promise<Result[]> {
  const t0 = Date.now();
  const tg = await db.rpc('srv_status_targets');
  const dbRes: Result = tg.error ? { service: 'database', level: 'down', detail: 'database did not answer' } : { service: 'database', level: Date.now() - t0 > SLOW_MS ? 'slow' : 'ok', ms: Date.now() - t0 };
  const t = (tg.data || {}) as Record<string, string>;
  const main = String(t.main_url || '');
  const app = String(t.app_url || '');
  const orKey = await secret('openrouter_api_key').catch(() => null);
  const spKey = await secret('safepay_secret_key').catch(() => null);
  const jobs: Promise<Result>[] = [
    main ? probe('main_site', main) : Promise.resolve({ service: 'main_site', level: 'not_set' } as Result),
    app ? probe('app_site', app) : Promise.resolve({ service: 'app_site', level: 'not_set' } as Result),
    probe('sign_in', `${SB}/auth/v1/health`, { headers: { apikey: ANON || SERVICE } }),
    probe('storage', `${SB}/storage/v1/bucket`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } }),
    probe('realtime', `${SB}/realtime/v1/api/health`, { headers: { apikey: ANON || SERVICE }, upBelow: 500 }),
    orKey ? probe('ai', 'https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${orKey}` } }) : Promise.resolve({ service: 'ai', level: 'not_set' } as Result),
    probe('stripe', 'https://api.stripe.com/v1/charges', { okCodes: [401] }),
    spKey ? probe('safepay', t.safepay === 'production' ? 'https://api.getsafepay.com/' : 'https://sandbox.api.getsafepay.com/', { upBelow: 500 }) : Promise.resolve({ service: 'safepay', level: 'not_set' } as Result),
    main ? probe('android', new URL('app/apk-info.json', main).toString()) : Promise.resolve({ service: 'android', level: 'not_set' } as Result),
  ];
  const rest = await Promise.all(jobs);
  // Sign-up: what is switched on (not a probe). Off or not set up shows honestly as "Not set up".
  const st = await db.rpc('srv_signup_state');
  const su = (st.data || {}) as Record<string, boolean>;
  const signup: Result[] = [
    { service: 'bot_check', level: su.bot_check ? 'ok' : 'not_set' },
    { service: 'signup_guard', level: su.guard_seen ? 'ok' : 'not_set' },
    { service: 'phone', level: su.phone_on ? (su.gateway ? 'ok' : 'down') : 'not_set', detail: su.phone_on && !su.gateway ? 'switched on with no gateway' : undefined },
  ];
  return [dbRes, ...rest, { service: 'email', level: 'not_set' }, ...signup];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  const hasAuth = (req.headers.get('authorization') || '').split('.').length === 3;
  let live = false;
  if (hasAuth) {
    const user = await getUser(req);
    if (!user) return fail(req, 401, 'auth', 'Sign in again.');
    const { data: adm } = await db.from('pp_admins').select('user_id').eq('user_id', user.id).maybeSingle();
    if (!adm) return fail(req, 403, 'forbidden', 'Admins only.');
    live = true;
  } else {
    // A scheduled round: only the database's own call, carrying its token, and not within 8 minutes of the last.
    const tok = await secret('cron_token').catch(() => null);
    if (!tok || !sameToken(req.headers.get('x-cc-cron') || '', tok)) return fail(req, 401, 'auth', 'Not allowed.');
    const due = await db.rpc('srv_status_due');
    if (due.data !== true) return json(req, { ok: true, skipped: true });
  }
  const results = await round();
  await db.rpc('srv_status_save', { p: results.map(({ service, level, ms, code, detail }) => ({ service, level, ms, code, detail })), p_live: live });
  if (!live) return json(req, { ok: true });
  return json(req, { ok: true, results: results.map(({ service, level, ms }) => ({ service, level, ms })) });
});
