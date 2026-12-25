import { useEffect, useState } from 'preact/hooks';
import { admin, subjectMeta } from '../api.js';
import { BarChart, LineChart } from '../charts.jsx';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';
import TZ from '../tzgeo.json';

const GOAL_NAMES = { top_grade: 'Get an A or A*', pass: 'Pass with confidence', weak_topics: 'Fix weak topics', habit: 'Daily habit', retake: 'Retake' };
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const short = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const usd = (v) => `$${Number(v || 0).toFixed(2)}`;

// Admin overview: users, money, costs, live activity, what is being practised, where and when.
export function Analytics() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [hourMode, setHourMode] = useState('local');
  const load = () => { setError(null); admin.analytics(days).then(setD).catch(setError); };
  useEffect(() => { setD(null); load(); }, [days]);
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t); }, [days]);
  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!d) return <Spinner />;

  const daily = d.daily || [];
  const labels = daily.map((x) => short(x.day));
  const inflow = daily.map((x) => Number(x.in_usd || 0));
  const outflow = daily.map((x) => Number(x.ai_usd || 0) + Number(x.hosting_usd || 0));
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  const aiTotal = sum(daily.map((x) => Number(x.ai_usd || 0)));
  const hostTotal = sum(daily.map((x) => Number(x.hosting_usd || 0)));
  const otherIn = {};
  daily.forEach((x) => Object.entries(x.in_other || {}).forEach(([c, v]) => { otherIn[c] = (otherIn[c] || 0) + Number(v); }));
  const hours = Array.from({ length: 24 }, (_, h) => Number(((hourMode === 'utc' ? d.hours_utc : d.hours_local) || []).find((x) => x.h === h)?.n || 0));
  const topHour = hours.indexOf(Math.max(...hours));
  const myOffset = -new Date().getTimezoneOffset() / 60;
  const dow = Array.from({ length: 7 }, (_, i) => Number((d.weekday_local || []).find((x) => x.dow === i + 1)?.n || 0));
  const live = d.live || {};
  const t = d.totals || {};

  return (
    <div class="analytics">
      <div class="row-btns">
        {[7, 30, 90].map((n) => <button class={`chip ${days === n ? 'on' : ''}`} onClick={() => setDays(n)}>{n} days</button>)}
        <span class="muted small grow right">Updates every minute</span>
      </div>

      <section class="card">
        <h3><span class="live-dot" /> Right now</h3>
        <div class="admin-tiles">
          <div class="stat-tile"><b>{live.practising_now}</b><small>practising now</small></div>
          <div class="stat-tile"><b>{live.questions_last_hour}</b><small>questions, last hour</small></div>
          <div class="stat-tile"><b>{live.attempts_today}</b><small>questions today</small></div>
          <div class="stat-tile"><b>{live.quizzes_today}</b><small>quizzes today</small></div>
          <div class="stat-tile"><b>{live.papers_today}</b><small>papers today</small></div>
          <div class="stat-tile"><b>{live.ai_checks_today}</b><small>AI checks today</small></div>
        </div>
      </section>

      <section class="card">
        <h3>Users</h3>
        <div class="admin-tiles">
          <div class="stat-tile"><b>{t.users}</b><small>accounts</small></div>
          <div class="stat-tile"><b>{t.users_confirmed}</b><small>confirmed email</small></div>
          <div class="stat-tile"><b>{t.onboarded}</b><small>finished setup</small></div>
          <div class="stat-tile"><b>{t.subscribers}</b><small>subscribers</small></div>
          <div class="stat-tile"><b>{t.credits_outstanding}</b><small>credits unspent</small></div>
        </div>
        <LineChart title="Active students and new sign-ups per day" labels={labels} series={[
          { key: 'active', label: 'Active students', color: 'var(--series-1)', values: daily.map((x) => x.active_users) },
          { key: 'signups', label: 'New sign-ups', color: 'var(--series-2)', values: daily.map((x) => x.signups) },
        ]} />
      </section>

      <section class="card">
        <h3>Money in and out</h3>
        <div class="admin-tiles">
          <div class="stat-tile"><b>{usd(sum(inflow))}</b><small>in (USD){Object.keys(otherIn).length ? ' + other' : ''}</small></div>
          <div class="stat-tile"><b>{usd(aiTotal)}</b><small>AI marking cost</small></div>
          <div class="stat-tile"><b>{usd(hostTotal)}</b><small>hosting</small></div>
          <div class="stat-tile"><b>{usd(sum(inflow) - aiTotal - hostTotal)}</b><small>net</small></div>
        </div>
        {Object.keys(otherIn).length > 0 && <p class="muted small">Also received: {Object.entries(otherIn).map(([c, v]) => `${v.toFixed(2)} ${c.toUpperCase()}`).join(', ')}.</p>}
        <LineChart title="Daily money in and out (USD)" unit="$" labels={labels} series={[
          { key: 'in', label: 'Money in', color: 'var(--series-1)', values: inflow },
          { key: 'out', label: 'Costs (AI + hosting)', color: 'var(--series-2)', values: outflow },
        ]} />
        <CostSettings s={d.settings} onSaved={load} />
      </section>

      <section class="card">
        <h3>Practice</h3>
        <BarChart title="Questions answered per day" labels={labels} values={daily.map((x) => x.attempts)} label="Questions" />
        <BarChart title="Hours of practice per day" labels={labels} values={daily.map((x) => Number(x.hours))} label="Hours" />
        <p class="muted small">{sum(daily.map((x) => x.quizzes))} quizzes and {sum(daily.map((x) => x.papers))} papers finished in {days} days.</p>
      </section>

      <section class="card">
        <h3>Theme of the day</h3>
        <p class="muted small">Most practised in the last 24 hours.</p>
        <ol class="rank">
          {(d.theme?.topics || []).map((x) => <li><b>{x.title}</b> <small class="muted">{subjectMeta(x.subject_code).name} · {x.n} questions</small></li>)}
          {(d.theme?.topics || []).length === 0 && <li class="muted">Nothing yet today.</li>}
        </ol>
        <div class="two-col">
          <div><h4 class="label">What students find hard</h4>
            <ul class="rank plain">{(d.theme?.struggles || []).map((x) => <li>{x.s} <small class="muted">{x.n}</small></li>)}</ul></div>
          <div><h4 class="label">Their goals</h4>
            <ul class="rank plain">{(d.theme?.goals || []).map((x) => <li>{GOAL_NAMES[x.goal] || x.goal} <small class="muted">{x.n}</small></li>)}</ul></div>
        </div>
      </section>

      <section class="card">
        <h3>When students practise</h3>
        <div class="row-btns">
          <button class={`chip ${hourMode === 'local' ? 'on' : ''}`} onClick={() => setHourMode('local')}>Their local time</button>
          <button class={`chip ${hourMode === 'utc' ? 'on' : ''}`} onClick={() => setHourMode('utc')}>UTC</button>
        </div>
        <BarChart title={`Questions by hour (${hourMode === 'utc' ? 'UTC' : "students' local time"})`} labels={hours.map((_, h) => `${h}:00`)} values={hours} label="Questions" />
        {Math.max(...hours) > 0 && (
          <p class="muted small">Busiest hour: {topHour}:00 {hourMode === 'utc' ? `UTC, which is ${(topHour + myOffset + 24) % 24}:00 your time` : 'in students\u2019 own time'}.</p>
        )}
        <BarChart title="Questions by weekday (local time)" labels={DOW} values={dow} label="Questions" h={150} />
      </section>

      <section class="card">
        <h3>Where students are</h3>
        <WorldMap zones={d.timezones || []} />
      </section>
    </div>
  );
}

function CostSettings({ s, onSaved }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ ...s });
  const [err, setErr] = useState(null);
  if (!open) return <button class="link-btn" onClick={() => setOpen(true)}>Change cost settings</button>;
  const save = async () => {
    setErr(null);
    try {
      for (const k of ['ai_price_in_per_m', 'ai_price_out_per_m', 'hosting_monthly_usd']) await admin.setCostSetting(k, Number(v[k]));
      setOpen(false); onSaved();
    } catch (e) { setErr(e); }
  };
  return (
    <div class="cost-settings">
      <label>AI input price per million tokens (USD)<input type="number" step="0.01" value={v.ai_price_in_per_m} onInput={(e) => setV({ ...v, ai_price_in_per_m: e.target.value })} /></label>
      <label>AI output price per million tokens (USD)<input type="number" step="0.01" value={v.ai_price_out_per_m} onInput={(e) => setV({ ...v, ai_price_out_per_m: e.target.value })} /></label>
      <label>Hosting per month (USD; Supabase Pro is 25)<input type="number" step="1" value={v.hosting_monthly_usd} onInput={(e) => setV({ ...v, hosting_monthly_usd: e.target.value })} /></label>
      <div class="row-btns"><Btn kind="secondary" onClick={save}>Save</Btn><button class="link-btn" onClick={() => setOpen(false)}>Cancel</button></div>
      {err && <p class="form-error small">{String(err.message || err)}</p>}
    </div>
  );
}

// Students placed by their device time zone (city level, approximate). Outline from world-atlas.
function WorldMap({ zones }) {
  const [shapes, setShapes] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [{ feature }, topo] = await Promise.all([
          import('topojson-client'),
          fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json').then((r) => r.json()),
        ]);
        if (alive) setShapes(feature(topo, topo.objects.countries).features);
      } catch (_) { if (alive) setShapes([]); }
    })();
    return () => { alive = false; };
  }, []);
  const MW = 640, MH = 320;
  const px = (lon) => ((lon + 180) / 360) * MW;
  const py = (lat) => ((90 - lat) / 180) * MH;
  const ring = (r) => r.map(([lo, la], i) => `${i ? 'L' : 'M'}${px(lo).toFixed(1)},${py(la).toFixed(1)}`).join('') + 'Z';
  const path = (g) => (g.type === 'Polygon' ? g.coordinates.map(ring).join('') : g.type === 'MultiPolygon' ? g.coordinates.flatMap((p) => p.map(ring)).join('') : '');
  const points = zones.map((z) => ({ ...z, geo: TZ[z.tz] })).filter((z) => z.geo);
  const unknown = zones.filter((z) => !TZ[z.tz]).reduce((a, z) => a + Number(z.n), 0);
  const byCountry = {};
  points.forEach((p) => { byCountry[p.geo[0]] = (byCountry[p.geo[0]] || 0) + Number(p.n); });
  const max = Math.max(1, ...points.map((p) => Number(p.n)));
  let names;
  try { names = new Intl.DisplayNames(undefined, { type: 'region' }); } catch (_) { names = { of: (c) => c }; }
  return (
    <>
      <div class="viz-wrap map">
        <svg viewBox={`0 0 ${MW} ${MH}`} role="img" aria-label="Map of students by time zone">
          {(shapes || []).map((f) => <path d={path(f.geometry)} class="map-land" />)}
          {points.map((p) => (
            <circle cx={px(p.geo[2])} cy={py(p.geo[1])} r={4 + 8 * Math.sqrt(Number(p.n) / max)} class="map-dot">
              <title>{p.tz.replace(/_/g, ' ')}: {p.n} student{Number(p.n) === 1 ? '' : 's'}</title>
            </circle>
          ))}
        </svg>
      </div>
      <ul class="rank plain">
        {Object.entries(byCountry).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c, n]) => <li>{names.of(c)} <small class="muted">{n}</small></li>)}
        {unknown > 0 && <li class="muted">Unknown location <small>{unknown}</small></li>}
      </ul>
      <p class="muted small">Placed by each student's device time zone, so locations are approximate.</p>
    </>
  );
}
