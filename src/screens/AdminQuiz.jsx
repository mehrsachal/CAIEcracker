// Admin > Quiz: AI help and re-check settings, the mark report queue (B5), syllabus tags (B12) and help answers.
import { useEffect, useState } from 'preact/hooks';
import { admin } from '../api.js';
import { Btn, ErrorBox, Spinner, Toggle } from '../ui.jsx';

const REASON = { mark_too_low: 'Deserved more marks', mark_too_high: 'Got marks not earned', misread: 'Writing read wrong', mark_scheme_wrong: 'Mark scheme looks wrong', question_problem: 'Problem with the question', other: 'Something else' };
const NUM = [
  ['ai_help_cost', 'Credits for a new AI help answer (saved answers are free)'],
  ['ai_help_daily_limit', 'AI help requests per student a day'],
  ['ai_help_global_daily', 'New AI help answers a day, everyone together'],
  ['ai_recheck_tries', 'Re-check attempts per AI check (a failed attempt frees a retry)'],
  ['report_daily_limit', 'Mark reports per student a day'],
];

function Settings() {
  const [o, setO] = useState(null);
  const [err, setErr] = useState(null);
  const [draft, setDraft] = useState({});
  const load = async () => { try { setO(await admin.quizOverview()); } catch (e) { setErr(e); } };
  useEffect(() => { load(); }, []);
  if (err) return <ErrorBox error={err} onRetry={load} />;
  if (!o) return <Spinner label="Loading" />;
  const st = o.settings || {};
  const save = async (k, v) => { setErr(null); try { setO(await admin.setQuizSetting(k, v)); setDraft((d) => ({ ...d, [k]: undefined })); } catch (e) { setErr(e); } };
  return (
    <div class="card">
      <h3>AI help and re-checks</h3>
      <p class="muted small">Today: {o.help_today?.requests || 0} help requests ({o.help_today?.generated || 0} new, {o.help_today?.cached || 0} from saved answers). Saved answers: {o.cache_size}. Re-checks in 7 days: {o.rechecks_7d}. Open reports: {o.open_reports}.</p>
      <Toggle on={st.ai_help_enabled !== false} onChange={(v) => save('ai_help_enabled', v)} label="AI help for students" hint="Explain like I'm exhausted, and Ask about this question" />
      {NUM.map(([k, label]) => (
        <div class="setting-row">
          <label>{label}</label>
          <input type="number" min="0" value={draft[k] ?? st[k] ?? ''} onInput={(e) => setDraft({ ...draft, [k]: e.target.value })} />
          <Btn kind="secondary" disabled={draft[k] == null || draft[k] === ''} onClick={() => save(k, Number(draft[k]))}>Save</Btn>
        </div>
      ))}
      {[['ai_help_effort', 'AI help thinking effort'], ['ai_recheck_effort', 'Re-check thinking effort']].map(([k, label]) => (
        <div class="setting-row">
          <label>{label}</label>
          <select value={st[k] || 'low'} onChange={(e) => save(k, e.target.value)}>{['low', 'medium', 'high'].map((x) => <option value={x}>{x}</option>)}</select>
        </div>
      ))}
    </div>
  );
}

function Reports() {
  const [status, setStatus] = useState('open');
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const load = async () => { setErr(null); try { setRows(await admin.markReports(status)); } catch (e) { setErr(e); } };
  useEffect(() => { load(); }, [status]);
  const act = async (id, st, refund) => { try { await admin.resolveMarkReport(id, st, refund); load(); } catch (e) { setErr(e); } };
  return (
    <div class="card">
      <h3>Mark reports</h3>
      <div class="chips">{['open', 'upheld', 'rejected'].map((s) => <button class={`chip small ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>{s}</button>)}</div>
      <ErrorBox error={err} />
      {!rows ? <Spinner label="Loading" /> : !rows.length ? <p class="muted">Nothing here.</p> : (
        <ul class="admin-list reports">
          {rows.map((r) => (
            <li>
              <p><b>{r.code || r.past_question_id}</b> · {REASON[r.reason] || r.reason} · {r.who || 'student'} · {new Date(r.created_at).toLocaleString()}</p>
              {r.check_id && <p class="small">AI mark {r.marks_awarded}/{r.marks_max} · paid {r.credits} credit{r.credits === 1 ? '' : 's'}{r.recheck ? ` · re-check gave ${r.recheck.marks_awarded}` : ''}</p>}
              {r.answer_text && <details><summary>Answer</summary><pre class="readback-text">{r.answer_text}</pre></details>}
              {r.transcription && <details><summary>Read from photo</summary><pre class="readback-text">{r.transcription}</pre></details>}
              {r.result?.points?.length > 0 && <details><summary>Marking</summary><ul>{r.result.points.map((p) => <li>{p.mark} {p.awarded ? '✓' : p.vague ? '½' : '–'} {p.point}: {p.comment}</li>)}</ul></details>}
              {r.status === 'open' ? (
                <div class="row-btns">
                  {r.check_id && <Btn kind="secondary" onClick={() => act(r.id, 'upheld', true)}>Upheld, refund</Btn>}
                  <Btn kind="secondary" onClick={() => act(r.id, 'upheld', false)}>Upheld</Btn>
                  <Btn kind="ghost" onClick={() => act(r.id, 'rejected', false)}>Rejected</Btn>
                </div>
              ) : <p class="muted small">{r.status}{r.refunded ? ` · refunded ${r.refunded}` : ''} <button class="quiet-link" onClick={() => act(r.id, 'open', false)}>Reopen</button></p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Syllabus() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState({ scope: 'code', topic: '', code: '', status: 'retired', note: '' });
  const load = async () => { setErr(null); try { setRows(await admin.syllabusTags()); } catch (e) { setErr(e); } };
  useEffect(() => { load(); }, []);
  async function add() {
    setErr(null);
    try {
      await admin.setSyllabusTag({ topicId: form.scope === 'topic' ? Number(form.topic) : null, code: form.scope === 'code' ? form.code.trim() : null, status: form.status, note: form.note.trim() || null });
      setForm({ ...form, topic: '', code: '', note: '' });
      load();
    } catch (e) { setErr(e); }
  }
  return (
    <div class="card">
      <h3>Syllabus status</h3>
      <p class="muted small">Retired parts are left out of quizzes (full papers keep them, with a badge). Changed parts show a small badge. A part tag beats its topic's tag; no tag means valid.</p>
      <div class="chips">
        <button class={`chip small ${form.scope === 'code' ? 'on' : ''}`} onClick={() => setForm({ ...form, scope: 'code' })}>By question code</button>
        <button class={`chip small ${form.scope === 'topic' ? 'on' : ''}`} onClick={() => setForm({ ...form, scope: 'topic' })}>By topic id</button>
      </div>
      {form.scope === 'code'
        ? <input placeholder="Question code, for example 9702/22/M/J/23 Q1(a)" value={form.code} onInput={(e) => setForm({ ...form, code: e.target.value })} />
        : <input type="number" placeholder="Topic id" value={form.topic} onInput={(e) => setForm({ ...form, topic: e.target.value })} />}
      <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
        <option value="retired">Retired (not in the current syllabus)</option>
        <option value="tweaked">Changed</option>
        <option value="valid">Valid</option>
      </select>
      <input maxLength={200} placeholder="Note for students (optional)" value={form.note} onInput={(e) => setForm({ ...form, note: e.target.value })} />
      <Btn onClick={add} disabled={form.scope === 'code' ? !form.code.trim() : !form.topic}>Save tag</Btn>
      <ErrorBox error={err} />
      {rows && (
        <ul class="admin-list syl-tags">
          {rows.map((t) => <li><b>{t.label}</b> <span class="muted small">{t.subject_code} · {t.scope}</span> · {t.status}{t.note ? ` · ${t.note}` : ''} <button class="quiet-link" onClick={async () => { await admin.clearSyllabusTag(t.id); load(); }}>Remove</button></li>)}
        </ul>
      )}
    </div>
  );
}

function HideHelp() {
  const [pq, setPq] = useState('');
  const [msg, setMsg] = useState(null);
  return (
    <div class="card">
      <h3>Saved AI help answers</h3>
      <p class="muted small">If a saved answer for a question is wrong, hide it. The next student who asks gets a new one.</p>
      <div class="row-btns">
        <input type="number" placeholder="Question id" value={pq} onInput={(e) => setPq(e.target.value)} />
        <Btn kind="secondary" disabled={!pq} onClick={async () => { try { const r = await admin.hideHelp(Number(pq)); setMsg(`Hidden ${r.hidden}.`); } catch (e) { setMsg(e.message); } }}>Hide its answers</Btn>
      </div>
      {msg && <p class="small">{msg}</p>}
    </div>
  );
}

export function AdminQuiz() {
  return (
    <div class="admin-quiz">
      <Reports />
      <Settings />
      <Syllabus />
      <HideHelp />
    </div>
  );
}
