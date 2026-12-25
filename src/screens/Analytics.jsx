import { useEffect, useRef, useState } from 'preact/hooks';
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

// Students placed by their device time zone (city level, approximate). Interactive map: drag, scroll or
// pinch to zoom, clusters that split as you zoom in, and a button to fit everyone back in view.
function WorldMap({ zones }) {
  const el = useRef(null);
  const mapRef = useRef(null);
  const [failed, setFailed] = useState(false);
  let names;
  try { names = new Intl.DisplayNames(undefined, { type: 'region' }); } catch (_) { names = { of: (c) => c }; }
  const points = zones.map((z) => ({ ...z, n: Number(z.n), geo: TZ[z.tz] })).filter((z) => z.geo);
  const unknown = zones.filter((z) => !TZ[z.tz]).reduce((a, z) => a + Number(z.n), 0);
  const byCountry = {};
  points.forEach((p) => {
    if (!byCountry[p.geo[0]]) byCountry[p.geo[0]] = { n: 0, pts: [] };
    byCountry[p.geo[0]].n += p.n;
    byCountry[p.geo[0]].pts.push(p);
  });
  const city = (tz) => tz.split('/').pop().replace(/_/g, ' ');
  const key = points.map((p) => p.tz + p.n).join('|');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const L = (await import('leaflet')).default;
        await Promise.all([import('leaflet/dist/leaflet.css'), import('leaflet.markercluster/dist/MarkerCluster.css')]);
        window.L = L;
        await import('leaflet.markercluster');
        if (!alive || !el.current) return;
        if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; }
        const map = L.map(el.current, { worldCopyJump: true, minZoom: 1, maxZoom: 10, zoomSnap: 0.5 });
        mapRef.current = map;
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 10, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        const bubble = (n) => {
          const size = Math.round(26 + 18 * Math.min(1, Math.log10(n + 1) / 2));
          return L.divIcon({ html: '<span>' + n + '</span>', className: 'map-bubble', iconSize: [size, size] });
        };
        const group = L.markerClusterGroup({
          showCoverageOnHover: false, maxClusterRadius: 50, spiderfyOnMaxZoom: true,
          iconCreateFunction: (c) => bubble(c.getAllChildMarkers().reduce((a, m) => a + (m.options.n || 0), 0)),
        });
        points.forEach((p) => {
          const m = L.marker([p.geo[1], p.geo[2]], { icon: bubble(p.n), n: p.n, keyboard: true, title: city(p.tz) });
          m.bindTooltip(`${city(p.tz)}, ${names.of(p.geo[0])}: ${p.n} student${p.n === 1 ? '' : 's'}`, { direction: 'top' });
          group.addLayer(m);
        });
        map.addLayer(group);
        const fit = () => {
          if (!points.length) map.setView([20, 30], 1.5);
          else if (points.length === 1) map.setView([points[0].geo[1], points[0].geo[2]], 5);
          else map.fitBounds(L.latLngBounds(points.map((p) => [p.geo[1], p.geo[2]])), { padding: [40, 40], maxZoom: 6 });
        };
        const Fit = L.Control.extend({
          onAdd() {
            const b = L.DomUtil.create('button', 'map-fit');
            b.type = 'button';
            b.textContent = 'Fit to students';
            b.title = 'Zoom to show every student';
            L.DomEvent.on(b, 'click', (e) => { L.DomEvent.stop(e); fit(); });
            return b;
          },
        });
        new Fit({ position: 'topright' }).addTo(map);
        fit();
        setTimeout(() => map.invalidateSize(), 50);
      } catch (_) { if (alive) setFailed(true); }
    })();
    return () => { alive = false; if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; } };
  }, [key]);

  function zoomTo(code) {
    const map = mapRef.current;
    const L = window.L;
    const pts = (byCountry[code] && byCountry[code].pts) || [];
    if (!map || !L || !pts.length) return;
    if (pts.length === 1) map.setView([pts[0].geo[1], pts[0].geo[2]], 6);
    else map.fitBounds(L.latLngBounds(pts.map((p) => [p.geo[1], p.geo[2]])), { padding: [40, 40], maxZoom: 7 });
    if (el.current) el.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  return (
    <>
      {!failed && <div class="leaflet-box" ref={el} role="region" aria-label="Map of students by time zone" />}
      {failed && <p class="muted small">The map couldn't load. The list below shows the same numbers.</p>}
      <ul class="rank plain country-list">
        {Object.entries(byCountry).sort((a, b) => b[1].n - a[1].n).slice(0, 20).map(([c, v]) => (
          <li><button class="link-btn" onClick={() => zoomTo(c)}>{names.of(c)}</button> <small class="muted">{v.n}{v.pts.length > 1 ? ' · ' + v.pts.map((p) => `${city(p.tz)} ${p.n}`).join(', ') : ''}</small></li>
        ))}
        {unknown > 0 && <li class="muted">Unknown location <small>{unknown}</small></li>}
      </ul>
      <p class="muted small">Placed by each student's device time zone, so locations are approximate (a student in Lahore shows at Karachi). Tap a country to zoom to it.</p>
    </>
  );
}
