// Stripe checkout for credit packs and the monthly plan (with a held voucher discount), the billing portal,
// and one-tap cancel (the portal opened on its cancel page).
import Stripe from 'npm:stripe@17';
import { appUrl, db, corsHeaders, fail, getUser, json, readJson, secret, setting } from './shared.ts';

async function stripeClient(): Promise<Stripe | null> {
  const key = await secret('stripe_secret_key');
  if (!key) return null;
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 1 });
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
      // Card payments need the package's own card price (one set of packages for everyone, 26 Dec).
      if (!plan.stripe_price_id && !(Number(plan.price_cents) >= 50)) return fail(req, 404, 'bad_plan', 'That package can\'t be paid by card. Try Safepay.');

      if (plan.kind === 'subscription') {
        const { data: sub } = await db.from('pp_subscriptions').select('status').eq('user_id', user.id).maybeSingle();
        if (sub && ['active', 'trialing', 'past_due'].includes(sub.status)) {
          return fail(req, 409, 'already_subscribed', 'You already have a plan. Use "Manage plan" to change or cancel it.');
        }
      }
      const customer = await customerFor(stripe, user.id, user.email);
      const meta: Record<string, string> = { user_id: user.id, plan_id: plan.id, kind: plan.kind, credits: String(plan.credits) };
      // A percent-off voucher the student redeemed in the Store (held on their account) applies to this checkout once.
      let discounts: { coupon: string }[] | undefined;
      const { data: disc } = await db.rpc('srv_discount_for_checkout', { p_user: user.id, p_plan: plan.id });
      const pct = Number((disc as any)?.percent);
      // The voucher is taken by this checkout for 2 hours (the checkout expires in 1), so it can't discount a second payment.
      const voucherRef = `stripe:${crypto.randomUUID()}`;
      const took = disc ? await db.rpc('srv_discount_take', { p_id: (disc as any).id, p_user: user.id, p_ref: voucherRef }) : null;
      if (disc && took?.data === true && Number.isInteger(pct) && pct >= 1 && pct <= 90) {
        const coupon = await stripe.coupons.create(
          { percent_off: pct, duration: 'once', max_redemptions: 1, name: `Voucher ${pct}% off`, metadata: { voucher_redemption: String((disc as any).id), user_id: user.id } },
          { idempotencyKey: `voucher-${voucherRef}-${plan.id}` },
        );
        discounts = [{ coupon: coupon.id }];
        meta.voucher_redemption = String((disc as any).id);
        meta.voucher_ref = voucherRef;
      }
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
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        success_url: `${base}#/store?paid=1`,
        cancel_url: `${base}#/store`,
        // Stripe takes either a set discount or a box for promotion codes, not both.
        ...(discounts ? { discounts } : { allow_promotion_codes: true }),
      });
      return json(req, { url: session.url });
    }

    if (body.action === 'portal') {
      const { data: existing } = await db.rpc('srv_billing_customer', { p_user: user.id, p_customer: null });
      if (!existing) return fail(req, 404, 'no_customer', 'You have no purchases yet.');
      const portal = await stripe.billingPortal.sessions.create({ customer: existing as string, return_url: `${base}#/store` });
      return json(req, { url: portal.url });
    }

    // One-tap cancel: opens Stripe's portal straight on the cancel page for the student's plan.
    // Stripe asks them to confirm there; the plan stays until the end of the paid month.
    if (body.action === 'cancel') {
      const { data: existing } = await db.rpc('srv_billing_customer', { p_user: user.id, p_customer: null });
      const { data: sub } = await db.from('pp_subscriptions').select('stripe_subscription_id,status,cancel_at_period_end').eq('user_id', user.id).maybeSingle();
      if (!existing || !sub?.stripe_subscription_id || !['active', 'trialing', 'past_due'].includes(sub.status)) {
        return fail(req, 404, 'no_plan', 'You have no monthly plan to cancel.');
      }
      if (sub.cancel_at_period_end) return fail(req, 409, 'already_cancelled', 'Your plan is already set to end. Nothing more to do.');
      const portal = await stripe.billingPortal.sessions.create({
        customer: existing as string,
        return_url: `${base}#/store`,
        flow_data: {
          type: 'subscription_cancel',
          subscription_cancel: { subscription: sub.stripe_subscription_id },
          after_completion: { type: 'redirect', redirect: { return_url: `${base}#/store?cancelled=1` } },
        },
      });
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
