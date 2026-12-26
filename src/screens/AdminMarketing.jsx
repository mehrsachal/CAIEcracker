// Admin > Marketing: the Android app switch, exam timer, banners and campaigns, a calendar of what runs when,
// scheduled setting changes and in-house analytics. Loaded only when the tab opens.
import { useEffect, useState } from 'preact/hooks';
import { adminMk, ganttBars } from '../api/marketingAdmin.js';
import { Btn, ErrorBox, Sheet, Spinner, Toggle } from '../kit.jsx';
import './marketing.css';

const KINDS = { season: 'Season', promo: 'Promo', sale: 'Sale', exam_push: 'Exam push', founder: 'Founder offer', codes: 'Codes', app: 'Android app', other: 'Other' };
const KIND_COLOR = { season: '#1cb0f6', promo: '#ce82ff', sale: '#ff9600', exam_push: '#ff4b4b', founder: '#58cc02', codes: '#00a3a3', app: '#2b70c9', other: '#6b7785' };
const PAGES = ['landing', 'home', 'practice', 'friends', 'me', 'store'];
const DEVICES = ['android', 'ios', 'desktop'];
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmt = (n) => (n == null ? '0' : Number(n).toLocaleString());

export function AdminMarketing() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [edit, setEdit] = useState(null); // { what: 'campaign'|'banner', row }
  const load = async () => { setError(null); try { setData(await adminMk.load()); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, []);
  const run = async (p) => { setError(null); try { setData(await p); return true; } catch (e) { setError(e); return false; } };
  if (!data) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  return (
    <div class="mk-admin">
      {error && <ErrorBox error={error} />}
      <Calendar data={data} onEdit={setEdit} />
      <section class="card">
        <div class="row-between"><h3>Campaigns</h3><Btn kind="quiet" onClick={() => setEdit({ what: 'campaign', row: { kind: 'promo', starts_on: iso(new Date()), ends_on: iso(addDays(new Date(), 14)), active: true } })}>Add campaign</Btn></div>
        <ul class="admin-list small">{data.campaigns.map((c) => (
          <li><button class="link-btn" onClick={() => setEdit({ what: 'campaign', row: c })}>{c.name}</button> · {KINDS[c.kind]} · {c.starts_on} to {c.ends_on}{c.voucher_code ? ` · code ${c.voucher_code}` : ''}{!c.active ? ' · off' : ''}</li>
        ))}</ul>
      </section>
      <section class="card">
        <div class="row-between"><h3>Banners</h3><Btn kind="quiet" onClick={() => setEdit({ what: 'banner', row: { placement: 'popup', audience: 'all', devices: DEVICES, pages: [], frequency: 'daily', cta_kind: 'none', priority: 0, active: true, starts_at: new Date().toISOString(), ends_at: addDays(new Date(), 14).toISOString() } })}>Add banner</Btn></div>
        <p class="small muted">Each visitor sees at most {fmt(data.settings.banner_daily_cap)} marketing item a day (popup, top bar or home card), whatever the banners say. No popups on the sign-in page or on a student's first day; a home card shows only on days with no nudge. No countdown timers: the dates are real.</p>
        <ul class="admin-list small">{data.banners.map((b) => (
          <li><button class="link-btn" onClick={() => setEdit({ what: 'banner', row: b })}>{b.name}</button> · {b.placement.replace('_', ' ')} · {b.audience.replace('_', ' ')} · {iso(b.starts_at)} to {iso(b.ends_at)} · {b.frequency}{!b.active ? ' · off' : ''}</li>
        ))}</ul>
      </section>
      <Analytics />
      <Scheduled data={data} run={run} />
      <Rewards s={data.settings} run={run} />
      <AppSwitches s={data.settings} run={run} />
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.row?.id ? `Edit ${edit.what}` : `New ${edit?.what || ''}`}>
        {edit?.what === 'campaign' && <CampaignForm row={edit.row} vouchers={data.vouchers} run={run} onDone={() => setEdit(null)} />}
        {edit?.what === 'banner' && <BannerForm row={edit.row} campaigns={data.campaigns} vouchers={data.vouchers} banners={data.banners} run={run} onDone={() => setEdit(null)} />}
      </Sheet>
    </div>
  );
}

function AppSwitches({ s, run }) {
  const [url, setUrl] = useState(s.android_play_url || '');
  const play = s.android_app_source === 'play';
  return (
    <section class="card">
      <h3>Android app</h3>
      <div class="chips">
        <button class={`chip ${!play ? 'on' : ''}`} onClick={() => run(adminMk.setSetting('android_app_source', 'apk'))}>Serve the APK</button>
        <button class={`chip ${play ? 'on' : ''}`} onClick={() => run(adminMk.setSetting('android_app_source', 'play'))}>Link to Google Play</button>
      </div>
      <p class="small muted">{play
        ? 'Every Android button and banner shows the Google Play badge and opens your store page.'
        : 'Every Android button reads "Download for Android" and serves the APK from this site. The button stays hidden until a signed APK is built.'}</p>
      <label class="field">Google Play link
        <input value={url} placeholder="https://play.google.com/store/apps/details?id=..." onInput={(e) => setUrl(e.target.value)} />
      </label>
      <Btn kind="quiet" onClick={() => run(adminMk.setSetting('android_play_url', url.trim() || null))}>Save link</Btn>
      <h3 class="mt">Switches</h3>
      <Toggle on={s.exam_timer_enabled !== false} label="Exam countdown" hint="The days-to-exams tile on Home and the result screen" onChange={(v) => run(adminMk.setSetting('exam_timer_enabled', v))} />
      <Toggle on={s.banners_enabled !== false} label="Banners" hint="Turns every banner off at once" onChange={(v) => run(adminMk.setSetting('banners_enabled', v))} />
      <label class="field">Marketing items a day per visitor
        <input type="number" min="0" max="10" value={s.banner_daily_cap ?? 1} onChange={(e) => run(adminMk.setSetting('banner_daily_cap', Number(e.target.value)))} />
      </label>
    </section>
  );
}

// Horizontal calendar: one row per campaign, its banners as thin bars under it, scheduled changes as marks.
function Calendar({ data, onEdit }) {
  const [months, setMonths] = useState(6);
  const [start, setStart] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const from = iso(start); const to = iso(addDays(new Date(start.getFullYear(), start.getMonth() + months, 1), -1));
  const rows = [];
  for (const c of data.campaigns) {
    rows.push({ type: 'campaign', id: c.id, label: c.name, start: c.starts_on, end: c.ends_on, color: KIND_COLOR[c.kind], off: !c.active, row: c });
    for (const b of data.banners.filter((x) => x.campaign_id === c.id)) rows.push({ type: 'banner', id: b.id, label: b.name, start: b.starts_at, end: b.ends_at, color: KIND_COLOR[c.kind], off: !b.active, row: b });
  }
  for (const b of data.banners.filter((x) => !x.campaign_id)) rows.push({ type: 'banner', id: b.id, label: b.name, start: b.starts_at, end: b.ends_at, color: '#6b7785', off: !b.active, row: b });
  const bars = ganttBars(rows, from, to);
  const shown = new Set(bars.map((b) => `${b.type}${b.id}`));
  const monthTicks = Array.from({ length: months }, (_, i) => new Date(start.getFullYear(), start.getMonth() + i, 1));
  const tick = (d) => ganttBars([{ start: d, end: d }], from, to)[0]?.left ?? 0;
  const today = ganttBars([{ start: new Date(), end: new Date() }], from, to)[0];
  const marks = (data.scheduled || []).filter((s) => !s.applied_at).map((s) => ({ ...s, x: ganttBars([{ start: s.apply_on, end: s.apply_on }], from, to)[0] })).filter((s) => s.x);
  return (
    <section class="card">
      <div class="row-between">
        <h3>Calendar</h3>
        <div class="chips">
          <button class="chip" onClick={() => setStart(new Date(start.getFullYear(), start.getMonth() - 1, 1))} aria-label="Earlier">‹</button>
          {[3, 6, 12].map((m) => <button class={`chip ${months === m ? 'on' : ''}`} onClick={() => setMonths(m)}>{m} mo</button>)}
          <button class="chip" onClick={() => setStart(new Date(start.getFullYear(), start.getMonth() + 1, 1))} aria-label="Later">›</button>
        </div>
      </div>
      <div class="gantt" role="group" aria-label={`Campaigns and banners from ${from} to ${to}`}>
        <div class="gantt-head" aria-hidden="true">
          <span class="gantt-label" />
          <div class="gantt-track">{monthTicks.map((d) => <span class="gantt-month" style={{ left: `${tick(d)}%` }}>{d.toLocaleString(undefined, { month: 'short', year: months > 6 ? '2-digit' : undefined })}</span>)}</div>
        </div>
        {rows.filter((r) => shown.has(`${r.type}${r.id}`)).map((r) => {
          const b = bars.find((x) => x.type === r.type && x.id === r.id);
          return (
            <div class={`gantt-row ${r.type}`}>
              <span class="gantt-label" title={r.label} aria-hidden="true">{r.label}</span>
              <div class="gantt-track">
                {monthTicks.map((d) => <i class="gantt-grid" style={{ left: `${tick(d)}%` }} />)}
                {today && <i class="gantt-today" style={{ left: `${today.left}%` }} />}
                <button class={`gantt-bar ${r.off ? 'off' : ''}`} style={{ left: `${b.left}%`, width: `${b.width}%`, background: r.color }}
                  title={`${r.label}: ${iso(r.start)} to ${iso(r.end)}`} aria-label={`${r.label}, ${iso(r.start)} to ${iso(r.end)}${r.off ? ', off' : ''}`} onClick={() => onEdit({ what: r.type, row: r.row })} />
              </div>
            </div>
          );
        })}
        {marks.length > 0 && (
          <div class="gantt-row">
            <span class="gantt-label">Setting changes</span>
            <div class="gantt-track">{marks.map((m) => <i class="gantt-mark" role="img" style={{ left: `${m.x.left}%` }} title={`${m.apply_on}: ${m.key} → ${JSON.stringify(m.value)}`} aria-label={`${m.apply_on}: ${m.key} changes to ${JSON.stringify(m.value)}`} />)}</div>
          </div>
        )}
        {!bars.length && <p class="small muted">Nothing runs in this window.</p>}
      </div>
      <p class="small muted legend">{Object.entries(KINDS).map(([k, v]) => <span><i style={{ background: KIND_COLOR[k] }} /> {v}</span>)}</p>
    </section>
  );
}

function CampaignForm({ row, vouchers, run, onDone }) {
  const [r, setR] = useState({ ...row });
  const f = (k) => (e) => setR({ ...r, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <form class="form" onSubmit={async (e) => { e.preventDefault(); if (await run(adminMk.saveCampaign(r))) onDone(); }}>
      <label class="field">Name<input value={r.name || ''} onInput={f('name')} required /></label>
      <label class="field">Kind<select value={r.kind} onChange={f('kind')}>{Object.entries(KINDS).map(([k, v]) => <option value={k}>{v}</option>)}</select></label>
      <div class="row2">
        <label class="field">Starts<input type="date" value={r.starts_on} onInput={f('starts_on')} required /></label>
        <label class="field">Ends<input type="date" value={r.ends_on} onInput={f('ends_on')} required /></label>
      </div>
      <label class="field">Voucher (coupon or sale code)
        <select value={r.voucher_id || ''} onChange={f('voucher_id')}><option value="">None</option>{vouchers.map((v) => <option value={v.id}>{v.code} · {v.kind === 'percent' ? `${v.amount}% off` : `${v.amount} credits`}{v.active ? '' : ' · off'}</option>)}</select>
      </label>
      <p class="small muted">Make codes in Admin › Schools and drills › Vouchers. A sale is a percent-off code that a banner applies with one tap.</p>
      <label class="field">Note<textarea maxLength={300} value={r.note || ''} onInput={f('note')} /></label>
      <label class="check"><input type="checkbox" checked={r.active !== false} onChange={f('active')} /> Running</label>
      <Btn type="submit">Save campaign</Btn>
      {r.id && <Btn kind="quiet" type="button" onClick={async () => { if (confirm('Delete this campaign? Its banners stay, without a campaign.') && await run(adminMk.remove('campaign', r.id))) onDone(); }}>Delete</Btn>}
    </form>
  );
}

// Another popup that would compete for the same visitors on the same days.
export function popupClashes(r, banners) {
  if (r.placement !== 'popup' || r.active === false) return [];
  const pages = (x) => (x.pages && x.pages.length ? x.pages : PAGES);
  const devs = (x) => (x.devices && x.devices.length ? x.devices : DEVICES);
  return (banners || []).filter((b) => b.id !== r.id && b.placement === 'popup' && b.active
    && iso(b.starts_at) <= iso(r.ends_at) && iso(r.starts_at) <= iso(b.ends_at)
    && pages(b).some((p) => pages(r).includes(p)) && devs(b).some((d) => devs(r).includes(d)));
}

function BannerPreview({ r }) {
  const btn = r.cta_kind === 'app' ? 'Download for Android' : (r.cta_kind !== 'none' && r.cta_label) || null;
  if (r.placement === 'top_bar') {
    return <div class="mk-bar mk-preview" aria-label="Preview"><span class="mk-bar-text"><b>{r.title || 'Title'}</b>{r.body ? ` ${r.body}` : ''}</span>{btn && <span class="link-btn mk-bar-cta">{btn}</span>}<span class="mk-x">✕</span></div>;
  }
  return (
    <div class={`card mk-preview ${r.placement === 'popup' ? 'mk-preview-pop' : 'mk-card'}`} aria-label="Preview">
      <h3>{r.title || 'Title'}</h3>
      <div class="mk-body">{r.body && <p>{r.body}</p>}{btn && <span class="btn btn-primary">{btn}</span>}</div>
    </div>
  );
}

function BannerForm({ row, campaigns, vouchers, banners, run, onDone }) {
  const [r, setR] = useState({ ...row, starts_at: iso(row.starts_at), ends_at: iso(row.ends_at) });
  const allPages = !(r.pages || []).length;
  const clashes = popupClashes(r, banners);
  const f = (k) => (e) => setR({ ...r, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const toggle = (k, v) => setR({ ...r, [k]: (r[k] || []).includes(v) ? r[k].filter((x) => x !== v) : [...(r[k] || []), v] });
  const save = async (e) => {
    e.preventDefault();
    const p = { ...r, starts_at: `${r.starts_at}T00:00:00+05:00`, ends_at: `${r.ends_at}T23:59:00+05:00` };
    if (await run(adminMk.saveBanner(p))) onDone();
  };
  return (
    <form class="form" onSubmit={save}>
      <label class="field">Name (only you see it)<input value={r.name || ''} onInput={f('name')} required /></label>
      <label class="field">Campaign<select value={r.campaign_id || ''} onChange={f('campaign_id')}><option value="">None</option>{campaigns.map((c) => <option value={c.id}>{c.name}</option>)}</select></label>
      <label class="field">Title<input maxLength={70} value={r.title || ''} onInput={f('title')} required /></label>
      <label class="field">Text<textarea maxLength={200} value={r.body || ''} onInput={f('body')} /></label>
      <label class="field">Button
        <select value={r.cta_kind} onChange={f('cta_kind')}>
          <option value="none">No button</option><option value="app">Android app (APK or Play, from the switch)</option>
          <option value="store">Open plans</option><option value="page">Open an app page</option><option value="voucher">Apply a voucher code</option>
        </select>
      </label>
      {r.cta_kind !== 'none' && r.cta_kind !== 'app' && <label class="field">Button text<input maxLength={30} value={r.cta_label || ''} onInput={f('cta_label')} /></label>}
      {r.cta_kind === 'page' && <label class="field">Page<select value={r.cta_target || ''} onChange={f('cta_target')}><option value="">Pick</option>{['#/practice', '#/friends', '#/arena', '#/me', '#/store', '#/practice/drills'].map((p) => <option value={p}>{p}</option>)}</select></label>}
      {r.cta_kind === 'voucher' && <label class="field">Voucher<select value={r.cta_target || ''} onChange={f('cta_target')}><option value="">Pick</option>{vouchers.filter((v) => v.active).map((v) => <option value={v.code}>{v.code}</option>)}</select></label>}
      <div class="row2">
        <label class="field">Where<select value={r.placement} onChange={(e) => setR({ ...r, placement: e.target.value, feature: r.feature || (e.target.value === 'upgrade' ? 'photo_answers' : null) })}><option value="popup">Popup</option><option value="top_bar">Top bar</option><option value="home_card">Home card</option><option value="upgrade">Upgrade prompt</option></select></label>
        {r.placement === 'upgrade' && <label class="field">Pitches<select value={r.feature || 'photo_answers'} onChange={f('feature')}>
          <option value="photo_answers">Picture answers (tapped while locked)</option><option value="ai_checks">AI checks (no credits)</option>
          <option value="daily_limit">Daily questions (limit reached)</option><option value="good_result">Good result (once a day)</option>
          <option value="last_credit">Last credit used (once a day)</option></select></label>}
        <label class="field">Who<select value={r.audience} onChange={f('audience')}><option value="all">Everyone</option><option value="signed_out">Visitors not signed in</option><option value="signed_in">Signed-in students</option><option value="free">Free students</option><option value="paid">Paying students</option></select></label>
      </div>
      <p class="small">Devices: {DEVICES.map((d) => <label class="check inline"><input type="checkbox" checked={(r.devices || []).includes(d)} onChange={() => toggle('devices', d)} /> {d}</label>)}</p>
      <p class="small">Pages: <label class="check inline"><input type="checkbox" checked={allPages} onChange={() => setR({ ...r, pages: allPages ? ['home'] : [] })} /> All pages</label>
        {!allPages && PAGES.map((p) => <label class="check inline"><input type="checkbox" checked={(r.pages || []).includes(p)} onChange={() => toggle('pages', p)} /> {p}</label>)}</p>
      {r.placement === 'home_card' && <p class="small muted">Home cards show only on Home, on days with no nudge.</p>}
      {r.placement === 'upgrade' && <p class="small muted">Shown when a student taps the locked feature or at that moment, never on a timed paper or a help screen, never to under-16s. The plans and prices under it come from Payments, so don't type prices here.</p>}
      {r.placement === 'popup' && (allPages || (r.pages || []).includes('landing')) && <p class="small muted">Popups never show on the sign-in page or on a student's first day.</p>}
      <div class="row2">
        <label class="field">Starts<input type="date" value={r.starts_at} onInput={f('starts_at')} required /></label>
        <label class="field">Ends<input type="date" value={r.ends_at} onInput={f('ends_at')} required /></label>
      </div>
      <div class="row2">
        <label class="field">How often<select value={r.frequency} onChange={f('frequency')}><option value="once">Once</option><option value="daily">Once a day</option><option value="weekly">Once a week</option><option value="always">Every visit</option></select></label>
        <label class="field">Priority<input type="number" min="-100" max="100" value={r.priority} onInput={f('priority')} /></label>
      </div>
      <label class="check"><input type="checkbox" checked={r.active !== false} onChange={f('active')} /> On</label>
      {clashes.length > 0 && <p class="small warn" role="alert">Overlaps with {clashes.map((b) => b.name).join(', ')} on the same days and pages. Visitors get one item a day, so the higher priority wins.</p>}
      <h4>Preview</h4>
      <BannerPreview r={r} />
      <Btn type="submit">Save banner</Btn>
      {r.id && <Btn kind="quiet" type="button" onClick={async () => { if (confirm('Delete this banner?') && await run(adminMk.remove('banner', r.id))) onDone(); }}>Delete</Btn>}
    </form>
  );
}

function Scheduled({ data, run }) {
  const [row, setRow] = useState({ key: 'reward_monthly_cap', value: '', on: '' });
  return (
    <section class="card">
      <h3>Scheduled changes</h3>
      <p class="small muted">Applied just after midnight Pakistan time on the date.</p>
      <ul class="admin-list small">{(data.scheduled || []).map((s) => (
        <li>{s.apply_on}: {s.key} → {JSON.stringify(s.value)}{s.note ? ` (${s.note})` : ''} {s.applied_at ? '· done' : <button class="link-btn" onClick={() => run(adminMk.remove('scheduled', s.id))}>Cancel</button>}</li>
      ))}</ul>
      <div class="row2">
        <select value={row.key} onChange={(e) => setRow({ ...row, key: e.target.value })}>
          {['reward_monthly_cap', 'reward_lifetime_cap', 'signup_credits', 'exam_timer_enabled', 'banners_enabled', 'banner_daily_cap'].map((k) => <option value={k}>{k}</option>)}
        </select>
        <input placeholder="New value, like 15 or true" value={row.value} onInput={(e) => setRow({ ...row, value: e.target.value })} />
        <input type="date" value={row.on} onInput={(e) => setRow({ ...row, on: e.target.value })} />
      </div>
      <Btn kind="quiet" onClick={() => { let v; try { v = JSON.parse(row.value); } catch (_) { v = row.value; } run(adminMk.schedule(row.key, v, row.on)); }}>Schedule</Btn>
    </section>
  );
}

function Rewards({ s, run }) {
  const fo = s.founder_offer || {};
  const num = (k) => (e) => run(adminMk.setSetting(k, Number(e.target.value)));
  return (
    <section class="card">
      <h3>Rewards outside the monthly cap</h3>
      <p class="small muted">Invite rewards and the 100-day streak reward don't count toward the free monthly cap ({fmt(s.reward_monthly_cap)} now). Earn rules and caps are in Admin › Credits.</p>
      <div class="row2">
        <label class="field">Invite pays (credits)<input type="number" min="0" max="100" value={s.invite_pay_reward} onChange={num('invite_pay_reward')} /></label>
        <label class="field">Paying friends a month<input type="number" min="0" max="50" value={s.invite_pay_monthly_friends} onChange={num('invite_pay_monthly_friends')} /></label>
        <label class="field">Wait (refund window, days)<input type="number" min="0" max="60" value={s.invite_pay_after_days} onChange={num('invite_pay_after_days')} /></label>
      </div>
      <label class="field">Safety cap on these rewards a month<input type="number" min="0" max="1000" value={s.bonus_monthly_cap} onChange={num('bonus_monthly_cap')} /></label>
      <Toggle on={fo.on === true} label="Founder offer" hint={`Sign-ups ${fo.signup_from} to ${fo.signup_to} who pay by ${fo.buy_by} get ×${fo.multiplier} credits on their first payment`}
        onChange={(v) => run(adminMk.setSetting('founder_offer', { ...fo, on: v }))} />
    </section>
  );
}

function Analytics() {
  const [range, setRange] = useState({ from: iso(addDays(new Date(), -29)), to: iso(new Date()) });
  const [a, setA] = useState(null);
  const [error, setError] = useState(null);
  const load = async () => { setError(null); try { setA(await adminMk.analytics(range.from, range.to)); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, [range.from, range.to]);
  const sum = (list, kind) => (list || []).filter((x) => x.kind === kind).reduce((t, x) => t + Number(x.n || 0), 0);
  const pivot = (list, key) => {
    const out = {};
    for (const x of list || []) { out[x[key]] = out[x[key]] || {}; out[x[key]][x.kind] = Number(x.n || 0); }
    return out;
  };
  return (
    <section class="card">
      <div class="row-between"><h3>Analytics <small class="muted">(approximate)</small></h3>
        <div class="row2"><input type="date" value={range.from} onInput={(e) => setRange({ ...range, from: e.target.value })} /><input type="date" value={range.to} onInput={(e) => setRange({ ...range, to: e.target.value })} /></div>
      </div>
      {error && <ErrorBox error={error} onRetry={load} />}
      {!a ? <Spinner /> : (
        <>
          <div class="admin-tiles">
            {[['Shown', sum(a.by_day, 'impression')], ['Taps', sum(a.by_day, 'click')], ['Closed', sum(a.by_day, 'dismiss')],
              ['APK downloads', sum(a.by_day, 'apk_download')], ['Play taps', sum(a.by_day, 'store_click')],
              ['Sign-ups from banners', (a.by_banner || []).reduce((t, b) => t + Number(b.signups || 0), 0)],
              ['Buyers from banners', (a.by_banner || []).reduce((t, b) => t + Number(b.buyers || 0), 0)]]
              .map(([k, v]) => <div class="stat-tile"><b>{fmt(v)}</b><small>{k}</small></div>)}
          </div>
          <h4>By banner</h4>
          <div class="table-wrap"><table class="small"><thead><tr><th>Banner</th><th>Shown</th><th>Taps</th><th>Tap rate</th><th>Closed</th><th>APK</th><th>Sign-ups</th><th>Buyers</th></tr></thead>
            <tbody>{(a.by_banner || []).map((b) => <tr><td>{b.banner_id ? (b.name || `#${b.banner_id}`) : 'Page buttons'}</td><td>{fmt(b.impressions)}</td><td>{fmt(b.clicks)}</td>
              <td>{b.impressions ? `${Math.round((100 * (b.clicks || 0)) / b.impressions)}%` : '—'}</td><td>{fmt(b.dismissals)}</td><td>{fmt(b.apk_downloads)}</td><td>{fmt(b.signups)}</td><td>{fmt(b.buyers)}</td></tr>)}</tbody></table></div>
          {[['By page', pivot(a.by_page, 'page')], ['By device', pivot(a.by_device, 'device')], ['By day', pivot(a.by_day, 'day')]].map(([title, p]) => (
            <>
              <h4>{title}</h4>
              <div class="table-wrap"><table class="small"><thead><tr><th /><th>Shown</th><th>Taps</th><th>Closed</th><th>APK</th><th>Play</th></tr></thead>
                <tbody>{Object.entries(p).map(([k, v]) => <tr><td>{k}</td><td>{fmt(v.impression)}</td><td>{fmt(v.click)}</td><td>{fmt(v.dismiss)}</td><td>{fmt(v.apk_download)}</td><td>{fmt(v.store_click)}</td></tr>)}</tbody></table></div>
            </>
          ))}
          <h4>Sign-ups by source</h4>
          <ul class="admin-list small">{(a.by_source || []).map((s) => <li>{s.source}: {fmt(s.signups)} sign-ups, {fmt(s.buyers)} buyers</li>)}{!(a.by_source || []).length && <li class="muted">None yet. Add ?src=yourcode to a shared link to track it.</li>}</ul>
          <h4>Coupons and sales</h4>
          <ul class="admin-list small">{(a.vouchers || []).map((v) => <li>{v.code} ({v.kind === 'percent' ? `${v.amount}% off` : `${v.amount} credits`}): {fmt(v.redeemed)} used, {fmt(v.waiting)} waiting at checkout</li>)}</ul>
          <p class="small muted">Counts are approximate: anyone can send them, so treat them as trends, not exact figures. Sign-ups, buyers and coupon use come from real accounts. Counts only: no visitor ids, IP addresses or tracking cookies. Sign-ups and buyers come from the first banner a student tapped, or the ?src= code on the link they opened, in their first 7 days.</p>
        </>
      )}
    </section>
  );
}
