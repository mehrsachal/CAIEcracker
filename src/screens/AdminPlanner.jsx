// Admin › Planner (spec 09): the cost model on real data. One small row a day comes from the server
// (pp_plan_daily); every forecast and slider runs here in the browser. Admin-only lazy chunk, plain SVG.
import { useEffect, useState } from 'preact/hooks';
import { sb } from '../api.js';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';

const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
const num = (v) => Number(v || 0);
const usd = (c) => `$${(c / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const mb = (b) => `${Math.round(num(b) / 1048576)} MB`;
const sum = (rows, k) => rows.reduce((a, r) => a + num(r[k]), 0);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const fmtDay = (d) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

// Money in for a set of days, in US cents after fees (rupees converted at the Admin rate).
function netCents(rows, rate) {
  const pkrNet = (sum(rows, 'pkr_in_paisa') - sum(rows, 'pkr_fee_paisa')) / Math.max(1, rate);
  return sum(rows, 'usd_in_cents') - sum(rows, 'usd_fee_cents') + pkrNet;
}

function weeks(days) {
  const out = [];
  for (let i = 0; i < days.length; i += 7) out.push(days.slice(i, i + 7));
  return out.filter((w) => w.length === 7);
}

// Starting values for the sliders, from what really happened (spec: "each slider starts at the real value").
function realInputs(days, settings) {
  const rate = num(settings.usd_pkr_rate) || 280;
  const last30 = days.slice(-30);
  const active30 = num(last30.at(-1)?.active_30);
  const payers = sum(last30, 'payers_new') || 0;
  const income = netCents(last30, rate);
  const ws = weeks(days.slice(-35)).map((w) => num(w.at(-1).active_7));
  const growth = ws.length >= 2 ? median(ws.slice(1).map((v, i) => (ws[i] > 0 ? (v - ws[i]) / ws[i] : 0))) : 0;
  const aiCost = (sum(last30, 'ai_cost_usd') + sum(last30, 'help_cost_usd')) * 100;
  const costs = settings.planner_costs || {};
  return {
    growth: Math.round(Math.max(-20, Math.min(50, growth * 100)) * 10) / 10,
    payShare: active30 ? Math.round((1000 * payers) / active30) / 10 : 3,
    arpu: payers ? Math.round(income / payers) : 799,
    aiPerActive: active30 ? Math.round((aiCost / active30) * 10) / 10 : 5,
    fixed: Math.round((num(costs.supabase_usd) + num(costs.domain_usd) + num(costs.email_usd) + num(costs.other_usd)) * 100),
    // Phone checks at sign-up (off until the Admin switch is on): share checked, messages each, price each.
    phoneShare: settings.phone_signup_enabled === true ? 100 : 0,
    smsPerSignup: costs.sms_per_signup != null ? num(costs.sms_per_signup) : 1.3,
    smsPrice: costs.sms_price_usd != null ? Math.round(num(costs.sms_price_usd) * 1000) / 10 : 1.7,
    active: active30,
  };
}

// 26 weeks ahead: active students grow weekly; payers pay arpu once a month; AI cost per active per month.
function forecast(inp) {
  const out = [];
  let active = Math.max(inp.active, 1);
  for (let w = 1; w <= 26; w++) {
    const before = active;
    active *= 1 + inp.growth / 100;
    const income = (active * (inp.payShare / 100) * inp.arpu) / 4.33;
    const signups = Math.max(active - before, 0);
    const phone = signups * ((inp.phoneShare || 0) / 100) * (inp.smsPerSignup || 0) * (inp.smsPrice || 0);
    const cost = (active * inp.aiPerActive) / 4.33 + inp.fixed / 4.33 + phone;
    out.push({ w, active, profit: income - cost });
  }
  return out;
}

function Meter({ label, used, limit, fmt = (v) => Math.round(v).toLocaleString(), note }) {
  if (used == null || !limit) return <div class="pl-meter"><span>{label}</span><span class="muted small">No figure yet</span></div>;
  const pct = Math.min(100, (100 * used) / limit);
  const tone = pct >= 95 ? 'red' : pct >= 80 ? 'amber' : 'ok';
  const word = tone === 'red' ? 'Full soon' : tone === 'amber' ? 'Getting close' : 'Fine';
  return (
    <div class={`pl-meter ${tone}`}>
      <span>{label}</span>
      <span class="pl-bar" role="img" aria-label={`${label}: ${Math.round(pct)}% used`}><i style={{ width: `${pct}%` }} /></span>
      <span class="small"><b>{word}</b> · {fmt(used)} of {fmt(limit)}{note ? ` · ${note}` : ''}</span>
    </div>
  );
}

function Chart({ past, ahead }) {
  const all = [...past.map((p) => p.profit), ...ahead.map((p) => p.profit), 0];
  const lo = Math.min(...all), hi = Math.max(...all, 1);
  const W = 640, H = 200, n = past.length + ahead.length;
  const x = (i) => 30 + (i / Math.max(1, n - 1)) * (W - 40);
  const y = (v) => 10 + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - 30);
  const line = (pts, off) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i + off).toFixed(1)},${y(p.profit).toFixed(1)}`).join(' ');
  const be = ahead.findIndex((p) => p.profit > 0);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="pl-chart" role="img" aria-label={`Weekly profit: ${past.length} real weeks and 26 forecast weeks${be >= 0 ? `; profit turns positive in forecast week ${be + 1}` : ''}`}>
      <line x1="30" x2={W - 10} y1={y(0)} y2={y(0)} class="pl-zero" />
      {past.length > 0 && <path d={line(past, 0)} class="pl-real" />}
      <path d={line(ahead, past.length)} class="pl-fore" />
      {be >= 0 && <g><circle cx={x(past.length + be)} cy={y(ahead[be].profit)} r="5" class="pl-mark" /><text x={x(past.length + be) + 8} y={y(ahead[be].profit) - 8} class="pl-label">Break-even</text></g>}
      <text x="30" y={H - 4} class="pl-label">Real</text><text x={x(past.length) + 4} y={H - 4} class="pl-label">Forecast</text>
    </svg>
  );
}

const SLIDERS = [
  ['growth', 'Weekly growth of active students', '%', -10, 30, 0.5],
  ['payShare', 'Students who pay', '%', 0, 30, 0.5],
  ['arpu', 'Money per paying student a month (after fees)', '¢', 100, 3000, 10],
  ['aiPerActive', 'AI cost per active student a month', '¢', 0, 100, 0.5],
  ['fixed', 'Fixed costs a month (Supabase, domain, email)', '¢', 0, 20000, 100],
  ['phoneShare', 'New sign-ups checked by phone', '%', 0, 100, 5],
  ['smsPerSignup', 'Phone messages per sign-up (resends included)', '', 1, 3, 0.1],
  ['smsPrice', 'Price per phone message', '¢', 0, 60, 0.1],
];
// Prices read on 26 Dec 2026, before tax, not confirmed with the sellers.
export const SMS_PRICE_NOTE = 'Prices read on 26 Dec, before tax, not confirmed: a Pakistani SMS gateway about Rs 4.80 a code (Rs 10,000 upfront, about 1.7¢); WhatsApp about $0.015 by a news report, about Rs 25 through a local reseller; Twilio SMS to Pakistan $0.47.';

export function AdminPlanner() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [inp, setInp] = useState(null);
  const [name, setName] = useState('');
  const [camp, setCamp] = useState('');
  const [typed, setTyped] = useState({ day: new Date().toISOString().slice(0, 10) });
  const [msg, setMsg] = useState('');
  const load = (p) => p.then((x) => { setD(x); setInp((cur) => cur || realInputs(x.days || [], x.settings || {})); }).catch(setErr);
  useEffect(() => { load(rpc('admin_planner', { p_days: 400 })); }, []);

  if (err) return <ErrorBox error={err} onRetry={() => { setErr(null); load(rpc('admin_planner', { p_days: 400 })); }} />;
  if (!d || !inp) return <Spinner />;
  const days = d.days || [];
  const st = d.settings || {};
  const lim = st.planner_limits || {};
  const real = realInputs(days, st);
  const rate = num(st.usd_pkr_rate) || 280;
  const last30 = days.slice(-30);
  const income = netCents(last30, rate);
  const ai = (sum(last30, 'ai_cost_usd') + sum(last30, 'help_cost_usd')) * 100;
  const profit = income - ai - real.fixed;
  const lastSize = [...days].reverse().find((r) => r.db_bytes != null) || {};
  const month = days.filter((r) => r.day.slice(0, 7) === new Date().toISOString().slice(0, 7));
  const egress = month.some((r) => r.egress_bytes != null) ? sum(month, 'egress_bytes') : null;
  const edge = month.some((r) => r.edge_calls != null) ? sum(month, 'edge_calls') : null;
  const pastWeeks = weeks(days.slice(-84)).map((w) => ({ profit: netCents(w, rate) - (sum(w, 'ai_cost_usd') + sum(w, 'help_cost_usd')) * 100 - real.fixed / 4.33 }));
  const ahead = forecast(inp);
  const credWeeks = weeks(days.slice(-56)).map((w) => ({ free: sum(w, 'credits_free'), bought: sum(w, 'credits_bought'), spent: sum(w, 'credits_spent'), start: w[0].day }));
  const cmax = Math.max(1, ...credWeeks.map((w) => Math.max(w.free + w.bought, w.spent)));
  const paidPlan = Math.max(0, ...(d.plans || []).filter((p) => p.kind === 'subscription' && p.active).map((p) => num(p.credits)));
  const freePer = real.active ? sum(last30, 'credits_free') / real.active : 0;
  const act = (p, ok) => p.then((x) => { setD(x); setMsg(ok); }).catch((e) => setMsg(e.message || String(e)));

  return (
    <div class="planner">
      <section class="card">
        <h3>Now: last 30 days</h3>
        <div class="pl-figs">
          <div><b>{usd(income)}</b><small>money in, after fees</small></div>
          <div><b>{usd(ai + real.fixed)}</b><small>running costs</small></div>
          <div><b class={profit < 0 ? 'neg' : ''}>{usd(profit)}</b><small>profit</small></div>
          <div><b>{real.active.toLocaleString()}</b><small>active students</small></div>
        </div>
        <Meter label="Database" used={lastSize.db_bytes} limit={num(lim.db_mb) * 1048576} fmt={mb} />
        <Meter label="File storage" used={lastSize.storage_bytes} limit={num(lim.storage_mb) * 1048576} fmt={mb} />
        <Meter label="Signed-in students this month" used={days.at(-1)?.active_30} limit={num(lim.mau)} />
        <Meter label="Live arena peak" used={Math.max(0, ...days.slice(-30).map((r) => num(r.arena_peak)))} limit={num(lim.arena_peak)} />
        <Meter label="Traffic this month" used={egress} limit={num(lim.egress_gb) * 1073741824} fmt={(v) => `${(v / 1073741824).toFixed(1)} GB`} />
        <Meter label="Edge function calls this month" used={edge} limit={num(lim.edge_calls)} />
        {(d.warnings || []).map((w) => <p class={`pl-warn ${w.level}`}>{w.text}</p>)}
        <Btn kind="secondary" onClick={() => act(rpc('admin_plan_refresh'), 'Today’s figures updated.')}>Update today’s figures</Btn>
      </section>

      <section class="card">
        <h3>Forecast: next 6 months</h3>
        <Chart past={pastWeeks} ahead={ahead} />
        <details class="small"><summary>Show as a table</summary>
          <table class="pl-table"><thead><tr><th>Week</th><th>Active</th><th>Profit</th></tr></thead>
            <tbody>{ahead.filter((r) => r.w % 4 === 0).map((r) => <tr><td>{r.w}</td><td>{Math.round(r.active)}</td><td>{usd(r.profit)}</td></tr>)}</tbody></table>
        </details>
        {SLIDERS.map(([k, label, unit, mn, mx, step]) => (
          <label class="pl-slider">{label}: <b>{unit === '¢' ? usd(inp[k]) : `${inp[k]}${unit}`}</b> <small class="muted">real: {unit === '¢' ? usd(real[k]) : `${real[k]}${unit}`}</small>
            <input type="range" min={mn} max={mx} step={step} value={inp[k]} onInput={(e) => setInp({ ...inp, [k]: Number(e.target.value) })} />
          </label>
        ))}
        <p class="muted tiny">Until 30 days of real data exist, figures with no history start from the cost model's assumptions.</p>
        <Btn kind="secondary" onClick={() => setInp({ ...real })}>Back to real</Btn>
        <p class="muted tiny">{SMS_PRICE_NOTE}</p>
      </section>

      <section class="card">
        <h3>Credit economy, last 8 weeks</h3>
        <svg viewBox="0 0 320 120" class="pl-chart" role="img" aria-label="Credits given free, bought and spent each week">
          {credWeeks.map((w, i) => {
            const bx = 10 + i * 38, sc = (v) => (v / cmax) * 90;
            return (
              <g>
                <rect x={bx} y={100 - sc(w.free)} width="14" height={sc(w.free)} class="pl-free" />
                <rect x={bx} y={100 - sc(w.free) - sc(w.bought) - 2} width="14" height={sc(w.bought)} class="pl-bought" />
                <rect x={bx + 16} y={100 - sc(w.spent)} width="14" height={sc(w.spent)} class="pl-spent" />
              </g>
            );
          })}
        </svg>
        <p class="small">Left bar: given free (lower) and bought (upper). Right bar: spent.</p>
        {paidPlan > 0 && freePer > paidPlan && <p class="pl-warn amber">Free students earned about {Math.round(freePer)} credits each this month, more than the paid plan's {paidPlan}.</p>}
      </section>

      <section class="card">
        <h3>Campaigns</h3>
        {(d.campaigns || []).length === 0 ? <p class="muted small">No campaigns yet.</p> : (
          <table class="pl-table"><thead><tr><th>Campaign</th><th>Sign-ups a day</th><th>2 weeks before</th></tr></thead>
            <tbody>{d.campaigns.map((c) => {
              const during = days.filter((r) => r.day >= c.starts_on && r.day <= c.ends_on);
              const before = days.filter((r) => r.day < c.starts_on && r.day >= new Date(new Date(c.starts_on).getTime() - 14 * 86400e3).toISOString().slice(0, 10));
              const rateOf = (rs) => (rs.length ? (sum(rs, 'signups') / rs.length).toFixed(1) : '–');
              return <tr><td>{c.name}<br /><small class="muted">{fmtDay(c.starts_on)} to {fmtDay(c.ends_on)}</small></td><td>{rateOf(during)}</td><td>{rateOf(before)}</td></tr>;
            })}</tbody></table>
        )}
      </section>

      <section class="card">
        <h3>Saved scenarios</h3>
        <div class="row-btns">
          <input placeholder="Name, e.g. Exam push" value={name} onInput={(e) => setName(e.target.value)} />
          <select value={camp} onChange={(e) => setCamp(e.target.value)} aria-label="Pin to a campaign">
            <option value="">Not pinned</option>
            {(d.campaigns || []).map((c) => <option value={c.id}>{c.name}</option>)}
          </select>
          <Btn onClick={() => act(rpc('admin_plan_save_scenario', { p: { name, inputs: inp, campaign_id: camp || null } }), 'Scenario saved.')}>Save</Btn>
        </div>
        <ul class="admin-list small">
          {(d.scenarios || []).map((s) => (
            <li><div><b>{s.name}</b>{s.campaign_id ? <small class="muted"> · {(d.campaigns || []).find((c) => String(c.id) === String(s.campaign_id))?.name || 'campaign'}</small> : null}</div>
              <div class="row-btns">
                <Btn kind="secondary" onClick={() => setInp({ ...real, ...s.inputs })}>Open</Btn>
                <Btn kind="ghost" onClick={() => { if (window.confirm(`Delete “${s.name}”?`)) act(rpc('admin_plan_delete_scenario', { p_id: s.id }), 'Deleted.'); }}>Delete</Btn>
              </div></li>
          ))}
        </ul>
      </section>

      <section class="card">
        <h3>Supabase figures</h3>
        <p class="small">{d.token_set ? 'Request counts come in each night from Supabase. Type traffic and edge calls in from Supabase › Usage.' : 'Type traffic and edge calls in from Supabase › Usage. With the Supabase token (steps below), request counts also come in each night.'}</p>
        <div class="pl-typed">
          <label>Day<input type="date" value={typed.day} onInput={(e) => setTyped({ ...typed, day: e.target.value })} /></label>
          <label>Traffic (GB)<input inputmode="decimal" value={typed.egress_gb || ''} onInput={(e) => setTyped({ ...typed, egress_gb: e.target.value })} /></label>
          <label>Edge function calls<input inputmode="numeric" value={typed.edge_calls || ''} onInput={(e) => setTyped({ ...typed, edge_calls: e.target.value })} /></label>
          <label>Realtime messages<input inputmode="numeric" value={typed.realtime_msgs || ''} onInput={(e) => setTyped({ ...typed, realtime_msgs: e.target.value })} /></label>
        </div>
        <Btn kind="secondary" onClick={() => {
          const p = {}; ['egress_gb', 'edge_calls', 'realtime_msgs'].forEach((k) => { if (String(typed[k] || '').trim() !== '') p[k] = Number(typed[k]); });
          act(rpc('admin_plan_usage', { p_day: typed.day, p }), 'Saved.');
        }}>Save these figures</Btn>
        <details class="small"><summary>How to add the Supabase token</summary>
          <ol>
            <li>In Supabase, open Account › Access Tokens and generate a new token named “CAIE Cracker planner”.</li>
            <li>Scope it to the CAIE Cracker project only, and grant one permission: <b>Usage analytics</b>, <b>Read only</b>. Leave everything else off. If it offers an end date, pick 90 days.</li>
            <li>A scoped token starts with <code>sbp_fc</code>. The planner refuses a full-access (Legacy) token.</li>
            <li>Open this project › Edge Functions › Secrets, and add a secret named <code>PLAN_USAGE_TOKEN</code> with the token as its value.</li>
            <li>Never paste the token into a chat, a message or this page. You can delete it in Supabase at any time.</li>
          </ol>
        </details>
      </section>
      {msg && <p class="form-ok small" role="status">{msg}</p>}
    </div>
  );
}
