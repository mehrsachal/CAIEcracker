// Stripe checkout for credit packs and the monthly plan, and the billing portal.
import Stripe from 'npm:stripe@17';
import { db, corsHeaders, fail, getUser, json, readJson, secret, setting } from './shared.ts';

async function stripeClient(): Promise<Stripe | null> {
  const key = await secret('stripe_secret_key');
  if (!key) return null;
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 1 });
}

async function appUrl(): Promise<string> {
  const v = await setting<string>('app_url');
  const url = typeof v === 'string' && /^https:\/\//.test(v) ? v : 'https://mehrsachal.github.io/CAIEcracker/';
  return url.endsWith('/') ? url : url + '/';
}

async function customerFor(stripe: Stripe, userId: string, email: string | undefined): Promise<string> {
  const { data: existing } = await db.rpc('srv_billing_customer', { p_user: userId, p_customer: null });
  if (existing) return existing as string;
  const c = await stripe.customers.create({ email, metadata: { user_id: userId } }, { idempotencyKey: `cust-${userId}` });
  await db.rpc('srv_billing_customer', { p_user: userId, p_customer: c.id });
  return c.id;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  const user = await getUser(req);
  if (!user) return fail(req, 401, 'auth', 'Sign in first.');

  let body: any;
  try { body = await readJson(req, 10_000); } catch { return fail(req, 400, 'bad_request', 'Bad request'); }

  const stripe = await stripeClient();
  if (!stripe) return fail(req, 503, 'payments_not_configured', 'Payments are not set up yet.');
  const base = await appUrl();

  try {
    if (body.action === 'checkout') {
      const planId = String(body.plan_id || '');
      if (!/^[a-z0-9_-]{2,40}$/.test(planId)) return fail(req, 400, 'bad_plan', 'Pick a plan.');
      const { data: plan } = await db.from('pp_plans').select('*').eq('id', planId).eq('active', true).maybeSingle();
      if (!plan) return fail(req, 404, 'bad_plan', 'That plan is not available.');

      if (plan.kind === 'subscription') {
        const { data: sub } = await db.from('pp_subscriptions').select('status').eq('user_id', user.id).maybeSingle();
        if (sub && ['active', 'trialing', 'past_due'].includes(sub.status)) {
          return fail(req, 409, 'already_subscribed', 'You already have a plan. Use "Manage plan" to change or cancel it.');
        }
      }
      const customer = await customerFor(stripe, user.id, user.email);
      const meta = { user_id: user.id, plan_id: plan.id, kind: plan.kind, credits: String(plan.credits) };
      const lineItem = plan.stripe_price_id
        ? { price: plan.stripe_price_id, quantity: 1 }
        : {
            quantity: 1,
            price_data: {
              currency: plan.currency,
              unit_amount: plan.price_cents,
              product_data: { name: `CAIE Cracker: ${plan.name}`, description: plan.description || `${plan.credits} credits` },
              ...(plan.kind === 'subscription' ? { recurring: { interval: 'month' as const } } : {}),
            },
          };
      const session = await stripe.checkout.sessions.create({
        mode: plan.kind === 'subscription' ? 'subscription' : 'payment',
        customer,
        client_reference_id: user.id,
        line_items: [lineItem as any],
        metadata: meta,
        ...(plan.kind === 'subscription'
          ? { subscription_data: { metadata: meta } }
          : { payment_intent_data: { metadata: meta } }),
        success_url: `${base}#/store?paid=1`,
        cancel_url: `${base}#/store`,
        allow_promotion_codes: true,
      });
      return json(req, { url: session.url });
    }

    if (body.action === 'portal') {
      const { data: existing } = await db.rpc('srv_billing_customer', { p_user: user.id, p_customer: null });
      if (!existing) return fail(req, 404, 'no_customer', 'You have no purchases yet.');
      const portal = await stripe.billingPortal.sessions.create({ customer: existing as string, return_url: `${base}#/store` });
      return json(req, { url: portal.url });
    }

    return fail(req, 400, 'bad_action', 'Unknown action');
  } catch (e) {
    console.error('billing failed', (e as any)?.type, (e as any)?.message);
    const msg = (e as any)?.type === 'StripeAuthenticationError'
      ? 'Payments are not set up correctly yet.'
      : 'Could not open checkout. Please try again.';
    return fail(req, 502, 'stripe_error', msg);
  }
});
