import { useEffect, useState } from 'preact/hooks';
import { claimInvite, isMinorNow, inviteLink, loadCreditHistory, loadEarnRules, loadMyInvite, loadPlans, money, openPortal, safepayCheckout, sb, startCheckout } from '../api.js';
import { Btn, ErrorBox, Nib, Spinner } from '../ui.jsx';
import { Icon } from '../icons-more.jsx';
import { RenewalNotice, VoucherBox, openCancel } from './Billing.jsx';
import { upgradeBought } from '../marketing/upgrade.jsx';

// A plan's description shouldn't repeat its credits line, and a long answer costs 2 credits, so checks are "up to" (tester P29).
function desc(p) {
  const d = String(p.description || '').trim();
  if (!d || new RegExp(`^${p.credits}\\s+credits\\b`, 'i').test(d)) return '';
  return d.replace(/(^|[^p] )(\d+) AI (marking )?checks/i, (m, a, n, w) => `${a}up to ${n} AI ${w || ''}checks`);
}

const KIND_LABEL = {
  signup: 'Welcome credits', purchase: 'Credit pack', subscription: 'Monthly plan', admin: 'Added by CAIE Cracker',
  reward: 'Earned', ai_check: 'AI marking check', refund: 'Refund',
  teacher: 'From your teacher', teacher_pool: 'Moved to your class pool', voucher: 'Voucher',
  username: 'Username change', bonus: 'Bonus', reversal: 'Taken back',
};

export function Store({ me, refreshMe }) {
  const [plans, setPlans] = useState(null);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const paid = /[?&]paid=1/.test(window.location.hash);
  useEffect(() => { if (paid) upgradeBought(); }, [paid]);
  const cancelled = /[?&]cancelled=1/.test(window.location.hash);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [perks, setPerks] = useState(null); // lines that wait on Cambridge's permission (admins see a preview)
  const settings = me?.settings || {};
  const sub = me?.subscription;
  const activeSub = sub && ['active', 'trialing', 'past_due'].includes(sub.status);

  const load = async () => {
    setError(null);
    try {
      const [p, h, k] = await Promise.all([loadPlans(), loadCreditHistory(), sb.rpc('app_perks').then((r) => r.data || null, () => null)]);
      setPlans(p); setHistory(h); setPerks(k);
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
      if (provider === 'safepay') {
        const { url } = await safepayCheckout(plan.id);
        if (url && /^https:\/\/(sandbox\.api|www)\.getsafepay\.com\//.test(url)) window.location.href = url;
        else throw new Error('Could not open checkout.');
        return;
      }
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

  // One set of packages for every student, wherever they are (Sachal, 26 Dec). The student picks how to pay, and the
  // price and currency follow: dollars by card through Stripe, rupees through Safepay. A package with no price for a
  // way of paying isn't shown under it. The server takes the price from the package, never from here.
  const live = (plans || []).filter((p) => p.active);
  const priced = (p, pv) => (pv === 'safepay' ? Number(p.price_pkr) > 0 : Number(p.price_cents) > 0 || !!p.stripe_price_id);
  const canSafepay = !!settings.safepay_ready && live.some((p) => priced(p, 'safepay'));
  const canStripe = live.some((p) => priced(p, 'stripe'));
  const [picked, setPicked] = useState(null);
  // Safepay in rupees first (packages.md, 26 Dec); card in dollars second.
  const provider = picked && (picked === 'safepay' ? canSafepay : canStripe) ? picked : (canSafepay || !canStripe ? 'safepay' : 'stripe');
  const ready = provider === 'safepay' ? settings.safepay_ready : settings.stripe_ready;
  const mine = live.filter((p) => priced(p, provider));
  const priceOf = (p) => (provider === 'safepay' ? money(p.price_pkr, 'pkr') : money(p.price_cents, p.currency || 'usd'));
  const subs = mine.filter((p) => p.kind === 'subscription');
  const packs = mine.filter((p) => p.kind === 'pack');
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
      {cancelled && <div class="card notice">Your plan is cancelled. You keep it until the end of the month you paid for, and you won't be charged again.</div>}
      <RenewalNotice me={me} force />
      {error && <ErrorBox error={error} />}
      {plans && !ready && <div class="card notice">Buying credits isn't switched on yet. You can still earn free credits below.</div>}

      {!plans ? <Spinner label="Loading plans…" /> : (
        <>
          {canSafepay && canStripe && (
            <div class="segmented pay-switch" role="radiogroup" aria-label="How you pay">
              <button role="radio" aria-checked={provider === 'safepay'} class={provider === 'safepay' ? 'on' : ''} onClick={() => setPicked('safepay')}>Safepay, in rupees</button>
              <button role="radio" aria-checked={provider === 'stripe'} class={provider === 'stripe' ? 'on' : ''} onClick={() => setPicked('stripe')}>Card, in dollars</button>
            </div>
          )}
          {subs.length > 0 && <h3 class="section-title">Monthly plan</h3>}
          {activeSub ? (
            <section class="card plan on">
              <div class="plan-info">
                <b>{live.find((p) => p.id === sub.plan_id)?.name || 'Monthly plan'}</b>
                <small class="muted">{sub.cancel_at_period_end ? 'Ends' : 'Renews'} {sub.current_period_end ? new Date(sub.current_period_end).toLocaleDateString() : 'monthly'}{sub.status === 'past_due' ? ' · payment due' : ''}</small>
              </div>
              <Btn kind="secondary" disabled={busy === 'portal'} onClick={manage}>{busy === 'portal' ? 'Opening…' : 'Manage plan'}</Btn>
            </section>
          ) : null}
          {activeSub && !sub.cancel_at_period_end ? (
            <p class="center small"><button class="link-btn" disabled={cancelBusy} onClick={() => openCancel(setCancelBusy, setError)}>{cancelBusy ? 'Opening…' : 'Cancel my plan in one tap'}</button></p>
          ) : null}
          {!activeSub && subs.map((p) => (
            <section class="card plan">
              <div class="plan-info">
                <b>{p.name}</b>
                <small class="muted">{p.credits} credits{provider === 'safepay' ? ' for one month, paid once, no automatic renewal' : ' every month'}{desc(p) ? ` · ${desc(p)}` : ''}</small>
              </div>
              <Btn disabled={!ready || !!busy} onClick={() => buy(p)}>{busy === p.id ? 'Opening…' : provider === 'safepay' ? priceOf(p) : `${priceOf(p)}/mo`}</Btn>
            </section>
          ))}

          {packs.length > 0 && <h3 class="section-title">Credit packs</h3>}
          {packs.map((p) => (
            <section class="card plan">
              <div class="plan-info">
                <b>{p.name}</b>
                <small class="muted">{p.credits} credits{desc(p) ? ` · ${desc(p)}` : ''}</small>
              </div>
              <Btn kind="secondary" disabled={!ready || !!busy} onClick={() => buy(p)}>{busy === p.id ? 'Opening…' : priceOf(p)}</Btn>
            </section>
          ))}
          {perks?.show && !isMinorNow() && (
            <section class="card perks">
              {perks.preview && <p class="tag preview-tag">Preview: students see this once Cambridge's permission is switched on</p>}
              <b>Every package also gives</b>
              <ul>
                <li>{perks.paid_limit} questions a day (free: {perks.free_limit})</li>
                {perks.aids && <li>Keyword bingo and hints on past paper questions</li>}
              </ul>
            </section>
          )}
          <p class="muted tiny center">{provider === 'safepay' ? 'Pay in rupees by card, bank account or wallet through Safepay.' : 'Card payments are in US dollars and handled securely by Stripe. A bank outside the US may change the amount a little.'} Credits don't expire.</p>
        </>
      )}

      <VoucherBox onRedeemed={() => { refreshMe?.(); loadCreditHistory().then(setHistory).catch(() => {}); }} />

      <h3 class="section-title">Earn free credits</h3>
      <EarnCredits />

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

// A missed referral code can be added in the first 7 days, before any invite reward (ledger 65).
const REF_MSG = { bad_code: "We couldn't find that code. Check it with your friend.", own: "That's your own code. Send it to friends instead.",
  already: 'You already joined with a code.', too_late: 'Codes can be added in your first 7 days only.',
  voucher: "That's a voucher code. Use the voucher box on this page.", class: "That's a class code for joining a class, not a referral code." };
function AddReferral() {
  const [can, setCan] = useState(false);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { sb.rpc('app_referral_status').then(({ data }) => setCan(!!data?.can_add)).catch(() => {}); }, []);
  if (!can) return msg ? <p class="small form-ok" role="status">{msg}</p> : null;
  async function add(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const r = await claimInvite(code.trim().toUpperCase());
      if (r?.ok) { setCan(false); setMsg(`Added. You joined with ${r.by ? `@${r.by}` : 'a friend'}'s code; you both get credits once you've practised.`); }
      else setMsg(REF_MSG[r?.reason] || REF_MSG.bad_code);
    } catch (e2) { setMsg(e2.message); }
    setBusy(false);
  }
  return (
    <form class="invite-box" onSubmit={add}>
      <p class="small"><b>Joined with a friend's code?</b> You can add it in your first 7 days.</p>
      <input value={code} maxLength={24} autoCapitalize="characters" placeholder="Their code" onInput={(e) => setCode(e.currentTarget.value)} />
      {msg && <p class="small muted" role="status">{msg}</p>}
      <Btn type="submit" kind="secondary" class="block" loading={busy} disabled={busy || code.trim().length < 4}>Add code</Btn>
    </form>
  );
}

function EarnCredits() {
  const [r, setR] = useState(null);
  const [inv, setInv] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { loadEarnRules().then(setR).catch(() => setR({})); loadMyInvite().then(setInv).catch(() => {}); }, []);
  if (!r) return <Spinner />;
  const rules = r.rules || {};
  const n = (x) => Number(x || 0);
  const rows = [];
  const streak = Object.entries(r.streak || {}).filter(([, v]) => n(v) > 0).sort((a, b) => n(a[0]) - n(b[0]));
  if (streak.length) rows.push(['flame', 'Keep a streak', streak.map(([d, v]) => `${v} at ${d} days`).join(', ')]);
  if (n(rules.daily_goal?.amount)) rows.push(['target', 'Reach your daily goal', `${rules.daily_goal.amount} a day`]);
  if (n(rules.paper_complete?.amount)) rows.push(['paper', 'Finish a full paper', `${rules.paper_complete.amount} (up to ${rules.paper_complete.daily_cap} a day)`]);
  if (n(rules.invite?.inviter)) rows.push(['userPlus', 'Invite a friend', `${rules.invite.inviter} for you and ${rules.invite.invitee} for them, once they confirm their email and answer ${rules.invite.min_questions} questions`]);
  if (n(rules.duel_win?.amount)) rows.push(['swords', 'Win a duel', `${rules.duel_win.amount} (up to ${rules.duel_win.daily_cap} a day), coming soon`]);
  const lb = Object.entries(rules.leaderboard || {}).filter(([, v]) => n(v) > 0);
  if (lb.length) rows.push(['trophy', 'Top the weekly leaderboard', lb.map(([p, v]) => `${v} for top ${p}`).join(', ') + ', coming soon']);
  const link = inv?.code ? inviteLink(inv.code) : null;
  async function share() {
    if (!link) return;
    const text = `I'm practising O and A Level past papers on CAIE Cracker. Join with my link: ${link}`;
    try {
      if (navigator.share) await navigator.share({ title: 'CAIE Cracker', text, url: link });
      else { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    } catch (_) { /* cancelled */ }
  }
  return (
    <section class="card earn">
      <ul class="earn-list">{rows.map(([icon, what, how]) => <li><span class="earn-icon"><Icon name={icon} size={20} /></span><div><b>{what}</b><small class="muted">{how}</small></div></li>)}</ul>
      <p class="muted tiny">You can earn up to {r.monthly_cap} free credits a month. This month: {r.earned_this_month}.</p>
      {/* Under-16s get the private invite card there, so the link says that (tester U7). */}
      <a class="btn btn-secondary block" data-feature="me.earn" href="#/earn">{isMinorNow() ? 'Invite friends privately' : 'Share a post and earn credits'}</a>
      {link && (
        <div class="invite-box">
          <p class="small"><b>Your invite link</b>{inv.joined ? ` · ${inv.joined} joined, ${inv.rewarded} counted` : ''}</p>
          <code class="invite-link">{link}</code>
          <Btn kind="secondary" class="block" data-feature="friends.invite" onClick={share}>{copied ? 'Link copied' : 'Share my invite link'}</Btn>
        </div>
      )}
      <AddReferral />
    </section>
  );
}
