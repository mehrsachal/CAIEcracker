// Admin › Sign-up (ledger 59 and 60): the throwaway email block, the bot check and phone codes (built off).
// Sachal, 26 Dec: "I don't want free unlimited signups on disposable emails" and "Factor in cost for phone number signups".
// Admin-only lazy chunk. Phone numbers are never shown here: the database keeps only a hash of each.
import { useEffect, useState } from 'preact/hooks';
import { sb } from '../api.js';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';

const REASONS = { disposable: 'Temporary email', same_inbox: 'Same inbox as an account', too_many: 'Too many from one connection', phone_country: 'Phone country' };
const SMS_WHY = { off: 'switched off', no_bot_check: 'bot check not confirmed', bad_number: 'bad number', country: 'country not allowed', number_limit: 'number limit', daily_cap: 'daily cap', no_gateway: 'no gateway' };
const when = (t) => (t ? new Date(t).toLocaleString() : 'never');

export function AdminSignup() {
  const [g, setG] = useState(null);
  const [ph, setPh] = useState(null);
  const [err, setErr] = useState(null);
  const [dom, setDom] = useState('');
  const [busy, setBusy] = useState(false);
  const rpc = async (name, args) => { const { data, error } = await sb.rpc(name, args); if (error) throw new Error(error.message); return data; };
  const load = async () => {
    setErr(null);
    try { const [a, b] = await Promise.all([rpc('admin_signup_guard'), rpc('admin_phone_checks')]); setG(a); setPh(b); } catch (e) { setErr(e); }
  };
  useEffect(() => { load(); }, []);
  const act = async (fn) => {
    setBusy(true); setErr(null);
    try { const r = await fn(); if (r?.phone) { setPh(r.phone); } if (r?.domains) setG(r); } catch (e) { setErr(e); }
    setBusy(false);
  };
  const set = (k, v) => act(() => rpc('admin_signup_set', { p_key: k, p_value: v }));
  if (err && !g) return <ErrorBox error={err} onRetry={load} />;
  if (!g || !ph) return <Spinner />;
  const blocked = Object.entries(g.blocked_7d || {});
  return (
    <div class="signup-admin">
      <ErrorBox error={err} />
      <section class="card">
        <h3>Throwaway email block</h3>
        <p class="small">{g.hook_seen_at ? `Working. It last checked a sign-up on ${when(g.hook_seen_at)}.` : 'Not switched on yet. Follow the steps below once.'}</p>
        <p class="small">Blocked in the last 7 days: {blocked.length ? blocked.map(([k, n]) => `${REASONS[k] || k} ${n}`).join(', ') : 'none'}</p>
        <details class="small"><summary>Switch it on in Supabase (one time)</summary>
          <ol>
            <li>Open Supabase › Authentication › Hooks, and add a <b>Before User Created</b> hook.</li>
            <li>Pick <b>Postgres</b>, schema <code>public</code>, function <code>pp_hook_before_user_created</code>, and save.</li>
            <li>Make a test account with a mailinator.com address: it should be refused with a clear message.</li>
          </ol>
        </details>
        <label class="small">New accounts allowed from one connection in an hour (schools share one connection, so keep it generous)
          <input type="number" min="3" max="1000" value={g.conn_hourly_limit} onChange={(e) => set('signup_conn_hourly_limit', Number(e.target.value))} /></label>
        <details class="small"><summary>Blocked domains ({g.domains.length})</summary>
          <div class="row-btns">
            <input placeholder="example.com" value={dom} onInput={(e) => setDom(e.target.value)} aria-label="Domain to block" />
            <Btn kind="secondary" disabled={busy || !dom.trim()} onClick={() => act(async () => { const r = await rpc('admin_disposable_domain', { p_domain: dom, p_add: true }); setDom(''); return r; })}>Block</Btn>
          </div>
          <p class="muted tiny">Gmail, Outlook, Yahoo, iCloud, Proton and school domains can never be blocked.</p>
          <ul class="chip-list">{g.domains.map((d) => <li>{d} <button class="link" aria-label={`Unblock ${d}`} onClick={() => act(() => rpc('admin_disposable_domain', { p_domain: d, p_add: false }))}>×</button></li>)}</ul>
        </details>
        {g.recent.length > 0 && (
          <details class="small"><summary>Recent blocked attempts</summary>
            <ul class="admin-list small">{g.recent.map((r) => <li>{when(r.at)} · {REASONS[r.reason] || r.reason}{r.domain ? ` · ${r.domain}` : ''}</li>)}</ul>
          </details>
        )}
      </section>

      <section class="card">
        <h3>Bot check (Cloudflare Turnstile)</h3>
        <p class="small">{g.turnstile_on ? 'The sign-in page shows the bot check.' : 'Off. The steps below switch it on; it is free.'}</p>
        <details class="small"><summary>Switch it on</summary>
          <ol>
            <li>In Cloudflare, open Turnstile and add a widget for your site addresses (the main site and the app site). Pick <b>Managed</b>.</li>
            <li>In Supabase › Authentication › Attack Protection, switch on <b>CAPTCHA protection</b>, pick <b>Turnstile</b>, and paste the <b>secret key</b> there. The secret goes nowhere else: never into this page or a chat.</li>
            <li>Paste the <b>site key</b> (the public one) below and save. Sign-in, sign-up and email links then ask for the check.</li>
          </ol>
        </details>
        <label class="small">Turnstile site key (public)
          <input value={g.turnstile_on ? '•••• saved' : ''} placeholder="0x4AAAA…" onChange={(e) => { const v = e.target.value.trim(); if (!v.startsWith('••••')) set('turnstile_site_key', v); }} /></label>
        {g.turnstile_on && <Btn kind="quiet" onClick={() => set('turnstile_site_key', '')}>Remove the site key</Btn>}
      </section>

      <section class="card">
        <h3>Phone codes at sign-up</h3>
        <p class="small">{ph.enabled ? 'On.' : 'Off.'} Gateway: {ph.gateway === 'none' ? 'none chosen, so no message can be sent' : ph.gateway}. Sent in the last 24 hours: {ph.sent_today}.</p>
        <p class="small">Refused in the last 7 days: {Object.keys(ph.refused_7d || {}).length ? Object.entries(ph.refused_7d).map(([k, n]) => `${SMS_WHY[k] || k} ${n}`).join(', ') : 'none'}</p>
        <label class="small"><input type="checkbox" checked={ph.bot_check_confirmed} onChange={(e) => set('phone_bot_check_confirmed', e.target.checked)} /> The bot check is on in Supabase (needed first, so no one can make us pay for messages)</label>
        <label class="small"><input type="checkbox" checked={ph.enabled} disabled={!ph.bot_check_confirmed} onChange={(e) => set('phone_signup_enabled', e.target.checked)} /> Offer phone sign-up</label>
        <label class="small">Codes to one number a day <input type="number" min="1" max="10" value={ph.per_number_day} onChange={(e) => set('phone_per_number_day', Number(e.target.value))} /></label>
        <label class="small">Most messages a day (spend cap) <input type="number" min="0" max="100000" value={ph.daily_cap} onChange={(e) => set('phone_daily_cap', Number(e.target.value))} /></label>
        <label class="small">Allowed country codes <input value={(ph.countries || []).join(', ')} onChange={(e) => set('phone_countries', e.target.value.split(/[ ,]+/).filter(Boolean))} /></label>
        <details class="small"><summary>How phone codes are sent, and what they cost</summary>
          <p>Supabase sends each code through the send-sms function (Supabase › Authentication › Hooks › Send SMS, with the hook secret saved as the function secret SEND_SMS_HOOK_SECRET). A gateway plugs into that function once you pick one; until then nothing is sent and nothing is bought. One phone number can hold one account.</p>
          <p>Prices read on 26 Dec, before tax, not confirmed: a Pakistani SMS gateway about Rs 4.80 a code (Rs 10,000 upfront); WhatsApp about $0.015 by a news report, about Rs 25 through a local reseller; Twilio SMS to Pakistan $0.47. The Planner tab works out the monthly cost.</p>
        </details>
      </section>
    </div>
  );
}
