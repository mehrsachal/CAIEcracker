import { useEffect, useState } from 'preact/hooks';
import { isMinorNow, loadPapers, papersFor, resetTime, scanQuota, subjectMeta } from '../api.js';
import { showUpgrade } from '../marketing/pitch.js';
import { Bar, Btn, ErrorBox, Sheet, Spinner, Toggle, getPrefs, setPrefs } from '../ui.jsx';

export function Papers({ subject, stats, onStartPaper }) {
  const [papers, setPapers] = useState(null);
  const [error, setError] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [yearFilter, setYearFilter] = useState('all');
  const [comp, setComp] = useState(null);
  const [sess, setSess] = useState('all');
  const [shown, setShown] = useState(25);
  const [starting, setStarting] = useState(null);
  const [prefs, setP] = useState(getPrefs());
  const [quota, setQuota] = useState(null);
  useEffect(() => { setQuota(null); if (starting) scanQuota().then(setQuota).catch(() => setQuota(null)); }, [starting]);
  const pref = (patch) => setP(setPrefs(patch));
  const s = subjectMeta(subject);

  const load = () => { setPapers(null); setError(null); loadPapers(subject).then(setPapers).catch(setError); };
  useEffect(() => { setComp(null); load(); }, [subject]);

  if (error) return <div class="screen"><ErrorBox error={error} onRetry={load} /></div>;
  if (!papers) return <div class="screen"><Spinner label="Loading papers…" /></div>;

  const done = new Map();
  (stats?.recent || []).filter((r) => r.mode === 'paper').forEach((r) => {
    if (!done.has(r.paper_code)) done.set(r.paper_code, r);
  });
  const years = [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a);
  const list = papers.filter((p) => (showAll || p.ready_parts > 0) && (yearFilter === 'all' || p.year === Number(yearFilter)) && (comp == null || p.component === comp) && (sess === 'all' || p.session === sess));
  const readyCount = papers.filter((p) => p.ready_parts > 0).length;

  return (
    <div class="screen papers">
      <h2>{s.level === 'O' ? 'O Level ' : ''}{s.name} full papers</h2>
      <p class="muted small">{readyCount} papers ready to sit, newest first. Timed like the real exam.</p>
      <div class="chips">
        <button class={`chip ${comp == null ? 'on' : ''}`} onClick={() => setComp(null)}>All papers</button>
        {Object.entries(papersFor(subject, [], papers)).map(([c, label]) => (
          <button class={`chip ${comp === Number(c) ? 'on' : ''}`} onClick={() => setComp(Number(c))}>{label}</button>
        ))}
      </div>
      <div class="filters two">
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} aria-label="Year">
          <option value="all">All years</option>
          {years.map((y) => <option value={y}>{y}</option>)}
        </select>
        <select value={sess} onChange={(e) => setSess(e.target.value)} aria-label="Exam session">
          <option value="all">All sessions</option>
          <option value="m">Feb/March</option>
          <option value="s">May/June</option>
          <option value="w">Oct/Nov</option>
        </select>
      </div>
      <div class="filters">
        <label class="toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show papers still being added</label>
      </div>
      {list.length === 0 && <div class="card notice">No ready papers match. Tick “Show papers still being added” to see the full list.</div>}
      <ul class="paper-list">
        {list.slice(0, shown).map((p) => {
          const ready = p.ready_parts === p.parts && p.parts > 0;
          const partial = p.ready_parts > 0 && !ready;
          const last = done.get(p.paper_code) || done.get(p.cie_code);
          return (
            <li class="card paper">
              <div class="paper-head">
                <div>
                  <b>{p.cie_code}</b>
                  <small class="muted">{p.component_name ? `Paper ${p.component} · ${p.component_name}` : (papersFor(subject, [], papers)[p.component] || `Paper ${p.component}`)} · {p.session_label} {p.year} · {p.total_marks || '?'} marks{p.duration_min ? ` · ${Math.floor(p.duration_min / 60) ? `${Math.floor(p.duration_min / 60)} h ` : ''}${p.duration_min % 60 ? `${p.duration_min % 60} min` : ''}` : ''}</small>
                  {(subject !== '9709' && p.component === 3) && <small class="muted">Practical exam: practise the analysis questions.</small>}
                </div>
                {last && <span class="chip small ok">{Math.round((Number(last.marks_awarded) / Number(last.marks_max || 1)) * 100)}%</span>}
              </div>
              <Bar value={(p.ready_parts / Math.max(1, p.parts)) * 100} color={ready ? 'var(--green)' : 'var(--line-strong)'} />
              <div class="paper-foot">
                <small class="muted">{ready ? 'All questions ready' : partial ? `${p.ready_parts}/${p.parts} parts ready` : 'Being added'}</small>
                <Btn kind={ready ? 'primary' : 'secondary'} disabled={!p.ready_parts} onClick={() => setStarting(p)}>
                  {ready ? 'Sit paper' : partial ? 'Try ready parts' : 'Soon'}
                </Btn>
              </div>
            </li>
          );
        })}
      </ul>
      {list.length > shown && <Btn kind="secondary" class="block" onClick={() => setShown(shown + 25)}>Show more papers ({list.length - shown} left)</Btn>}
      <Sheet open={!!starting} onClose={() => setStarting(null)} title={starting ? `Sit ${starting.cie_code}` : ''}>
        {starting && <p class="muted small">{starting.total_marks || '?'} marks{starting.duration_min ? ` · ${starting.duration_min} minutes, timed` : ''}. You can leave and resume from Home.</p>}
        <div class="toggles">
          <Toggle on={prefs.instantPaper} onChange={(v) => pref({ instantPaper: v })} label="Instant marking"
            hint={prefs.instantPaper ? 'See the answer after each question' : 'Exam style: mark everything at the end'} />
          <Toggle on={prefs.ai} onChange={(v) => pref({ ai: v })} label="AI check" hint="Offer an AI check of written answers (uses credits)" />
        </div>
        {starting && quota && (() => {
          const left = Math.max(0, Number(quota.limit) - Number(quota.used));
          const need = Number(starting.ready_parts || starting.parts || 0);
          if (left >= need + 15) return null;
          return <p class={left < need ? 'form-error small' : 'small'} role="status">
            {left < need
              ? `This paper has ${need} questions and you have ${left} left today. More open at ${resetTime(quota.resets_at)} your time${isMinorNow() ? '' : ', and paid plans include more each day'}.`
              : `You have ${left} of today's ${quota.limit} questions left. This paper uses ${need}.`}
            {left < need && !isMinorNow() && <> <button class="link" onClick={() => showUpgrade('daily_limit')}>See plans</button></>}
          </p>;
        })()}
        <Btn class="block" disabled={!!(starting && quota && Math.max(0, quota.limit - quota.used) < Number(starting.ready_parts || starting.parts || 0))}
          onClick={() => { const p = starting; setStarting(null); onStartPaper(p, { instant: prefs.instantPaper, ai: prefs.ai }); }}>Start paper</Btn>
      </Sheet>
    </div>
  );
}
