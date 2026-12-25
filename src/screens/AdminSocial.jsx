// Admin › Moderation: student-added schools (approve, rename, merge, hide), reports, and the school import
// from the OpenStreetMap seed script's CSV (scripts/schools/fetch-osm-schools.mjs).
import { useEffect, useState } from 'preact/hooks';
import { adminSocial, parseSchoolCsv } from '../api/social.js';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';

const REASON = { rude_name: 'Rude name', fake_profile: 'Fake profile', pretending: 'Pretending', unsafe: 'Unsafe', spam: 'Spam', wrong_school: 'Wrong school name', other: 'Other' };

export function AdminSocial() {
  const [q, setQ] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [imp, setImp] = useState(null);
  const [rename, setRename] = useState({});
  const load = () => { setErr(null); adminSocial.queue().then(setQ).catch(setErr); };
  useEffect(load, []);
  const act = async (fn) => { setBusy(true); setErr(null); try { setQ(await fn()); } catch (e) { setErr(e); } setBusy(false); };
  async function importFile(text) {
    const rows = parseSchoolCsv(text);
    if (!rows.length) { setImp({ error: 'No rows found. Expected columns: osm_id,name,city,country' }); return; }
    setBusy(true);
    const tot = { added: 0, updated: 0, skipped: 0, rows: rows.length };
    try {
      for (let i = 0; i < rows.length; i += 2000) {
        const r = await adminSocial.importSchools(rows.slice(i, i + 2000));
        tot.added += r.added; tot.updated += r.updated; tot.skipped += r.skipped;
        setImp({ ...tot, progress: Math.min(rows.length, i + 2000) });
      }
      setImp(tot); load();
    } catch (e) { setImp({ ...tot, error: e.message }); }
    setBusy(false);
  }
  if (!q) return err ? <ErrorBox error={err} onRetry={load} /> : <Spinner />;
  return (
    <div class="admin-social">
      <section class="card">
        <h3>Schools</h3>
        <p class="small">{q.counts.schools} schools · {q.counts.student_added} added by students · {q.counts.open_reports} open reports</p>
        <p class="small muted">{Object.entries(q.counts.by_country || {}).map(([c, n]) => `${c} ${n}`).join(' · ') || 'No schools yet. Import the list below.'}</p>
      </section>
      <section class="card">
        <h3>New schools to check ({q.schools.length})</h3>
        {!q.schools.length && <p class="muted">Nothing waiting.</p>}
        {q.schools.map((s) => (
          <div class="admin-row" style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}>
            <b>{s.name}</b> <span class="muted small">{s.city} · {s.country} · {s.students} students · added by {s.added_by || 'someone'}</span>
            {s.similar.length > 0 && <div class="small">Looks like: {s.similar.map((o) => (
              <Btn kind="secondary" disabled={busy} onClick={() => act(() => adminSocial.schoolAction(s.id, 'merge', o.id))}>Merge into {o.name}{o.city ? `, ${o.city}` : ''}</Btn>))}</div>}
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
              <Btn disabled={busy} onClick={() => act(() => adminSocial.schoolAction(s.id, 'approve'))}>Approve</Btn>
              <input placeholder="Better name" value={rename[s.id] || ''} onInput={(e) => setRename({ ...rename, [s.id]: e.target.value })} />
              <Btn kind="secondary" disabled={busy || !(rename[s.id] || '').trim()} onClick={() => act(() => adminSocial.schoolAction(s.id, 'rename', null, rename[s.id]))}>Rename</Btn>
              <Btn kind="ghost" disabled={busy} onClick={() => act(() => adminSocial.schoolAction(s.id, 'hide'))}>Remove</Btn>
            </div>
          </div>
        ))}
      </section>
      <section class="card">
        <h3>Reports ({q.reports.length})</h3>
        {!q.reports.length && <p class="muted">No open reports.</p>}
        {q.reports.map((r) => (
          <div class="admin-row" style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}>
            <b>{REASON[r.reason] || r.reason}</b> <span class="muted small">from {r.context} · by {r.reporter || 'a student'} · {r.reports_on_target} open on this · {new Date(r.created_at).toLocaleString()}</span>
            <div class="small">{r.target_user ? `@${r.target?.username || '(no username)'} · ${r.target?.name || ''}${r.target?.city ? ` · city: ${r.target.city}` : ''}${r.target?.discord ? ` · Discord: ${r.target.discord}` : ''}`
              : `School: ${r.target?.name}${r.target?.city ? `, ${r.target.city}` : ''}`}</div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
              <Btn kind="secondary" disabled={busy} onClick={() => act(() => adminSocial.reportAction(r.id, 'dismiss'))}>Dismiss</Btn>
              {r.target_user && <Btn disabled={busy} onClick={() => act(() => adminSocial.reportAction(r.id, 'clear_username'))}>Clear username</Btn>}
              {r.target_user && <Btn disabled={busy} onClick={() => act(() => adminSocial.reportAction(r.id, 'clear_details'))}>Clear city and Discord</Btn>}
              {!r.target_user && <Btn disabled={busy} onClick={() => act(() => adminSocial.reportAction(r.id, 'block_school'))}>Remove school</Btn>}
            </div>
          </div>
        ))}
      </section>
      <section class="card">
        <h3>Import schools (CSV)</h3>
        <p class="small muted">Columns: osm_id,name,city,country. Make the file with scripts/schools/fetch-osm-schools.mjs (free, data © OpenStreetMap contributors). Rows with the same osm_id update in place, so importing twice is safe.</p>
        <input type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => { const f = e.target.files?.[0]; if (f) importFile(await f.text()); }} />
        {imp && <p class={imp.error ? 'form-err' : 'form-ok'}>{imp.error || ''} {imp.rows ? `${imp.progress || imp.rows} of ${imp.rows} rows: ${imp.added} added, ${imp.updated} updated, ${imp.skipped} skipped.` : ''}</p>}
      </section>
      {err && <ErrorBox error={err} />}
    </div>
  );
}
