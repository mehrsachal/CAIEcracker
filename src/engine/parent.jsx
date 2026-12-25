// The read-only weekly report a student shares with a parent (C15). Opens without signing in; the link's
// token is the key and the student can turn it off at any time.
import { useEffect, useState } from 'preact/hooks';
import { subjectMeta } from '../api.js';
import { fmtDate, loadParentReport } from '../api/engine.js';
import './engine.css';

export function ParentReportPage({ token }) {
  const [r, setR] = useState(null);
  const [state, setState] = useState('loading');
  useEffect(() => {
    loadParentReport(token).then((d) => { if (d?.status === 'ok') { setR(d.report); setState('ok'); } else setState('gone'); }).catch(() => setState('error'));
  }, [token]);
  if (state === 'loading') return <div class="screen"><p class="muted">Loading the report…</p></div>;
  if (state !== 'ok') {
    return <div class="screen"><h2>This report isn't available</h2><p class="muted">The link may have been turned off or it has expired. Ask for a new one.</p></div>;
  }
  const maxMin = Math.max(1, ...(r.days || []).map((d) => d.minutes));
  return (
    <div class="screen eng-parent">
      <p class="muted small">CAIE Cracker · weekly report</p>
      <h1>{r.name}'s week</h1>
      <p class="muted small">{fmtDate(r.from)} to {fmtDate(r.to)}</p>
      <div class="stat-row">
        <div class="stat-tile"><b>{r.minutes} min</b><small>studied{r.prev_minutes ? ` (last week ${r.prev_minutes})` : ''}</small></div>
        <div class="stat-tile"><b>{r.parts}</b><small>question parts</small></div>
        <div class="stat-tile"><b>{r.streak}</b><small>day streak</small></div>
      </div>
      <section class="card">
        <h3>Each day</h3>
        <ul class="eng-list">
          {(r.days || []).map((d) => (
            <li class="eng-row"><span style={{ width: '90px' }}>{fmtDate(d.day, { weekday: 'short', day: 'numeric' })}</span>
              <span class="bar" style={{ flex: 1 }}><span class="bar-fill" style={{ width: `${(d.minutes / maxMin) * 100}%` }} /></span>
              <small>{d.minutes} min</small></li>
          ))}
        </ul>
      </section>
      {r.checked_accuracy != null && <section class="card"><p>Marks on checked answers this week: <b>{r.checked_accuracy}%</b></p></section>}
      {r.improved?.length > 0 && (
        <section class="card"><h3>Got better at</h3><ul>{r.improved.map((x) => <li>{x.label} (best {x.best_pct}%)</li>)}</ul></section>
      )}
      {r.badges?.length > 0 && <section class="card"><h3>New badges</h3><p>{r.badges.map((b) => `${b.icon} ${b.name}`).join(' · ')}</p></section>}
      {r.predicted?.length > 0 && (
        <section class="card"><h3>Predicted grades</h3><ul>{r.predicted.map((p) => <li>{subjectMeta(p.subject).name}: {p.grade}</li>)}</ul>
          <p class="muted small">From timed past papers marked against that paper's grade boundaries. A guide, not a promise.</p></section>
      )}
    </div>
  );
}
