// Admin › Engine: Supabase stats from SQL (C16), grade thresholds with CSV import (C5), exam dates (C7),
// badges (C1), nudge rules (C11) and warm-up cards (C14). Admin only; the server refuses anyone else.
import { useEffect, useState } from 'preact/hooks';
import { Btn, ErrorBox, Toggle } from '../ui.jsx';
import { SUPABASE_USAGE_URL, engineAdmin as A, seriesLabel } from '../api/engine.js';
import './engine.css';

const mb = (b) => (b == null ? '–' : `${(b / 1048576).toFixed(1)} MB`);
const SECTIONS = [['stats', 'Stats'], ['thresholds', 'Grade boundaries'], ['dates', 'Exam dates'], ['badges', 'Badges'], ['nudges', 'Tips'], ['drills', 'Warm-ups']];

export function AdminEngine() {
  const [sec, setSec] = useState('stats');
  return (
    <div class="eng-admin">
      <div class="chips">{SECTIONS.map(([id, l]) => <button class={`chip ${sec === id ? 'on' : ''}`} onClick={() => setSec(id)}>{l}</button>)}</div>
      {sec === 'stats' && <Stats />}
      {sec === 'thresholds' && <Thresholds />}
      {sec === 'dates' && <ExamDates />}
      {sec === 'badges' && <Badges />}
      {sec === 'nudges' && <Nudges />}
      {sec === 'drills' && <Drills />}
    </div>
  );
}

function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const reload = () => fn().then((d) => { setData(d); setErr(null); }).catch(setErr);
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [data, err, reload];
}

function Stats() {
  const [s, err, reload] = useLoad(() => A.stats(14));
  const [msg, setMsg] = useState(null);
  if (err) return <ErrorBox error={err} onRetry={reload} />;
  if (!s) return <p class="muted">Loading…</p>;
  const f0 = s.funnel?.[0]?.users || 0;
  return (
    <div>
      <section class="card">
        <h3>Database and files</h3>
        <p>Database: <b>{mb(s.database_bytes)}</b> of {mb(s.database_limit_bytes)} · Files: <b>{mb(s.storage_bytes)}</b> of {mb(s.storage_limit_bytes)}</p>
        <p>Active students: {s.active.day} today · {s.active.week} this week · {s.active.month} this month (of {s.students})</p>
        <p class="small muted">Function calls, bandwidth and log use are only on Supabase's own page: <a href={SUPABASE_USAGE_URL} target="_blank" rel="noopener noreferrer">open Supabase usage</a>.</p>
        <details><summary>Biggest tables</summary><ul class="small">{(s.tables || []).map((t) => <li>{t.table}: {Number(t.rows).toLocaleString()} rows · {mb(t.bytes)}</li>)}</ul></details>
      </section>
      <section class="card">
        <h3>First five minutes (last 14 days)</h3>
        <ul class="small">{(s.funnel || []).map((f) => <li>{f.step.replace(':', ' ')}: {f.users}{f0 ? ` (${Math.round((f.users / f0) * 100)}%)` : ''}</li>)}</ul>
      </section>
      <section class="card">
        <h3>Engine</h3>
        <p class="small">Tips: {s.nudges.shown} shown · {s.nudges.tapped} tapped · {s.nudges.dismissed} dismissed. Badges earned: {s.badges_earned}. Parent links on: {s.parent_links_active}.</p>
        <p class="small">Grade boundary rows: {s.thresholds} · Exam dates: {s.exam_dates} · Raw events: {s.events_raw}</p>
        <p class="small muted">Nightly job: {s.cron?.length ? s.cron.map((c) => `${c.job} ${c.schedule} (${c.last_status || 'not run yet'})`).join(', ') : 'pg_cron is not on; run it by hand below.'}
          {s.nightly_last?.at ? ` Last run ${new Date(s.nightly_last.at).toLocaleString()}.` : ''}</p>
        <Btn kind="secondary" onClick={async () => { setMsg('Running…'); try { await A.runNightly(); setMsg('Done'); reload(); } catch (e) { setMsg(e.message); } }}>Run nightly job now</Btn>
        {msg && <p class="small">{msg}</p>}
      </section>
    </div>
  );
}

const SERIES = [['m', 'Feb/March'], ['s', 'May/June'], ['w', 'Oct/Nov']];
const GRADES = ['A*', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];

function Thresholds() {
  const [subject, setSubject] = useState('');
  const [rows, err, reload] = useLoad(() => A.thresholds(subject || null), [subject]);
  const [row, setRow] = useState({ subject_code: '', year: '', series: 's', component: '', variant: '', grade: 'A', raw_mark: '', max_mark: '' });
  const [csv, setCsv] = useState('');
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setRow({ ...row, [k]: e.target.value });
  return (
    <div>
      <section class="card">
        <h3>Grade boundaries</h3>
        <p class="small muted">Enter Cambridge's published grade thresholds for each paper. Until a paper has them, students see "not enough data" instead of a grade.</p>
        <label>Subject filter<input value={subject} placeholder="e.g. 9702" onInput={(e) => setSubject(e.target.value.trim())} /></label>
        <ErrorBox error={err} />
        {rows && rows.length === 0 && <p class="muted small">No boundaries yet.</p>}
        {rows && rows.length > 0 && (
          <table class="small"><thead><tr><th>Paper</th><th>Grade</th><th>Mark</th><th /></tr></thead>
            <tbody>{rows.map((t) => (
              <tr><td>{t.subject_code} {seriesLabel(t.series)} {t.year} P{t.component}{t.variant ? `${t.variant}` : ''}</td><td>{t.grade}</td><td>{t.raw_mark}{t.max_mark ? `/${t.max_mark}` : ''}</td>
                <td><button class="link-btn" onClick={async () => { await A.deleteThreshold(t.id); reload(); }}>Delete</button></td></tr>
            ))}</tbody></table>
        )}
      </section>
      <section class="card">
        <h3>Add one</h3>
        <div class="form-grid">
          <input placeholder="Subject (9702)" value={row.subject_code} onInput={set('subject_code')} />
          <input placeholder="Year" value={row.year} onInput={set('year')} />
          <select value={row.series} onChange={set('series')}>{SERIES.map(([v, l]) => <option value={v}>{l}</option>)}</select>
          <input placeholder="Paper (component)" value={row.component} onInput={set('component')} />
          <input placeholder="Variant (blank = all)" value={row.variant} onInput={set('variant')} />
          <select value={row.grade} onChange={set('grade')}>{GRADES.map((g) => <option>{g}</option>)}</select>
          <input placeholder="Raw mark" value={row.raw_mark} onInput={set('raw_mark')} />
          <input placeholder="Out of (optional)" value={row.max_mark} onInput={set('max_mark')} />
        </div>
        <Btn onClick={async () => { setMsg(null); try { await A.saveThreshold(row); setMsg('Saved'); reload(); } catch (e) { setMsg(e.message); } }}>Save boundary</Btn>
      </section>
      <section class="card">
        <h3>Import CSV</h3>
        <p class="small muted">First row: subject,year,series,component,variant,grade,raw_mark,max_mark. Series can be m, s, w or Feb/March, May/June, Oct/Nov.</p>
        <textarea rows={6} value={csv} onInput={(e) => setCsv(e.target.value)} />
        <Btn kind="secondary" disabled={!csv.trim()} onClick={async () => {
          setMsg(null);
          try { const r = await A.importThresholds(csv); setMsg(`Imported ${r.imported}. ${r.errors.length ? `Problems: ${r.errors.map((x) => `line ${x.line}: ${x.error}`).join('; ')}` : ''}`); reload(); } catch (e) { setMsg(e.message); }
        }}>Import</Btn>
      </section>
      {msg && <p class="small">{msg}</p>}
    </div>
  );
}

function ExamDates() {
  const [rows, err, reload] = useLoad(() => A.examDates());
  const [row, setRow] = useState({ series: 's', year: '', subject_code: '', component: '', exam_date: '' });
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setRow({ ...row, [k]: e.target.value });
  return (
    <section class="card">
      <h3>Exam dates</h3>
      <p class="small muted">From Cambridge's timetable. A row with no subject is the first day of the series. Without dates, students see an approximate countdown.</p>
      <ErrorBox error={err} />
      <ul class="small">{(rows || []).map((d) => <li>{d.exam_date}: {seriesLabel(d.series)} {d.year} {d.subject_code || 'series start'}{d.component ? ` Paper ${d.component}` : ''} <button class="link-btn" onClick={async () => { await A.deleteExamDate(d.id); reload(); }}>Delete</button></li>)}</ul>
      <div class="form-grid">
        <select value={row.series} onChange={set('series')}>{SERIES.map(([v, l]) => <option value={v}>{l}</option>)}</select>
        <input placeholder="Year" value={row.year} onInput={set('year')} />
        <input placeholder="Subject (blank = series)" value={row.subject_code} onInput={set('subject_code')} />
        <input placeholder="Paper (optional)" value={row.component} onInput={set('component')} />
        <input type="date" value={row.exam_date} onInput={set('exam_date')} />
      </div>
      <Btn onClick={async () => { setMsg(null); try { await A.saveExamDate(row); setMsg('Saved'); reload(); } catch (e) { setMsg(e.message); } }}>Save date</Btn>
      {msg && <p class="small">{msg}</p>}
    </section>
  );
}

function Badges() {
  const [d, err, reload] = useLoad(() => A.badges());
  const [msg, setMsg] = useState(null);
  if (err) return <ErrorBox error={err} onRetry={reload} />;
  if (!d) return <p class="muted">Loading…</p>;
  const save = async (b) => { setMsg(null); try { await A.saveBadge(b); setMsg(`Saved ${b.name}`); reload(); } catch (e) { setMsg(e.message); } };
  return (
    <section class="card">
      <h3>Badges</h3>
      <p class="small muted">Badges replace XP. Each has a rule: a measure and a target. Changes apply from the next check (after a quiz, on Home, and nightly).</p>
      {msg && <p class="small">{msg}</p>}
      {d.badges.map((b) => <BadgeRow b={b} metrics={d.metrics} onSave={save} />)}
      <BadgeRow b={{ id: '', name: '', description: '', icon: '🏅', category: 'practice', criteria: { metric: 'parts', gte: 10 }, sort: 100, active: true }} metrics={d.metrics} onSave={save} isNew />
    </section>
  );
}

function BadgeRow({ b, metrics, onSave, isNew = false }) {
  const [v, setV] = useState(b);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <details class="eng-admin-row" open={isNew ? undefined : false}>
      <summary>{isNew ? 'Add a badge' : `${b.icon} ${b.name} · ${b.criteria.metric} ≥ ${b.criteria.gte}${b.active ? '' : ' (off)'} · earned by ${b.earned_by}`}</summary>
      <div class="form-grid">
        {isNew && <input placeholder="id (letters and _)" value={v.id} onInput={set('id')} />}
        <input placeholder="Name" value={v.name} onInput={set('name')} />
        <input placeholder="Icon" value={v.icon} onInput={set('icon')} />
        <input placeholder="Rule in one sentence" value={v.description} onInput={set('description')} />
        <select value={v.criteria.metric} onChange={(e) => setV({ ...v, criteria: { ...v.criteria, metric: e.target.value } })}>{metrics.map((m) => <option>{m}</option>)}</select>
        <input type="number" min="1" value={v.criteria.gte} onInput={(e) => setV({ ...v, criteria: { ...v.criteria, gte: Number(e.target.value) } })} />
        <select value={v.category} onChange={set('category')}>{['start', 'streak', 'practice', 'papers', 'mastery', 'checked', 'drills', 'time'].map((c) => <option>{c}</option>)}</select>
        <input type="number" value={v.sort} onInput={(e) => setV({ ...v, sort: Number(e.target.value) })} />
      </div>
      <Toggle on={v.active} label="On" onChange={(on) => setV({ ...v, active: on })} />
      <Btn kind="secondary" onClick={() => onSave(v)}>Save</Btn>
    </details>
  );
}

function Nudges() {
  const [rows, err, reload] = useLoad(() => A.nudgeRules());
  const [msg, setMsg] = useState(null);
  if (err) return <ErrorBox error={err} onRetry={reload} />;
  return (
    <section class="card">
      <h3>Tips on Home</h3>
      <p class="small muted">Fixed rules. At most one tip a day, never in a quiz, nothing on a student's first day, and a dismissed kind rests 7 days. Words in braces are filled in, like {'{streak}'}.</p>
      {msg && <p class="small">{msg}</p>}
      {(rows || []).map((r) => <NudgeRow r={r} onSave={async (x) => { setMsg(null); try { await A.saveNudgeRule(x); setMsg('Saved'); reload(); } catch (e) { setMsg(e.message); } }} />)}
    </section>
  );
}

function NudgeRow({ r, onSave }) {
  const [v, setV] = useState(r);
  return (
    <details class="eng-admin-row">
      <summary>{r.id}{r.active ? '' : ' (off)'} · shown {r.shown_30d}, tapped {r.tapped_30d}, dismissed {r.dismissed_30d} in 30 days</summary>
      <label>Message<input value={v.message} onInput={(e) => setV({ ...v, message: e.target.value })} /></label>
      <label>Button<input value={v.action_label} onInput={(e) => setV({ ...v, action_label: e.target.value })} /></label>
      <label>Order<input type="number" value={v.priority} onInput={(e) => setV({ ...v, priority: Number(e.target.value) })} /></label>
      <Toggle on={v.active} label="On" onChange={(on) => setV({ ...v, active: on })} />
      <Btn kind="secondary" onClick={() => onSave({ id: v.id, message: v.message, action_label: v.action_label, priority: v.priority, active: v.active })}>Save</Btn>
    </details>
  );
}

function Drills() {
  const [subject, setSubject] = useState('9702');
  const [rows, err, reload] = useLoad(() => A.drillCards(subject || null), [subject]);
  const [card, setCard] = useState({ deck: 'formulas', prompt: '', answer: '', wrong: '' });
  const [msg, setMsg] = useState(null);
  return (
    <section class="card">
      <h3>Warm-up cards</h3>
      <label>Subject<input value={subject} onInput={(e) => setSubject(e.target.value.trim())} /></label>
      <ErrorBox error={err} />
      <ul class="small">{(rows || []).map((c) => (
        <li>{c.active ? '' : '(off) '}<b>{c.prompt}</b> → {c.answer} <span class="muted">({c.wrong.join(' / ')})</span>{' '}
          <button class="link-btn" onClick={async () => { await A.saveDrillCard({ id: c.id, active: !c.active }); reload(); }}>{c.active ? 'Turn off' : 'Turn on'}</button></li>
      ))}</ul>
      <div class="form-grid">
        <select value={card.deck} onChange={(e) => setCard({ ...card, deck: e.target.value })}>{['formulas', 'units', 'tests', 'identities', 'facts'].map((d) => <option>{d}</option>)}</select>
        <input placeholder="Prompt" value={card.prompt} onInput={(e) => setCard({ ...card, prompt: e.target.value })} />
        <input placeholder="Right answer" value={card.answer} onInput={(e) => setCard({ ...card, answer: e.target.value })} />
        <input placeholder="Wrong answers, separated by |" value={card.wrong} onInput={(e) => setCard({ ...card, wrong: e.target.value })} />
      </div>
      <Btn onClick={async () => {
        setMsg(null);
        try { await A.saveDrillCard({ subject_code: subject, deck: card.deck, prompt: card.prompt, answer: card.answer, wrong: card.wrong.split('|').map((x) => x.trim()).filter(Boolean) }); setMsg('Added'); reload(); } catch (e) { setMsg(e.message); }
      }}>Add card</Btn>
      {msg && <p class="small">{msg}</p>}
    </section>
  );
}
