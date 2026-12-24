import { useEffect, useState } from 'preact/hooks';
import { SUBJECTS, loadPapers } from '../api.js';
import { Bar, Btn, ErrorBox, Spinner } from '../ui.jsx';

export function Papers({ subject, stats, onStartPaper }) {
  const [papers, setPapers] = useState(null);
  const [error, setError] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [yearFilter, setYearFilter] = useState('all');
  const s = SUBJECTS.find((x) => x.code === subject);

  const load = () => { setPapers(null); setError(null); loadPapers(subject).then(setPapers).catch(setError); };
  useEffect(load, [subject]);

  if (error) return <div class="screen"><ErrorBox error={error} onRetry={load} /></div>;
  if (!papers) return <div class="screen"><Spinner label="Loading papers…" /></div>;

  const done = new Map();
  (stats?.recent || []).filter((r) => r.mode === 'paper').forEach((r) => {
    if (!done.has(r.paper_code)) done.set(r.paper_code, r);
  });
  const years = [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a);
  const list = papers.filter((p) => (showAll || p.ready_parts > 0) && (yearFilter === 'all' || p.year === Number(yearFilter)));
  const readyCount = papers.filter((p) => p.ready_parts > 0).length;

  return (
    <div class="screen papers">
      <h2>{s.name} full papers</h2>
      <p class="muted small">{readyCount} of {papers.length} papers ready to sit (2026 back to 2018). Timed at 1.25 minutes per mark.</p>
      <div class="filters">
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} aria-label="Year">
          <option value="all">All years</option>
          {years.map((y) => <option value={y}>{y}</option>)}
        </select>
        <label class="toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show papers still being added</label>
      </div>
      {list.length === 0 && <div class="card notice">No ready papers match. Tick “Show papers still being added” to see the full list.</div>}
      <ul class="paper-list">
        {list.map((p) => {
          const ready = p.ready_parts === p.parts && p.parts > 0;
          const partial = p.ready_parts > 0 && !ready;
          const last = done.get(p.paper_code) || done.get(p.cie_code);
          return (
            <li class="card paper">
              <div class="paper-head">
                <div>
                  <b>{p.cie_code}</b>
                  <small class="muted">Paper {p.component} · {p.session_label} {p.year} · {p.total_marks || '?'} marks</small>
                </div>
                {last && <span class="chip small ok">{Math.round((Number(last.marks_awarded) / Number(last.marks_max || 1)) * 100)}%</span>}
              </div>
              <Bar value={(p.ready_parts / Math.max(1, p.parts)) * 100} color={ready ? 'var(--green)' : 'var(--line-strong)'} />
              <div class="paper-foot">
                <small class="muted">{ready ? 'All questions ready' : partial ? `${p.ready_parts}/${p.parts} parts ready` : 'Being added'}</small>
                <Btn kind={ready ? 'primary' : 'secondary'} disabled={!p.ready_parts} onClick={() => onStartPaper(p)}>
                  {ready ? 'Sit paper' : partial ? 'Try ready parts' : 'Soon'}
                </Btn>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
