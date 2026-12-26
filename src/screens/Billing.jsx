// Honest billing (G10): renewal reminder, one-tap cancel, rupee hints, and the voucher box in the Store.
// RenewalNotice uses only what app_me already sent (no new call), so it is safe on Home and Me.
import { useState } from 'preact/hooks';
import { VOUCHER_REASON, cancelPlan, redeemVoucher, renewalInfo } from '../api/schools.js';
import { Btn } from '../ui.jsx';

const dateText = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const dismissKey = 'cc.renew.dismissed';

export async function openCancel(setBusy, setError) {
  setBusy?.(true); setError?.(null);
  try {
    const { url } = await cancelPlan();
    if (url && /^https:\/\/billing\.stripe\.com\//.test(url)) window.location.href = url;
    else throw new Error('Could not open the cancel page.');
  } catch (e) { setError?.(e); setBusy?.(false); }
}

export function RenewalNotice({ me, force = false }) {
  const info = renewalInfo(me);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(dismissKey) === String(info?.end); } catch (_) { return false; } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!info || !info.due || (hidden && !force)) return null;
  return (
    <section class="card sc-renew sc-screen" role="status">
      <b>Your monthly plan renews on {dateText(info.end)}</b>
      <p class="small">{info.left <= 1 ? 'That is tomorrow.' : `That is in ${info.left} days.`} If you don't want it, cancel now and you won't be charged again. You keep your plan until then.</p>
      {error && <p class="form-err small">{error.message}</p>}
      <div class="row-btns">
        <Btn kind="secondary" disabled={busy} onClick={() => openCancel(setBusy, setError)}>{busy ? 'Opening…' : 'Cancel plan'}</Btn>
        {!force && <Btn kind="ghost" onClick={() => { try { localStorage.setItem(dismissKey, String(info.end)); } catch (_) { /* private mode */ } setHidden(true); }}>Keep it</Btn>}
      </div>
    </section>
  );
}

// A menu row for Me: "Cancel plan" while a plan is active, or when it ends.
export function PlanRow({ me, go }) {
  const info = renewalInfo(me);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!info) return null;
  if (info.ending) return <button class="menu-row" onClick={() => go('store')}><span>Monthly plan ends {dateText(info.end)}</span><b>›</b></button>;
  return (
    <>
      <button class="menu-row" disabled={busy} onClick={() => openCancel(setBusy, setError)}><span>{busy ? 'Opening…' : 'Cancel my monthly plan'}</span><b>›</b></button>
      {error && <p class="form-err small">{error.message}</p>}
    </>
  );
}

export function VoucherBox({ onRedeemed }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function redeem(e) {
    e?.preventDefault?.();
    if (!code.trim()) return;
    setBusy(true); setMsg(null);
    try {
      const r = await redeemVoucher(code);
      if (!r?.ok) setMsg({ bad: true, text: VOUCHER_REASON[r?.reason] || "That code doesn't work." });
      else if (r.kind === 'credits') { setMsg({ text: `${r.amount} credits added. You now have ${r.credits}.` }); setCode(''); onRedeemed?.(r); }
      else {
        setMsg({ text: `${r.amount}% off is saved on your account until ${dateText(r.until)}. It comes off when you buy a plan or pack, by card or through Safepay.` });
        setCode(''); onRedeemed?.(r);
      }
    } catch (err) { setMsg({ bad: true, text: err.message }); }
    setBusy(false);
  }
  return (
    <form class="card sc-screen voucher-box" onSubmit={redeem}>
      <label>Have a voucher code?
        <input class="sc-input-code" value={code} maxLength={30} autocomplete="off" autocapitalize="characters" spellcheck={false}
          onInput={(e) => setCode(e.target.value)} placeholder="CODE" aria-label="Voucher code" />
      </label>
      <Btn kind="secondary" class="block" type="submit" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Use code'}</Btn>
      {msg && <p class={msg.bad ? 'form-err small' : 'form-ok small'}>{msg.text}</p>}
    </form>
  );
}
