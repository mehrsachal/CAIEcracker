// Admin > Schools and drills: teacher applications (proof files viewed by short signed link, deleted after the
// decision), school page moderators, vouchers, drills with a pin tool, and this group's settings.
import { useEffect, useRef, useState } from 'preact/hooks';
import { SUBJECT_META } from '../api.js';
import { DRILL_FORMATS, adminSchools as A, drillItems, svgProblem, svgRatio, svgSrc } from '../api/schools.js';
import { Btn, ErrorBox, Sheet, Spinner } from '../ui.jsx';
import './schools.css';

const SUBTABS = [['teachers', 'Teachers'], ['moderators', 'Page moderators'], ['vouchers', 'Vouchers'], ['drills', 'Drills'], ['settings', 'Settings']];
const when = (t) => (t ? new Date(t).toLocaleString() : '');

function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const reload = async () => { setError(null); try { setData(await fn()); } catch (e) { setError(e); } };
  useEffect(() => { reload(); }, deps);
  return [data, error, reload];
}

export function AdminSchools() {
  const [tab, setTab] = useState('teachers');
  return (
    <div class="sc-screen">
      <div class="chips">{SUBTABS.map(([id, label]) => <button class={`chip ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === 'teachers' && <Teachers />}
      {tab === 'moderators' && <Moderators />}
      {tab === 'vouchers' && <Vouchers />}
      {tab === 'drills' && <DrillsAdmin />}
      {tab === 'settings' && <SchoolSettings />}
    </div>
  );
}

// ---------- teachers ----------
function Teachers() {
  const [status, setStatus] = useState('pending');
  const [list, error, reload] = useLoad(() => A.teachers(status), [status]);
  const [sel, setSel] = useState(null);
  const [cleanup, setCleanup] = useState(null);
  // Files of decided applications that are still stored get deleted whenever this page opens.
  useEffect(() => {
    A.leftoverDocs().then(async (paths) => {
      if (!paths?.length) return;
      try { await A.removeProofs(paths); setCleanup(`Deleted ${paths.length} leftover proof file${paths.length === 1 ? '' : 's'}.`); } catch (e) { setCleanup(e.message); }
    }).catch(() => {});
  }, []);
  return (
    <>
      <div class="chips">{['pending', 'approved', 'rejected', 'suspended', 'all'].map((s) => <button class={`chip small ${status === s ? 'on' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setStatus(s)}>{s}</button>)}</div>
      {cleanup && <p class="muted small">{cleanup}</p>}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {!list ? <Spinner /> : list.length === 0 ? <p class="muted">No {status === 'all' ? '' : status} teachers.</p> : (
        <ul class="card sc-list">{list.map((t) => (
          <li><button class="menu-row" onClick={() => setSel(t)}>
            <span>{t.full_name} · {t.school_name}<br /><small class="muted">{t.email} · {t.docs.length} file{t.docs.length === 1 ? '' : 's'} · applied {when(t.applied_at)}</small></span>
            <b>{t.status}</b></button></li>
        ))}</ul>
      )}
      <Sheet open={!!sel} onClose={() => setSel(null)} title={sel?.full_name}>
        {sel && <TeacherReview t={sel} onDone={() => { setSel(null); reload(); }} />}
      </Sheet>
    </>
  );
}

function TeacherReview({ t, onDone }) {
  const [note, setNote] = useState(t.note || '');
  const [lh, setLh] = useState(t.letterhead_checked);
  const [idOk, setIdOk] = useState(t.id_checked);
  const [limit, setLimit] = useState(t.class_limit ?? '');
  const [grant, setGrant] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  async function open(path) {
    try { window.open(await A.proofUrl(path), '_blank', 'noopener,noreferrer'); } catch (e) { setMsg(e.message); }
  }
  async function decide(status) {
    setBusy(true); setMsg(null);
    try {
      const r = await A.decide(t.user_id, status, note, lh, idOk);
      if (r.delete_paths?.length) await A.removeProofs(r.delete_paths);
      onDone();
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  }
  const act = async (fn, ok) => { setMsg(null); try { await fn(); setMsg(ok); } catch (e) { setMsg(e.message); } };
  return (
    <div>
      <p class="small">{t.email}{t.email_confirmed ? '' : ' (email not confirmed)'}<br />School: {t.school_name}{t.school_id ? ` (#${t.school_id})` : ' (typed, not in the list)'}<br />
        School email: {t.school_email || 'none'}<br />Subjects: {(t.subjects || []).join(', ') || 'none'}<br />
        Classes: {t.classes} · students: {t.students} · pool: {t.pool} · class limit now: {t.class_limit_now}</p>
      <b>Proof files</b>
      {t.docs.length === 0 ? <p class="muted small">No files.</p> : (
        <ul class="sc-list">{t.docs.map((d) => (
          <li class="sc-row"><span class="grow">{d.kind === 'id' ? 'ID card' : 'Letterhead'} · {d.mime} · {Math.round((d.size || 0) / 1024)} KB</span>
            <Btn kind="ghost" onClick={() => open(d.path)}>Open</Btn></li>
        ))}</ul>
      )}
      <p class="muted tiny">Files are deleted as soon as you approve, reject or suspend. Only the ticks below are kept.</p>
      <label class="sc-check"><input type="checkbox" checked={lh} onChange={() => setLh(!lh)} /> Letterhead checked</label>
      <label class="sc-check"><input type="checkbox" checked={idOk} onChange={() => setIdOk(!idOk)} /> ID checked (not kept)</label>
      <label>Note to the teacher (shown if rejected or paused)<input value={note} maxLength={300} onInput={(e) => setNote(e.target.value)} /></label>
      {msg && <p class="form-err small">{msg}</p>}
      <div class="sc-grid2">
        <Btn disabled={busy} onClick={() => decide('approved')}>Approve</Btn>
        <Btn kind="secondary" disabled={busy} onClick={() => decide('rejected')}>Reject</Btn>
        <Btn kind="ghost" disabled={busy} onClick={() => decide('suspended')}>Pause</Btn>
        <Btn kind="ghost" disabled={busy} onClick={() => decide('pending')}>Back to pending</Btn>
      </div>
      <hr />
      <label>Classes allowed for this teacher (empty = plan default)
        <input type="number" min="0" max="200" value={limit} onInput={(e) => setLimit(e.target.value)} />
      </label>
      <Btn kind="secondary" class="block" onClick={() => act(() => A.setClassLimit(t.user_id, limit === '' ? null : Number(limit)), 'Class limit saved.')}>Save class limit</Btn>
      <label>Add credits to the class pool (negative takes away)
        <input type="number" value={grant} onInput={(e) => setGrant(e.target.value)} />
      </label>
      <Btn kind="secondary" class="block" disabled={!Number(grant)} onClick={() => act(() => A.grantPool(t.user_id, Number(grant), 'Added by CAIE Cracker'), 'Pool updated.')}>Update pool</Btn>
    </div>
  );
}

function Moderators() {
  const [status, setStatus] = useState('pending');
  const [list, error, reload] = useLoad(() => A.moderators(status), [status]);
  const [msg, setMsg] = useState(null);
  const decide = async (m, s) => { setMsg(null); try { await A.decideModerator(m.school_id, m.user_id, s); reload(); } catch (e) { setMsg(e.message); } };
  return (
    <>
      <div class="chips">{['pending', 'approved', 'all'].map((s) => <button class={`chip small ${status === s ? 'on' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setStatus(s)}>{s}</button>)}</div>
      {msg && <p class="form-err small">{msg}</p>}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {!list ? <Spinner /> : list.length === 0 ? <p class="muted">No requests.</p> : (
        <ul class="card sc-list">{list.map((m) => (
          <li><div class="sc-row"><span class="grow"><b>{m.full_name}</b> for {m.school_name}<br /><small class="muted">{m.email} · teacher {m.teacher_status} · {m.status}</small></span></div>
            <div class="row-btns">
              {m.status !== 'approved' && <Btn kind="secondary" onClick={() => decide(m, 'approved')}>Approve</Btn>}
              {m.status === 'pending' && <Btn kind="ghost" onClick={() => decide(m, 'rejected')}>Reject</Btn>}
              {m.status === 'approved' && <Btn kind="ghost" onClick={() => decide(m, 'removed')}>Remove</Btn>}
            </div></li>
        ))}</ul>
      )}
    </>
  );
}

// ---------- vouchers ----------
const BLANK_VOUCHER = { code: '', kind: 'credits', amount: 10, max_uses: '', per_user: 1, starts_at: '', expires_at: '', new_users_only: false, active: true, note: '', plan_ids: [] };
function Vouchers() {
  const [list, error, reload] = useLoad(A.vouchers);
  const [edit, setEdit] = useState(null);
  const [reds, setReds] = useState(null);
  return (
    <>
      <Btn kind="soft" class="block" onClick={() => setEdit({ ...BLANK_VOUCHER })}>+ New voucher</Btn>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {!list ? <Spinner /> : list.length === 0 ? <p class="muted">No vouchers yet.</p> : (
        <ul class="card sc-list">{list.map((v) => (
          <li class="sc-row">
            <span class="grow"><span class="sc-code">{v.code}</span> {v.active ? '' : <span class="sc-tag">off</span>}<br />
              <small class="muted">{v.kind === 'credits' ? `${v.amount} credits` : `${v.amount}% off${v.plan_ids?.length ? ` (${v.plan_ids.join(', ')})` : ''}`} · used {v.redeemed}{v.max_uses ? ` of ${v.max_uses}` : ''}{v.waiting ? ` · ${v.waiting} waiting` : ''}{v.double_used ? ` · paid twice: ${v.double_used} (check)` : ''}{v.expires_at ? ` · ends ${when(v.expires_at)}` : ''}</small></span>
            <Btn kind="ghost" onClick={async () => setReds({ v, rows: await A.voucherRedemptions(v.id) })}>Uses</Btn>
            <Btn kind="ghost" onClick={() => setEdit({ ...v, max_uses: v.max_uses ?? '', starts_at: (v.starts_at || '').slice(0, 16), expires_at: (v.expires_at || '').slice(0, 16), note: v.note || '', plan_ids: v.plan_ids || [] })}>Edit</Btn>
          </li>
        ))}</ul>
      )}
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit voucher' : 'New voucher'}>
        {edit && <VoucherForm v={edit} onSaved={() => { setEdit(null); reload(); }} />}
      </Sheet>
      <Sheet open={!!reds} onClose={() => setReds(null)} title={reds ? `Uses of ${reds.v.code}` : ''}>
        {reds && (reds.rows.length === 0 ? <p class="muted">Not used yet.</p> : (
          <ul class="sc-list">{reds.rows.map((r) => <li class="small">{r.email} · {r.status}{r.credits ? ` · ${r.credits} credits` : ''}{r.percent ? ` · ${r.percent}%` : ''} · {when(r.created_at)}</li>)}</ul>
        ))}
      </Sheet>
    </>
  );
}

function VoucherForm({ v: init, onSaved }) {
  const [v, setV] = useState(init);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function save() {
    setMsg(null);
    try {
      await A.saveVoucher({
        ...v, amount: Number(v.amount), per_user: Number(v.per_user) || 1, max_uses: v.max_uses === '' ? '' : Number(v.max_uses),
        starts_at: v.starts_at ? new Date(v.starts_at).toISOString() : '', expires_at: v.expires_at ? new Date(v.expires_at).toISOString() : '',
        plan_ids: v.kind === 'percent' ? (typeof v.plan_ids === 'string' ? v.plan_ids.split(',').map((x) => x.trim()).filter(Boolean) : v.plan_ids) : [],
      });
      onSaved();
    } catch (e) { setMsg(e.message); }
  }
  return (
    <div>
      <label>Code (8 to 24 letters or numbers; empty makes one up)<input class="sc-input-code" value={v.code} maxLength={24} onInput={set('code')} /></label>
      <label>Kind<select value={v.kind} onChange={set('kind')}><option value="credits">Credits</option><option value="percent">Percent off a card plan</option></select></label>
      <label>{v.kind === 'credits' ? 'Credits (1 to 1000)' : 'Percent off (1 to 90)'}<input type="number" min="1" max={v.kind === 'credits' ? 1000 : 90} value={v.amount} onInput={set('amount')} /></label>
      {v.kind === 'percent' && <label>Only for these plan ids (comma separated, empty = any)<input value={Array.isArray(v.plan_ids) ? v.plan_ids.join(', ') : v.plan_ids} onInput={set('plan_ids')} /></label>}
      <label>Total uses (empty = no limit)<input type="number" min="1" value={v.max_uses} onInput={set('max_uses')} /></label>
      <label>Uses per student<input type="number" min="1" max="50" value={v.per_user} onInput={set('per_user')} /></label>
      <label>Starts (optional)<input type="datetime-local" value={v.starts_at} onInput={set('starts_at')} /></label>
      <label>Ends (optional)<input type="datetime-local" value={v.expires_at} onInput={set('expires_at')} /></label>
      <label class="sc-check"><input type="checkbox" checked={v.new_users_only} onChange={set('new_users_only')} /> New accounts only (joined in the last 14 days, never paid)</label>
      <label class="sc-check"><input type="checkbox" checked={v.active} onChange={set('active')} /> Active</label>
      <label>Note for admins<input value={v.note} maxLength={200} onInput={set('note')} /></label>
      <p class="muted tiny">Percent codes come off Stripe card checkouts. Rupee (Safepay) checkouts don't take them yet.</p>
      {msg && <p class="form-err small">{msg}</p>}
      <Btn class="block" onClick={save}>Save voucher</Btn>
    </div>
  );
}

// ---------- drills ----------
const BLANK_DRILL = { slug: '', subject_code: '9702', title: '', format: 'label', prompt: '', paper: '', difficulty: 2, svg: '', spec: { pins: [], extra: [] }, active: false, sort: 0 };
function DrillsAdmin() {
  const [list, error, reload] = useLoad(() => A.drills(null));
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  async function open(id) { setMsg(null); try { const d = await A.drill(id); setEdit({ ...BLANK_DRILL, ...d, active: list.find((x) => x.id === id)?.active, sort: list.find((x) => x.id === id)?.sort ?? 0 }); } catch (e) { setMsg(e.message); } }
  if (edit) return <DrillEditor d={edit} onClose={() => { setEdit(null); reload(); }} />;
  return (
    <>
      <Btn kind="soft" class="block" onClick={() => setEdit({ ...BLANK_DRILL, spec: { pins: [], extra: [] } })}>+ New drill</Btn>
      {msg && <p class="form-err small">{msg}</p>}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {!list ? <Spinner /> : (
        <ul class="card sc-list">{list.map((d) => (
          <li><button class="menu-row" onClick={() => open(d.id)}>
            <span>{d.subject_code} · {d.title}{d.active ? '' : ' (hidden)'}<br /><small class="muted">{DRILL_FORMATS[d.format]?.name} · {d.items} items · {d.svg_kb} KB · {d.tries || 0} tries by {d.students || 0}{d.avg_pct != null ? ` · average ${d.avg_pct}%` : ''}</small></span><b>›</b>
          </button></li>
        ))}</ul>
      )}
    </>
  );
}

const listKey = (format) => (format === 'label' ? 'pins' : format === 'order' ? 'steps' : 'spots');
let pinSeq = 0;

function DrillEditor({ d: init, onClose }) {
  const [d, setD] = useState(init);
  const [msg, setMsg] = useState(null);
  const picRef = useRef(null);
  const key = listKey(d.format);
  const items = drillItems(d.format, d.spec);
  const setItems = (next) => setD({ ...d, spec: { ...d.spec, [key]: next } });
  const set = (k) => (e) => setD({ ...d, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  function changeFormat(format) {
    const base = format === 'label' ? { pins: [], extra: [] } : format === 'order' ? { steps: [] } : format === 'audit' ? { spots: [], options: [] } : { spots: [] };
    setD({ ...d, format, spec: base });
  }
  async function pickSvg(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    const text = await f.text();
    const p = svgProblem(text);
    if (p) { setMsg(p); return; }
    setMsg(null); setD({ ...d, svg: text });
  }
  function addPin(e) {
    if (d.format === 'order' || !d.svg) return;
    const r = picRef.current?.getBoundingClientRect?.();
    if (!r || !r.width) return;
    const x = Math.round(((e.clientX - r.left) / r.width) * 1000) / 1000; const y = Math.round(((e.clientY - r.top) / r.height) * 1000) / 1000;
    pinSeq += 1;
    const id = `p${items.length + 1}${pinSeq > 50 ? pinSeq : ''}`;
    const item = d.format === 'label' ? { id, x, y, answer: '' } : d.format === 'audit' ? { id, x, y, r: 0.08, answer: '', why: '' } : { id, x, y, r: 0.08, why: '' };
    setItems([...items, item]);
  }
  const editItem = (i, k, val) => setItems(items.map((it, j) => (j === i ? { ...it, [k]: k === 'r' || k === 'x' || k === 'y' ? Number(val) : val } : it)));
  async function save() {
    setMsg(null);
    if (d.svg) { const p = svgProblem(d.svg); if (p) { setMsg(p); return; } }
    try {
      const r = await A.saveDrill({ ...d, difficulty: Number(d.difficulty) || 2, sort: Number(d.sort) || 0 });
      setD({ ...d, id: r.id }); setMsg('Saved.');
    } catch (e) { setMsg(e.message); }
  }
  async function del() {
    if (!d.id) { onClose(); return; }
    try { await A.deleteDrill(d.id); onClose(); } catch (e) { setMsg(e.message); }
  }
  const listText = (arr) => (arr || []).join('\n');
  const fromText = (t) => t.split('\n').map((x) => x.trim()).filter(Boolean);
  return (
    <div class="card">
      <button class="link-btn" onClick={onClose}>‹ All drills</button>
      <label>Title<input value={d.title} maxLength={100} onInput={set('title')} /></label>
      <label>Short name (a-z, 0-9, dashes)<input value={d.slug} maxLength={60} onInput={set('slug')} placeholder="9702-pendulum-parts" /></label>
      <div class="sc-grid2">
        <label>Subject<select value={d.subject_code} onChange={set('subject_code')}>{SUBJECT_META.map((s) => <option value={s.code}>{s.code} {s.short}</option>)}</select></label>
        <label>Format<select value={d.format} onChange={(e) => changeFormat(e.target.value)}>{Object.entries(DRILL_FORMATS).map(([k, f]) => <option value={k}>{f.name}</option>)}</select></label>
        <label>Paper<input value={d.paper || ''} maxLength={40} onInput={set('paper')} placeholder="AS practical (Paper 3)" /></label>
        <label>Difficulty (1 to 5)<input type="number" min="1" max="5" value={d.difficulty} onInput={set('difficulty')} /></label>
        <label>Order in list<input type="number" value={d.sort} onInput={set('sort')} /></label>
      </div>
      <label>Instructions for students<input value={d.prompt || ''} maxLength={300} onInput={set('prompt')} /></label>
      {d.format !== 'order' && (
        <>
          <label class="btn btn-secondary block" style={{ textAlign: 'center' }}>{d.svg ? 'Replace the SVG picture' : 'Upload an SVG picture'}
            <input type="file" accept="image/svg+xml,.svg" hidden onChange={pickSvg} /></label>
          {d.svg && (
            <>
              <p class="muted small">Tap the picture to add a {d.format === 'label' ? 'numbered pin' : 'spot'}. Draw your own diagrams only, never copy exam figures.</p>
              <div class="drill-pic" ref={picRef} onClick={addPin} style={{ aspectRatio: `1 / ${svgRatio(d.svg)}`, cursor: 'crosshair' }}>
                <img src={svgSrc(d.svg)} alt="Drill picture" draggable={false} />
                {items.map((p, i) => <span class="drill-pin" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, pointerEvents: 'none' }}>{i + 1}</span>)}
                {d.format !== 'label' && items.map((p) => <span class="drill-ring" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${(p.r || 0.08) * 200}%`, aspectRatio: '1' }} />)}
              </div>
            </>
          )}
        </>
      )}
      <b>{d.format === 'order' ? 'Steps, in the right order' : 'Pins'}</b>
      <ol class="small">{items.map((it, i) => (
        <li>
          <div class="sc-grid2">
            <input value={it.id} aria-label="Item id" maxLength={20} onInput={(e) => editItem(i, 'id', e.target.value)} />
            {d.format === 'order' ? <input value={it.text} aria-label="Step text" maxLength={200} onInput={(e) => editItem(i, 'text', e.target.value)} />
              : d.format !== 'mistake' ? <input value={it.answer} aria-label="Answer" placeholder="Answer" maxLength={60} onInput={(e) => editItem(i, 'answer', e.target.value)} />
                : <input type="number" step="0.01" min="0.02" max="0.3" value={it.r} aria-label="Radius" onInput={(e) => editItem(i, 'r', e.target.value)} />}
          </div>
          {(d.format === 'mistake' || d.format === 'audit') && <input value={it.why || ''} placeholder="Why (shown after checking)" maxLength={200} onInput={(e) => editItem(i, 'why', e.target.value)} />}
          <button class="link-btn small" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>
        </li>
      ))}</ol>
      {d.format === 'order' && <Btn kind="ghost" onClick={() => setItems([...items, { id: `s${items.length + 1}`, text: '' }])}>+ Add a step</Btn>}
      {d.format === 'label' && <label>Wrong answers to mix in (one per line)<textarea rows="3" value={listText(d.spec.extra)} onInput={(e) => setD({ ...d, spec: { ...d.spec, extra: fromText(e.target.value) } })} /></label>}
      {d.format === 'audit' && <label>Answer choices (one per line; every pin's answer must be one of these)<textarea rows="4" value={listText(d.spec.options)} onInput={(e) => setD({ ...d, spec: { ...d.spec, options: fromText(e.target.value) } })} /></label>}
      <label class="sc-check"><input type="checkbox" checked={d.active} onChange={set('active')} /> Show to students</label>
      {msg && <p class={msg === 'Saved.' ? 'form-ok small' : 'form-err small'}>{msg}</p>}
      <div class="sc-grid2">
        <Btn onClick={save}>Save drill</Btn>
        <Btn kind="ghost" onClick={del}>{d.id ? 'Delete' : 'Cancel'}</Btn>
      </div>
    </div>
  );
}

// ---------- settings ----------
function SchoolSettings() {
  const [s, error, reload] = useLoad(A.settings);
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState(null);
  useEffect(() => {
    if (s) setForm({ base: s.teacher_class_limits?.base ?? 2, plans: { ...(s.teacher_class_limits?.plans || {}) }, cap: s.class_member_cap, alloc: s.teacher_alloc_max, renew: s.renewal_reminder_days });
  }, [s]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!s || !form) return <Spinner />;
  const save = async (key, value) => { setMsg(null); try { await A.setSetting(key, value); setMsg('Saved.'); reload(); } catch (e) { setMsg(e.message); } };
  return (
    <div class="card">
      <b>Classes per teacher</b>
      <label>On the base plan<input type="number" min="0" max="200" value={form.base} onInput={(e) => setForm({ ...form, base: e.target.value })} /></label>
      {s.plans.map((p) => (
        <label>With the {p.name} plan ({p.id})
          <input type="number" min="0" max="200" value={form.plans[p.id] ?? ''} placeholder="same as base"
            onInput={(e) => { const plans = { ...form.plans }; if (e.target.value === '') delete plans[p.id]; else plans[p.id] = Number(e.target.value); setForm({ ...form, plans }); }} />
        </label>
      ))}
      <Btn kind="secondary" class="block" onClick={() => save('teacher_class_limits', { base: Number(form.base), plans: form.plans })}>Save class limits</Btn>
      <label>Most students in one class<input type="number" min="1" max="1000" value={form.cap} onInput={(e) => setForm({ ...form, cap: e.target.value })} /></label>
      <Btn kind="secondary" class="block" onClick={() => save('class_member_cap', Number(form.cap))}>Save</Btn>
      <label>Most credits a teacher can give one student at a time<input type="number" min="1" max="1000" value={form.alloc} onInput={(e) => setForm({ ...form, alloc: e.target.value })} /></label>
      <Btn kind="secondary" class="block" onClick={() => save('teacher_alloc_max', Number(form.alloc))}>Save</Btn>
      <label>Renewal reminder: days before a monthly plan renews (0 turns it off)<input type="number" min="0" max="14" value={form.renew} onInput={(e) => setForm({ ...form, renew: e.target.value })} /></label>
      <Btn kind="secondary" class="block" onClick={() => save('renewal_reminder_days', Number(form.renew))}>Save</Btn>
      {msg && <p class={msg === 'Saved.' ? 'form-ok small' : 'form-err small'}>{msg}</p>}
    </div>
  );
}
