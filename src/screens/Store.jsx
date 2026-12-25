import { useEffect, useState } from 'preact/hooks';
import { loadCreditHistory, loadPlans, money, openPortal, startCheckout } from '../api.js';
import { Btn, ErrorBox, Nib, Spinner } from '../ui.jsx';

const KIND_LABEL = {
  signup: 'Welcome credits', purchase: 'Credit pack', subscription: 'Monthly plan', admin: 'Added by CAIE Cracker',
  reward: 'Streak reward', ai_check: 'AI marking check', refund: 'Refund',
};

export function Store({ me, refreshMe }) {
  const [plans, setPlans] = useState(null);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const paid = /[?&]paid=1/.test(window.location.hash);
  const settings = me?.settings || {};
  const sub = me?.subscription;
  const activeSub = sub && ['active', 'trialing', 'past_due'].includes(sub.status);

  const load = async () => {
    setError(null);
    try {
      const [p, h] = await Promise.all([loadPlans(), loadCreditHistory()]);
      setPlans(p); setHistory(h);
    } catch (e) { setError(e); }
  };
  useEffect(() => { load(); refreshMe?.(); }, []);
  // after Stripe sends the student back, the webhook may take a few seconds to add credits
  useEffect(() => {
    if (!paid) return undefined;
    const t = [2000, 5000, 10000].map((ms) => setTimeout(() => { refreshMe?.(); loadCreditHistory().then(setHistory).catch(() => {}); }, ms));
    return () => t.forEach(clearTimeout);
  }, [paid]);

  async function buy(plan) {
    setBusy(plan.id); setError(null);
    try {
      const { url } = await startCheckout(plan.id);
      if (url && /^https:\/\/checkout\.stripe\.com\//.test(url)) window.location.href = url;
      else throw new Error('Could not open checkout.');
    } catch (e) { setError(e); setBusy(null); }
  }
  async function manage() {
    setBusy('portal'); setError(null);
    try {
      const { url } = await openPortal();
      if (url && /^https:\/\/billing\.stripe\.com\//.test(url)) window.location.href = url;
      else throw new Error('Could not open the billing page.');
    } catch (e) { setError(e); setBusy(null); }
  }

  const subs = (plans || []).filter((p) => p.kind === 'subscription' && p.active);
  const packs = (plans || []).filter((p) => p.kind === 'pack' && p.active);
  const cost = Number(settings.ai_cost_small ?? 1);

  return (
    <div class="screen store">
      <section class="card credit-hero">
        <Nib size={70} mood={paid ? 'celebrate' : 'happy'} />
        <div>
          <small class="muted">Your credits</small>
          <b class="credit-big">{me?.credits ?? 0}</b>
          <small class="muted">One AI marking check costs {cost} credit{cost === 1 ? '' : 's'} ({settings.ai_cost_large ?? 2} for questions worth {settings.ai_large_marks ?? 5}+ marks).</small>
        </div>
      </section>
      {paid && <div class="card notice">Thanks! Your credits appear here within a few seconds.</div>}
      {error && <ErrorBox error={error} />}
      {!settings.stripe_ready && <div class="card notice">Buying credits isn't switched on yet. You can still earn free credits from streaks.</div>}

      {!plans ? <Spinner label="Loading plans…" /> : (
        <>
          {subs.length > 0 && <h3 class="section-title">Monthly plan</h3>}
          {activeSub ? (
            <section class="card plan on">
              <div class="plan-info">
                <b>{subs.find((p) => p.id === sub.plan_id)?.name || 'Monthly plan'}</b>
                <small class="muted">{sub.cancel_at_period_end ? 'Ends' : 'Renews'} {sub.current_period_end ? new Date(sub.current_period_end).toLocaleDateString() : 'monthly'}{sub.status === 'past_due' ? ' · payment due' : ''}</small>
              </div>
              <Btn kind="secondary" disabled={busy === 'portal'} onClick={manage}>{busy === 'portal' ? 'Opening…' : 'Manage plan'}</Btn>
            </section>
          ) : subs.map((p) => (
            <section class="card plan">
              <div class="plan-info">
                <b>{p.name}</b>
                <small class="muted">{p.credits} credits every month{p.description ? ` · ${p.description}` : ''}</small>
              </div>
              <Btn disabled={!settings.stripe_ready || !!busy} onClick={() => buy(p)}>{busy === p.id ? 'Opening…' : `${money(p.price_cents, p.currency)}/mo`}</Btn>
            </section>
          ))}

          {packs.length > 0 && <h3 class="section-title">Credit packs</h3>}
          {packs.map((p) => (
            <section class="card plan">
              <div class="plan-info">
                <b>{p.name}</b>
                <small class="muted">{p.credits} credits{p.description ? ` · ${p.description}` : ''}</small>
              </div>
              <Btn kind="secondary" disabled={!settings.stripe_ready || !!busy} onClick={() => buy(p)}>{busy === p.id ? 'Opening…' : money(p.price_cents, p.currency)}</Btn>
            </section>
          ))}
          <p class="muted tiny center">Payments are handled securely by Stripe. Credits don't expire.</p>
        </>
      )}

      <h3 class="section-title">Free credits</h3>
      <section class="card small">
        <p>Keep your streak going to earn free AI checks: {Object.entries(settings.streak_rewards || {}).map(([d, n]) => `${n} at ${d} days`).join(', ') || 'coming soon'}.</p>
      </section>

      {history.length > 0 && (
        <>
          <h3 class="section-title">History</h3>
          <ul class="card history">
            {history.map((h) => (
              <li>
                <span>{KIND_LABEL[h.kind] || h.kind}<br /><small class="muted">{new Date(h.created_at).toLocaleString()}</small></span>
                <b class={h.delta > 0 ? 'plus' : 'minus'}>{h.delta > 0 ? '+' : ''}{h.delta}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      {activeSub || history.some((h) => h.kind === 'purchase') ? (
        <Btn kind="ghost" class="block" disabled={busy === 'portal'} onClick={manage}>Receipts and billing</Btn>
      ) : null}
    </div>
  );
}
