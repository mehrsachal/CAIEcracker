// Admin › Progress engine › Tips: the two goals first, then where the walkthrough loses people, how each tip does
// against the students who get none, how students move between stages, and every limit with its range.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { adminTips } from '../api/tips.js';
import { Btn, ErrorBox, Toggle } from '../ui.jsx';
import { STOPS } from '../tour/stops.js';
import { pickTip } from './engine.js';
import { wordsFor } from './tips.js';
import './tips.css';

const pct = (a, b) => (Number(b) > 0 ? `${Math.round((100 * Number(a || 0)) / Number(b))}%` : '–');
const STAGES = [['day2', 'Days 2 to 3'], ['week1', 'First week'], ['steady', 'Steady'], ['heavy', 'Heavy'], ['exam', 'Exam near'], ['back', 'Back after a break']];
const STAGE_NAME = { new: 'No quiz yet', day1: 'First day', quiet: 'Quiet, 3+ days', ...Object.fromEntries(STAGES) };
const LIMITS = [['tips_per_week', 'Tips a week', '0 to 3'], ['banners_per_week', 'Upgrade banners a week', '0 to 2'], ['shows', 'Times one tip may show', '1 to 3'], ['opened_gap', 'Days after a tip was opened, not used', '2 to 14'],
  ['goal_days', 'Days friends and school lead', '0 to 30'], ['quiet_from', 'Quiet from (hour)', '20 to 23'], ['quiet_to', 'Quiet until (hour)', '5 to 9'], ['low_score_pct', 'No tip after a set under (%)', '0 to 60'],
  ['holdback_pct', 'New students who get no tips (%)', '0 to 30'], ['holdback_days', 'For their first (days)', '14 to 90'], ['exam_from', 'Exam stage from (days before)', '14 to 90'], ['exam_hush', 'No tips at all from (days before exam)', '0 to 30']];

export function AdminTips() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [days, setDays] = useState(30);
  const load = () => adminTips.load(days).then((x) => { setD(x); setErr(null); }).catch(setErr);
  useEffect(() => { load(); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (p, said = 'Saved. Phones pick it up the next time they ask.') => { setMsg(null); try { setD(await adminTips.save(p)); setMsg(said); } catch (e) { setMsg(e.message); } };
  if (err) return <ErrorBox error={err} onRetry={load} />;
  if (!d) return <p class="muted">Loading…</p>;
  if (!d.config) return <p class="muted">The tip engine isn't set up in this database yet.</p>;
  const back = (d.back || []).reduce((a, r) => { Object.keys(r).forEach((k) => { if (k !== 'held') a[k] = (a[k] || 0) + Number(r[k] || 0); }); return a; }, {});
  const no = (d.back || []).find((r) => r.held); const yes = (d.back || []).find((r) => !r.held);
  return (
    <div class="adm-tips">
      {msg && <p class="notice small" role="status">{msg}</p>}
      <section class="card">
        <h3>The two goals</h3>
        {back.students ? (
          <div class="nums">
            <div><b>{pct(back.first_quiz, back.students)}</b>finish a quiz within a day</div>
            <div><b>{pct(back.with_school, back.students)}</b>add a school in two weeks</div>
            <div><b>{pct(back.with_friend, back.students)}</b>have a friend in two weeks</div>
            <div><b>{pct(yes?.back7, yes?.students)}</b>back in week two ({pct(no?.back7, no?.students)} without tips)</div>
          </div>
        ) : <p class="muted small">Numbers start two weeks after the first students join. Bots, teachers and admins are never counted.</p>}
        {back.students > 0 && <p class="small muted">From {back.students} students. {Number(no?.students || 0) < 100 ? 'Too few without tips yet to compare fairly.' : ''}</p>}
      </section>
      <Tour d={d} save={save} />
      <section class="card">
        <h3>Tips</h3>
        <label class="small">Last <select value={days} onChange={(e) => setDays(Number(e.currentTarget.value))}>{[14, 30, 90].map((n) => <option value={n}>{n} days</option>)}</select></label>
        <TipTable d={d} save={save} />
      </section>
      <Flow d={d} />
      <Limits d={d} save={save} />
      <TryIt d={d} />
    </div>
  );
}

function Tour({ d, save }) {
  const c = d.tour_config || { on: true, off: [], reward: 2, invite_contacts: false, exam_soon_days: 45 };
  const by = Object.fromEntries((d.tour || []).map((r) => [r.stop, r])); const total = (d.tour || []).reduce((a, r) => a + Number(r.n), 0);
  const set = (p) => save({ tour: { ...c, ...p } });
  let left = total;
  return (
    <section class="card">
      <h3>First walkthrough</h3>
      {total ? <p class="small">{pct(by.end?.n, total)} of {total} students reached the end{by.end?.avg_secs ? `, in ${by.end.avg_secs} seconds on average` : ''}.</p> : <p class="small muted">Nobody has taken it yet.</p>}
      {STOPS.map((s) => {
        const n = Number(by[s.id]?.n || 0); const at = left; left -= n;
        const off = c.off.includes(s.id);
        return (
          <div class={`bar-row ${total >= 100 && at && n / at > 0.15 ? 'warn' : ''}`}>
            <span>{s.title}{off ? ' (off)' : ''}</span><i style={{ width: `${total ? (100 * at) / total : 0}%` }} />
            <span>{total ? `${n} left here` : ''} {s.id !== 'first_q' && s.id !== 'set_done' && <button class="link-btn" onClick={() => set({ off: off ? c.off.filter((x) => x !== s.id) : [...c.off, s.id] })}>{off ? 'Turn on' : 'Turn off'}</button>}</span>
          </div>
        );
      })}
      <Toggle on={c.on} label="Walkthrough on" onChange={(on) => set({ on })} />
      <Toggle on={c.invite_contacts} label="Let 16 and over pick a contact to invite (Android only)" hint="The number goes straight into WhatsApp or a text. The app never sees or keeps it." onChange={(on) => set({ invite_contacts: on })} />
    </section>
  );
}

function TipTable({ d, save }) {
  const by = Object.fromEntries((d.tips || []).map((r) => [r.tip, r]));
  const [open, setOpen] = useState(null);
  const all = [...d.config.features.map((x) => ({ ...x, kind: 'feature' })), ...d.config.reminders.map((x) => ({ ...x, kind: 'reminder' }))];
  const w = d.weights?.tip || {};
  return (
    <div class="scroll">
      <table>
        <thead><tr><th>Tip</th><th>Shown</th><th>Opened</th><th>Closed</th><th>Used it</th><th>Used it with no tip</th><th>Weight</th></tr></thead>
        <tbody>{all.map((x) => {
          const r = by[x.id] || {};
          return (
            <>
              <tr><td><button class="link-btn" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>{(x.says?.[0]?.bold || x.bold).replace(/[{}]/g, '')}</button>{x.active === false ? ' (off)' : ''}</td>
                <td>{r.shown || 0}</td><td>{pct(r.opened, r.shown)}</td><td>{pct(r.closed, r.shown)}</td><td>{pct(r.used_first, r.shown_first)}</td><td>{Number(r.held_back) >= 20 ? pct(r.used_without, r.held_back) : 'too few'}</td><td>{w[x.id] ?? 1}</td></tr>
              {open === x.id && <tr><td colSpan={7}><TipEdit key={x.id} x={x} save={save} /></td></tr>}
            </>
          );
        })}</tbody>
      </table>
    </div>
  );
}

function TipEdit({ x, save }) {
  const [v, setV] = useState({ says: x.says?.map((s) => ({ ...s })), bold: x.bold, line: x.line, button: x.button, fit: { ...(x.fit || {}) } });
  const say = (i, k, t) => setV({ ...v, says: v.says.map((s, j) => (j === i ? { ...s, [k]: t } : s)) });
  return (
    <div>
      <p class="small muted">{x.where ? `Opens ${x.where}. ` : ''}{x.under16 ? '' : 'Never shown to under-16s. '}The same words never show twice to one student.</p>
      {v.says ? v.says.map((s, i) => <div class="form-grid"><label>Title {i + 1}<input value={s.bold} maxLength={44} onInput={(e) => say(i, 'bold', e.currentTarget.value)} /></label><label>Line {i + 1}<input value={s.line} maxLength={70} onInput={(e) => say(i, 'line', e.currentTarget.value)} /></label></div>)
        : <div class="form-grid"><label>Title<input value={v.bold} maxLength={44} onInput={(e) => setV({ ...v, bold: e.currentTarget.value })} /></label><label>Line<input value={v.line} maxLength={70} onInput={(e) => setV({ ...v, line: e.currentTarget.value })} /></label></div>}
      <label>Button<input value={v.button} maxLength={16} onInput={(e) => setV({ ...v, button: e.currentTarget.value })} /></label>
      {x.fit && <><p class="small">How well it suits each stage, 0 (never) to 3</p><div class="fits">{STAGES.map(([id, l]) => <label class="small">{l}<select value={v.fit[id] ?? 0} onChange={(e) => setV({ ...v, fit: { ...v.fit, [id]: Number(e.currentTarget.value) } })}>{[0, 1, 2, 3].map((n) => <option value={n}>{n}</option>)}</select></label>)}</div></>}
      <Btn kind="secondary" onClick={() => save({ tip: { id: x.id, button: v.button, ...(v.says ? { says: v.says, fit: v.fit } : { bold: v.bold, line: v.line }) } })}>Save</Btn>
      <Btn kind="quiet" onClick={() => save({ tip: { id: x.id, active: x.active === false } }, x.active === false ? 'On again.' : 'Turned off.')}>{x.active === false ? 'Turn on' : 'Turn off'}</Btn>
    </div>
  );
}

function Flow({ d }) {
  const s = d.stages || {}; const max = Math.max(1, ...Object.values(s).map(Number));
  return (
    <section class="card">
      <h3>How students move</h3>
      {Object.keys(s).length ? Object.keys(STAGE_NAME).map((k) => <div class="bar-row"><span>{STAGE_NAME[k]}</span><i style={{ width: `${(100 * Number(s[k] || 0)) / max}%` }} /><span>{s[k] || 0}</span></div>) : <p class="small muted">Counted each night once students arrive.</p>}
      {(d.moves || []).length > 0 && <><p class="small"><b>Biggest moves</b></p><ul class="small">{d.moves.slice(0, 8).map((m) => <li>{STAGE_NAME[m.was] || m.was} → {STAGE_NAME[m.now] || m.now}: {m.n}</li>)}</ul></>}
    </section>
  );
}

function Limits({ d, save }) {
  const [v, setV] = useState({ ...d.config.limits });
  useEffect(() => setV({ ...d.config.limits }), [d.config.v]);
  const changed = Object.fromEntries(LIMITS.map(([k]) => k).filter((k) => Number(v[k]) !== Number(d.config.limits[k])).map((k) => [k, Number(v[k])]));
  if (v.gaps && String(v.gaps) !== String(d.config.limits.gaps)) changed.gaps = v.gaps.map(Number);
  return (
    <section class="card">
      <h3>Limits</h3>
      <p class="small muted">Always one a day at most, never during a question, paper, match or timer, and never again once a student closes it. Those can't be changed here.</p>
      <Toggle on={v.on} label="Tips on" onChange={(on) => save({ limits: { on } })} />
      <Toggle on={v.learning} label="Learn from what works" onChange={(learning) => save({ limits: { learning } })} />
      <div class="lims">
        {LIMITS.map(([k, l, r]) => <label class="small">{l} <span class="muted">({r})</span><input type="number" value={v[k]} onInput={(e) => setV({ ...v, [k]: e.currentTarget.value })} /></label>)}
        {[0, 1].map((i) => <label class="small">{i ? 'Then this many days' : 'Days until a second try'} <span class="muted">({i ? 'up to 60' : '2 to 14'})</span><input type="number" value={v.gaps?.[i]} onInput={(e) => setV({ ...v, gaps: v.gaps.map((g, j) => (j === i ? e.currentTarget.value : g)) })} /></label>)}
      </div>
      <Btn disabled={!Object.keys(changed).length} onClick={() => save({ limits: changed })}>Save limits</Btn>
      {d.undo && <Btn kind="quiet" onClick={() => save({ undo: true }, 'Back to the version before.')}>Undo the last change</Btn>}
      {d.night?.at && <p class="small muted">Learning last ran {new Date(d.night.at).toLocaleString()}: {d.night.weights} weights set.</p>}
    </section>
  );
}

// Made-up students, so the owner can see what a tip would be. Nothing is saved or sent.
const BASE = { uid: 'try', sets: 6, account_days: 5, study_days: 4, answers: 40, accuracy: 0.6, away: 0, set_done_today: true, last_set_pct: 70, mistakes_open: 7, friends: 0, school_set: false, exam_set: false, exam_days: null, written_self: 2, checks_left: 3, has_drills: true, papers_open: true, papers: 0,
  active7: 3, minutes7: 60, streak: 2, badges: 2, badge_progress: 0.2, flags: { quests: true, boss: true, focus_timer: true, share_earn: true }, boss_open: true, under16: false, under18: true };
const PEOPLE = [['A new student, day 2', { sets: 2, account_days: 1, study_days: 2, answers: 9 }], ['First week, no friends yet', {}], ['Steady, has a school and friends', { account_days: 30, sets: 25, friends: 3, school_set: true, exam_set: true, exam_days: 140, study_days: 14 }],
  ['Heavy user', { account_days: 40, sets: 60, friends: 4, school_set: true, exam_set: true, exam_days: 100, study_days: 30, active7: 7, minutes7: 260 }], ['Exam in 3 weeks', { account_days: 60, sets: 40, friends: 2, school_set: true, exam_set: true, exam_days: 21, study_days: 25 }],
  ['Just back after a week', { account_days: 30, sets: 12, away: 8, study_days: 6 }], ['Under 16', { under16: true, account_days: 20, sets: 14, study_days: 8, friends: 1, school_set: true, exam_set: true, exam_days: 200 }]];
function TryIt({ d }) {
  const rows = useMemo(() => PEOPLE.map(([name, p]) => {
    const f = { ...BASE, ...p, uid: name }; const x = pickTip(f, {}, d.config, d.weights || {}, { day: 100, hour: 17 });
    const row = x?.id && [...d.config.features, ...d.config.reminders].find((q) => q.id === x.id);
    return [name, row ? wordsFor(row, x, { ...f, subject: 'Physics' }) : null, x?.why];
  }), [d]);
  return <section class="card"><h3>Try it</h3><p class="small muted">Made-up students, right after a set at 5 PM.</p><ul class="small">{rows.map(([n, w, why]) => <li><b>{n}:</b> {w ? `${w.bold}. ${w.line}` : `nothing (${why})`}</li>)}</ul></section>;
}
