// Stripe webhook: adds credits for paid packs and each paid monthly invoice, and tracks plan status.
// Verifies Stripe's signature with the signing secret saved in the admin dashboard.
import Stripe from 'npm:stripe@17';
import { db, secret } from './shared.ts';

const crypto = Stripe.createSubtleCryptoProvider();

function ok(body: unknown = { received: true }, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function subIdOf(invoice: any): string | null {
  return invoice.subscription
    || invoice.parent?.subscription_details?.subscription
    || invoice.lines?.data?.[0]?.subscription
    || null;
}

function periodEnd(sub: any): string | null {
  const t = sub.current_period_end || sub.items?.data?.[0]?.current_period_end;
  return t ? new Date(t * 1000).toISOString() : null;
}

async function userFor(meta: any, customer: string | null): Promise<string | null> {
  if (meta?.user_id && /^[0-9a-f-]{36}$/.test(meta.user_id)) return meta.user_id;
  if (customer) {
    const { data } = await db.rpc('srv_user_for_customer', { p_customer: customer });
    if (data) return data as string;
  }
  return null;
}

async function syncSubscription(sub: any) {
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  const user = await userFor(sub.metadata, customer);
  if (!user) return;
  const { error } = await db.rpc('srv_upsert_subscription', {
    p_user: user, p_sub: sub.id, p_plan: sub.metadata?.plan_id || null, p_status: sub.status,
    p_period_end: periodEnd(sub), p_cancel: !!sub.cancel_at_period_end,
  });
  if (error) throw new Error('subscription sync failed: ' + error.message);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return ok({ error: 'POST only' }, 405);
  const sig = req.headers.get('stripe-signature');
  const [key, whsec] = await Promise.all([secret('stripe_secret_key'), secret('stripe_webhook_secret')]);
  if (!sig || !key || !whsec) return ok({ error: 'not configured' }, 400);
  const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
  const raw = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(raw, sig, whsec, undefined, crypto);
  } catch {
    return ok({ error: 'bad signature' }, 400);
  }

  const { data: seen } = await db.rpc('srv_stripe_event_seen', { p_id: event.id, p_type: event.type });
  if (seen) return ok({ received: true, duplicate: true });

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const s = event.data.object as any;
        const customer = typeof s.customer === 'string' ? s.customer : s.customer?.id;
        const user = await userFor(s.metadata, customer);
        if (!user) break;
        if (customer) await db.rpc('srv_billing_customer', { p_user: user, p_customer: customer });
        if (s.mode === 'payment' && s.payment_status === 'paid') {
          const credits = parseInt(s.metadata?.credits || '0', 10);
          const { error } = await db.rpc('srv_record_payment', {
            p_user: user, p_ref: s.id, p_kind: 'pack', p_plan: s.metadata?.plan_id || null, p_credits: credits,
            p_amount: s.amount_total ?? null, p_currency: s.currency ?? null, p_subscription: null,
          });
          if (error) throw new Error('payment record failed: ' + error.message);
        } else if (s.mode === 'subscription' && s.subscription) {
          const sub = await stripe.subscriptions.retrieve(typeof s.subscription === 'string' ? s.subscription : s.subscription.id);
          await syncSubscription(sub);
        }
        break;
      }
      case 'invoice.paid': {
        const inv = event.data.object as any;
        const subId = subIdOf(inv);
        if (!subId || !(inv.amount_paid > 0 || inv.billing_reason === 'subscription_create')) break;
        const sub = await stripe.subscriptions.retrieve(subId);
        const customer = typeof sub.customer === 'string' ? sub.customer : (sub.customer as any)?.id;
        const user = await userFor(sub.metadata, customer);
        if (!user) break;
        await syncSubscription(sub);
        const credits = parseInt((sub.metadata as any)?.credits || '0', 10);
        if (credits > 0) {
          const { error } = await db.rpc('srv_record_payment', {
            p_user: user, p_ref: inv.id, p_kind: 'subscription', p_plan: (sub.metadata as any)?.plan_id || null,
            p_credits: credits, p_amount: inv.amount_paid ?? null, p_currency: inv.currency ?? null, p_subscription: sub.id,
          });
          if (error) throw new Error('invoice record failed: ' + error.message);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await syncSubscription(event.data.object);
        break;
    }
  } catch (e) {
    // let Stripe retry: forget the event so the retry is processed (credit grants are idempotent)
    await db.rpc('srv_forget_stripe_event', { p_id: event.id });
    console.error('webhook failed', event.type, (e as any)?.message);
    return ok({ error: 'processing failed' }, 500);
  }
  return ok();
});
