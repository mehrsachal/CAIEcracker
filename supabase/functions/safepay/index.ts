// Safepay checkout for students in Pakistan (rupee credit packs).
// Credits are added only after this function asks Safepay itself whether the payment went through,
// so a forged return link or form post cannot add credits.
import { db, corsHeaders, fail, getUser, json, readJson, secret, setting } from './shared.ts';

const HOSTS = {
  sandbox: { api: 'https://sandbox.api.getsafepay.com', checkout: 'https://sandbox.api.getsafepay.com/components' },
  production: { api: 'https://api.getsafepay.com', checkout: 'https://www.getsafepay.com/components' },
};
const FN_URL = `${Deno.env.get('SUPABASE_URL')}/functions/v1/safepay`;

async function env() {
  const e = String((await setting('safepay_env')) || 'sandbox');
  return e === 'production' ? 'production' : 'sandbox';
}
async function appUrl() {
  const u = String((await setting('app_url')) || 'https://mehrsachal.github.io/CAIEcracker/');
  return u.endsWith('/') ? u : u + '/';
}

/** Asks Safepay whether this tracker was paid, and how much it reports. */
async function confirmWithSafepay(tracker: string): Promise<{ paid: boolean; amount: number | null }> {
  const no = { paid: false, amount: null };
  const key = await secret('safepay_secret_key');
  if (!key) return no;
  const e = await env();
  const r = await fetch(`${HOSTS[e].api}/reporter/api/v1/payments/${encodeURIComponent(tracker)}`, {
    headers: { 'X-SFPY-MERCHANT-SECRET': key, Accept: 'application/json' },
  });
  if (!r.ok) return no;
  const d: any = await r.json().catch(() => ({}));
  const t = d?.data?.tracker || d?.data || {};
  const state = t?.state || d?.data?.state || '';
  const raw = t?.amount ?? t?.purchase_totals?.quote_amount?.amount ?? d?.data?.amount ?? null;
  const amount = raw === null || raw === '' || !Number.isFinite(Number(raw)) ? null : Math.round(Number(raw));
  // Sandbox only: log where the amount sits (field names and amounts, no customer details) to confirm before production.
  if (e === 'sandbox') console.log('safepay reporter shape', JSON.stringify({ keys: Object.keys(t || {}), state, raw, amount: t?.amount, quote: t?.purchase_totals?.quote_amount ?? null, top: d?.data?.amount ?? null }));
  return { paid: state === 'TRACKER_ENDED', amount };
}

async function settle(tracker: string) {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(tracker)) return { ok: false, reason: 'bad_tracker' };
  const chk = await confirmWithSafepay(tracker);
  if (!chk.paid) return { ok: false, reason: 'not_paid' };
  // The amount Safepay reports is checked against the order in the database.
  const { data, error } = await db.rpc('srv_safepay_paid', { p_tracker: tracker, p_amount: chk.amount });
  if (error) return { ok: false, reason: 'record_failed' };
  return data as any;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  const url = new URL(req.url);

  // Safepay sends the student back here (as a form post or a link with ?tracker=).
  if (url.searchParams.get('cb') === '1') {
    let tracker = url.searchParams.get('tracker') || url.searchParams.get('beacon') || '';
    if (!tracker && req.method === 'POST') {
      try {
        const f = await req.formData();
        tracker = String(f.get('tracker') || f.get('beacon') || '');
      } catch (_) { /* not a form */ }
    }
    const res = tracker ? await settle(tracker) : { ok: false };
    const back = `${await appUrl()}#/store?${res.ok ? 'paid=1' : 'paid=0'}`;
    return new Response(null, { status: 303, headers: { Location: back } });
  }

  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  const user = await getUser(req);
  if (!user) return fail(req, 401, 'auth', 'Sign in to buy credits.');
  let body: any;
  try { body = await readJson(req, 10_000); } catch { return fail(req, 400, 'bad_request', 'Bad request.'); }

  const apiKey = await secret('safepay_api_key');
  if (!apiKey || !(await secret('safepay_secret_key'))) return fail(req, 503, 'safepay_not_configured', 'Paying in rupees is not switched on yet.');

  if (body.action === 'checkout') {
    const planId = String(body.plan_id || '');
    if (!/^[a-z0-9_-]{2,40}$/.test(planId)) return fail(req, 400, 'bad_plan', 'Pick a plan.');
    const { data: plan } = await db.from('pp_plans').select('*').eq('id', planId).eq('active', true).eq('provider', 'safepay').maybeSingle();
    if (!plan) return fail(req, 404, 'bad_plan', 'That plan is not available.');
    const e = await env();
    // Sandbox payments use public test cards, so only admins may start one.
    if (e !== 'production') {
      const { data: adm } = await db.from('pp_admins').select('user_id').eq('user_id', user.id).maybeSingle();
      if (!adm) return fail(req, 403, 'sandbox_admin_only', 'Paying in rupees is being tested and opens soon.');
    }
    // A percent voucher the student redeemed comes off here; the database works out the price, not the browser.
    const qt = await db.rpc('srv_safepay_quote', { p_user: user.id, p_plan: plan.id });
    const amountPaisa = Number((qt.data as any)?.amount_paisa);
    if (qt.error || !Number.isInteger(amountPaisa) || amountPaisa <= 0) return fail(req, 500, 'order_failed', 'Could not start the payment.');
    const init = await fetch(`${HOSTS[e].api}/order/v1/init`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: apiKey, amount: amountPaisa / 100, currency: String(plan.currency || 'pkr').toUpperCase(), environment: e }),
    });
    const d: any = await init.json().catch(() => ({}));
    const tracker = String(d?.data?.token || '');
    if (!init.ok || !/^[A-Za-z0-9_-]{6,80}$/.test(tracker)) {
      console.error('safepay init failed', init.status, JSON.stringify(d).slice(0, 300));
      return fail(req, 502, 'safepay_failed', 'Safepay could not start the payment. Try again in a moment.');
    }
    const ord = await db.rpc('srv_safepay_order', { p_tracker: tracker, p_user: user.id, p_plan: plan.id, p_amount: amountPaisa });
    if (ord.error) return fail(req, 500, 'order_failed', 'Could not start the payment.');
    const back = `${FN_URL}?cb=1&tracker=${encodeURIComponent(tracker)}`;
    const q = new URLSearchParams({
      env: e, beacon: tracker, source: 'caiecracker', order_id: tracker,
      redirect_url: back, cancel_url: `${await appUrl()}#/store?paid=0`,
    });
    return json(req, { url: `${HOSTS[e].checkout}?${q.toString()}`, tracker });
  }

  if (body.action === 'confirm') {
    const tracker = String(body.tracker || '');
    const { data: o } = await db.from('pp_safepay_orders').select('user_id').eq('tracker', tracker).maybeSingle();
    if (!o || o.user_id !== user.id) return fail(req, 404, 'unknown_order', 'That payment was not found.');
    return json(req, await settle(tracker));
  }

  return fail(req, 400, 'bad_action', 'Unknown action.');
});
