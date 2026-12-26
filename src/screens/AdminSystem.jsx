// Admin › System: the architecture as a live status map (ledger row 53). Admin-only lazy chunk.
// A live check runs when the page opens; the scheduled check runs every 10 minutes in Supabase.
import { useEffect, useState } from 'preact/hooks';
import { sb } from '../api.js';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';

// The parts, where they sit on the map (column, row) and what each depends on.
const PARTS = [
  { id: 'main_site', name: 'Main site', col: 0, row: 0, uses: ['sign_in', 'database', 'storage'] },
  { id: 'app_site', name: 'App site', col: 0, row: 1, uses: ['sign_in', 'database', 'storage', 'realtime'] },
  { id: 'android', name: 'Android download', col: 0, row: 2, uses: ['main_site'] },
  { id: 'sign_in', name: 'Sign-in', col: 1, row: 0, uses: ['database', 'email', 'bot_check', 'signup_guard', 'phone'] },
  { id: 'database', name: 'Database', col: 1, row: 1, uses: [] },
  { id: 'storage', name: 'Storage (papers)', col: 1, row: 2, uses: ['database'] },
  { id: 'realtime', name: 'Realtime (arena)', col: 1, row: 3, uses: ['database'] },
  { id: 'ai', name: 'AI marking and support', col: 2, row: 0, uses: ['database'] },
  { id: 'stripe', name: 'Stripe', col: 2, row: 1, uses: [] },
  { id: 'safepay', name: 'Safepay', col: 2, row: 2, uses: [] },
  { id: 'email', name: 'Email', col: 2, row: 3, uses: [] },
  { id: 'bot_check', name: 'Bot check (Turnstile)', col: 3, row: 0, uses: [] },
  { id: 'signup_guard', name: 'Throwaway email block', col: 3, row: 1, uses: ['database'] },
  { id: 'phone', name: 'Phone codes (SMS)', col: 3, row: 2, uses: [] },
];
const WORD = { ok: 'Working', slow: 'Slow', down: 'Down', not_set: 'Not set up', unknown: 'No recent check' };
// Sign-up parts are switches, not probes: "Working" means switched on and seen working.
const ago = (t) => { if (!t) return 'never'; const m = Math.round((Date.now() - new Date(t).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const pct = (v) => (v == null ? '–' : `${v}%`);

function Map({ svc }) {
  const W = 180, H = 54, GX = 70, GY = 18;
  const pos = (p) => ({ x: 10 + p.col * (W + GX), y: 10 + p.row * (H + GY) });
  const byId = Object.fromEntries(PARTS.map((p) => [p.id, p]));
  return (
    <svg class="sys-map" viewBox={`0 0 ${20 + 4 * W + 3 * GX} ${20 + 4 * H + 3 * GY}`} role="img" aria-label="How the parts of CAIE Cracker depend on each other, with each part's state">
      {PARTS.flatMap((p) => p.uses.map((u) => {
        const a = pos(p), b = pos(byId[u]);
        const x1 = a.x + (b.x > a.x ? W : b.x < a.x ? 0 : W / 2), y1 = a.y + (b.x === a.x ? (b.y > a.y ? H : 0) : H / 2);
        const x2 = b.x + (b.x > a.x ? 0 : b.x < a.x ? W : W / 2), y2 = b.y + (b.x === a.x ? (b.y > a.y ? 0 : H) : H / 2);
        return <line x1={x1} y1={y1} x2={x2} y2={y2} class="sys-line" />;
      }))}
      {PARTS.map((p) => {
        const s = svc[p.id] || { level: 'unknown' }, { x, y } = pos(p);
        return (
          <g class={`sys-box s-${s.level}`}>
            <rect x={x} y={y} width={W} height={H} rx="10" />
            <text x={x + 10} y={y + 22} class="sys-name">{p.name}</text>
            <text x={x + 10} y={y + 42} class="sys-word">{WORD[s.level] || s.level}{s.up_24h != null ? ` · ${s.up_24h}% today` : ''}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function AdminSystem() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { const { data, error } = await sb.rpc('admin_status'); if (error) throw new Error(error.message); setD(data); };
  const checkNow = async () => {
    setBusy(true); setErr(null);
    try { await sb.functions.invoke('status-check', { body: {} }); } catch (_) { /* the map still shows the last checks */ }
    try { await load(); } catch (e) { setErr(e); }
    setBusy(false);
  };
  useEffect(() => { checkNow(); }, []);
  if (err && !d) return <ErrorBox error={err} onRetry={checkNow} />;
  if (!d) return <Spinner label="Checking every part…" />;
  const svc = d.services || {};
  const stale = !d.last_round || Date.now() - new Date(d.last_round).getTime() > 25 * 60000;
  const down = PARTS.filter((p) => svc[p.id]?.level === 'down');
  return (
    <div class="system">
      <section class="card">
        <h3>{down.length ? `${down.length} part${down.length > 1 ? 's are' : ' is'} down: ${down.map((p) => p.name).join(', ')}` : 'Every part that is set up is working'}</h3>
        {stale && <p class="pl-warn amber">The 10-minute check hasn't run since {ago(d.last_round)}. If Supabase itself is down, nothing can be recorded, so treat that time as an outage until it runs again.</p>}
        <Map svc={svc} />
        <Btn kind="secondary" onClick={checkNow} disabled={busy}>{busy ? 'Checking…' : 'Check again now'}</Btn>
      </section>
      <section class="card">
        <h3>Each part</h3>
        <ul class="sys-list">
          {PARTS.map((p) => {
            const s = svc[p.id] || { level: 'unknown' };
            return (
              <li class={`s-${s.level}`}>
                <div><b>{p.name}</b> <span class="sys-tag">{WORD[s.level] || s.level}</span></div>
                {s.level === 'not_set' ? <small class="muted">Not set up yet, so it isn't checked.</small> : (
                  <small class="muted">Up {pct(s.up_24h)} today · {pct(s.up_7d)} 7 days · {pct(s.up_30d)} 30 days · {s.ms_24h != null ? `${s.ms_24h} ms` : '–'} · checked {ago(s.checked_at)}
                    {s.last_issue ? ` · last issue ${ago(s.last_issue.started_at)}${s.last_issue.ended_at ? '' : ' (still on)'}` : ''}</small>
                )}
                {p.uses.length > 0 && <small class="muted">Needs {p.uses.map((u) => PARTS.find((x) => x.id === u)?.name).join(', ')}</small>}
              </li>
            );
          })}
        </ul>
      </section>
      <section class="card">
        <h3>Issue log</h3>
        {(d.issues || []).length === 0 ? <p class="muted small">No issues recorded.</p> : (
          <ul class="admin-list small">
            {d.issues.map((i) => (
              <li><div><b>{PARTS.find((p) => p.id === i.service)?.name || i.service}</b> · {i.detail || 'down'}<br />
                <small class="muted">{new Date(i.started_at).toLocaleString()} {i.ended_at ? `to ${new Date(i.ended_at).toLocaleString()}` : '· still on'}</small></div></li>
            ))}
          </ul>
        )}
        <p class="muted tiny">Checks keep 3 days of detail and 120 days of daily totals. Alerts show here only.</p>
      </section>
    </div>
  );
}
