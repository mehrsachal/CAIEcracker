// Teacher area (F1 to F4): apply with school details and proof, then classes, codes, students and a class
// credit pool. Proof files go to a private bucket only admins can read; they are deleted once we decide.
// No messaging of any kind between teachers and students.
import { useEffect, useState } from 'preact/hooks';
import { SUBJECT_META } from '../api.js';
import {
  allocateCredits, classJoinLink, classMembers, createClass, fundPool, makeClassCode, makeClassCodes, newRequestId, poolHistory,
  proofProblem, requestModeration, removeFromClass, revokeClassCode, searchSchools, teacherApply, teacherClasses, teacherMe,
  updateClass, uploadProof,
} from '../api/schools.js';
import { Btn, ErrorBox, Nib, Sheet } from '../ui.jsx';
import './schools.css';

const dateText = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const timeLeft = (t) => {
  const h = Math.round((new Date(t).getTime() - Date.now()) / 3600000);
  return h < 1 ? 'less than an hour left' : h < 48 ? `${h} hours left` : `${Math.round(h / 24)} days left`;
};

export function Teacher({ me, go }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const load = async () => { setError(null); try { setState(await teacherMe()); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, []);
  const t = state?.teacher;
  return (
    <div class="screen sc-screen teacher">
      <h2>Teacher area</h2>
      {error && <ErrorBox error={error} onRetry={load} />}
      {!state && !error && <div class="card muted">Loading…</div>}
      {state && (!t || editing || t.status === 'rejected' || t.status === 'expired') && (
        <>
          {t?.status === 'rejected' && !editing && (
            <section class="card notice"><b>We couldn't confirm you as a teacher yet.</b>{t.note && <p class="small">{t.note}</p>}<p class="small">You can send your details again below.</p></section>
          )}
          {t?.status === 'expired' && !editing && (
            <section class="card notice"><b>Your proof wasn't checked in time.</b><p class="small">We keep proof files for 30 days at most, so we deleted yours. You can send your details again below.</p></section>
          )}
          <ApplyForm teacher={t} onDone={(s) => { setState(s); setEditing(false); }} />
        </>
      )}
      {t && !editing && t.status === 'pending' && <Pending state={state} onChange={setState} onEdit={() => setEditing(true)} />}
      {t && t.status === 'suspended' && <section class="card notice"><b>Your teacher account is paused.</b>{t.note && <p class="small">{t.note}</p>}<p class="small">Contact us if you think this is a mistake.</p></section>}
      {t && t.status === 'approved' && <TeacherHome state={state} reload={load} me={me} />}
      <Btn kind="ghost" class="block" onClick={() => go('profile')}>Back to Me</Btn>
    </div>
  );
}

function SchoolPicker({ value, onChange }) {
  const [q, setQ] = useState(value?.name || '');
  const [hits, setHits] = useState([]);
  const [typed, setTyped] = useState(!value?.id && !!value?.name);
  useEffect(() => {
    if (typed || value?.id) return undefined;
    const id = setTimeout(() => { searchSchools(q).then(setHits); }, 300);
    return () => clearTimeout(id);
  }, [q, typed, value?.id]);
  if (value?.id) {
    return <div class="sc-row"><span class="grow"><b>{value.name}</b></span><Btn kind="ghost" type="button" onClick={() => { onChange(null); setQ(''); }}>Change</Btn></div>;
  }
  return (
    <div>
      <label>Your school
        <input value={q} placeholder="Start typing your school's name" onInput={(e) => { setQ(e.target.value); if (typed) onChange({ id: null, name: e.target.value }); }} />
      </label>
      {!typed && hits.length > 0 && (
        <ul class="sc-list">{hits.slice(0, 8).map((s) => (
          <li><button type="button" class="menu-row" onClick={() => { onChange({ id: s.id, name: s.name }); setHits([]); }}>
            <span>{s.name}{s.city ? <small class="muted"> · {s.city}</small> : null}</span><b>›</b></button></li>
        ))}</ul>
      )}
      {!typed && q.trim().length >= 2 && (
        <button type="button" class="link-btn small" onClick={() => { setTyped(true); onChange({ id: null, name: q }); }}>My school isn't listed, use "{q.trim()}"</button>
      )}
    </div>
  );
}

function ApplyForm({ teacher, onDone }) {
  const [name, setName] = useState(teacher?.full_name || '');
  const [school, setSchool] = useState(teacher ? { id: teacher.school_id, name: teacher.school_name } : null);
  const [email, setEmail] = useState(teacher?.school_email || '');
  const [subjects, setSubjects] = useState(teacher?.subjects || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const toggle = (c) => setSubjects(subjects.includes(c) ? subjects.filter((x) => x !== c) : [...subjects, c]);
  async function send(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      onDone(await teacherApply({ fullName: name.trim(), schoolId: school?.id || null, schoolName: school?.id ? null : (school?.name || '').trim(), schoolEmail: email.trim() || null, subjects }));
    } catch (err) { setError(err); }
    setBusy(false);
  }
  return (
    <form class="card" onSubmit={send}>
      <p>Teachers can make classes, share join codes and give credits to their students. We check every teacher before the classes open.</p>
      <label>Your full name<input value={name} maxLength={80} onInput={(e) => setName(e.target.value)} autocomplete="name" /></label>
      <SchoolPicker value={school} onChange={setSchool} />
      <label>Your school email address (if you have one)
        <input type="email" value={email} maxLength={120} onInput={(e) => setEmail(e.target.value)} placeholder="name@school.edu.pk" />
      </label>
      <p class="small"><b>Subjects you teach</b></p>
      <div class="chips">{SUBJECT_META.map((s) => (
        <button type="button" class={`chip ${subjects.includes(s.code) ? 'on' : ''}`} aria-pressed={subjects.includes(s.code)} onClick={() => toggle(s.code)}>{s.level} {s.short}</button>
      ))}</div>
      {error && <p class="form-err small">{error.message}</p>}
      <Btn class="block" type="submit" disabled={busy || name.trim().length < 2 || !(school?.id || (school?.name || '').trim().length >= 2)}>{busy ? 'Sending…' : 'Next: proof that you teach'}</Btn>
    </form>
  );
}

function ProofUpload({ kind, label, hint, done, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const problem = proofProblem(file);
    if (problem) { setError(new Error(problem)); return; }
    setBusy(true); setError(null);
    try { onDone(await uploadProof(kind, file)); } catch (err) { setError(err); }
    setBusy(false);
  }
  return (
    <li>
      <div class="sc-row">
        <div class="grow"><b>{label}</b><br /><small class="muted">{hint}</small></div>
        {done ? <span class="sc-tag ok">Sent</span> : null}
      </div>
      <label class="btn btn-secondary block" style={{ textAlign: 'center' }}>
        {busy ? 'Uploading…' : done ? 'Send another' : 'Choose photo or PDF'}
        <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden disabled={busy} onChange={pick} />
      </label>
      {error && <p class="form-err small">{error.message}</p>}
    </li>
  );
}

function Pending({ state, onChange, onEdit }) {
  const t = state.teacher;
  const docs = state.docs || {};
  const ready = docs.letterhead && docs.id;
  return (
    <>
      <section class="card">
        <div class="sc-row"><Nib size={56} mood="thinking" /><div class="grow">
          <b>{ready ? "Thanks. We're checking your details." : 'Almost there. Send your proof below.'}</b>
          <p class="small muted">{t.full_name} · {t.school_name}{t.school_email ? ` · ${t.school_email}` : ''}</p>
        </div></div>
        <button class="link-btn small" onClick={onEdit}>Change my details</button>
      </section>
      <h3 class="section-title">Proof that you teach</h3>
      <ul class="card sc-list">
        <ProofUpload kind="letterhead" label="A letter on school letterhead" hint="Signed by your head teacher or coordinator, saying you teach there." done={docs.letterhead} onDone={onChange} />
        <ProofUpload kind="id" label="Your ID card" hint="Only our team looks at it, and we delete it as soon as we decide. We never keep it." done={docs.id} onDone={onChange} />
      </ul>
      <p class="muted tiny">Photos or PDFs up to 5 MB. Only CAIE Cracker admins can open these files.</p>
    </>
  );
}

function TeacherHome({ state, reload, me }) {
  const t = state.teacher;
  const [classes, setClasses] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [making, setMaking] = useState(false);
  const [funding, setFunding] = useState(false);
  const loadClasses = async () => { setError(null); try { setClasses(await teacherClasses()); } catch (e) { setError(e); } };
  useEffect(() => { loadClasses(); }, []);
  const live = (classes || []).filter((c) => !c.archived);
  const mod = (state.moderation || []).find((m) => m.school_id === t.school_id);
  if (open) return <ClassDetail cls={open} pool={t.pool} onBack={() => { setOpen(null); loadClasses(); reload(); }} />;
  return (
    <>
      <section class="card">
        <div class="sc-row">
          <div class="grow"><small class="muted">Class credit pool</small><br /><span class="sc-num">{t.pool}</span></div>
          <Btn kind="secondary" onClick={() => setFunding(true)}>Add credits</Btn>
        </div>
        <p class="muted small">Give these to students in your classes. Credits can come from CAIE Cracker or from credits you bought.</p>
      </section>
      <h3 class="section-title">Your classes ({live.length} of {state.class_limit})</h3>
      {error && <ErrorBox error={error} onRetry={loadClasses} />}
      {classes && live.length === 0 && <section class="card sc-row"><Nib size={56} mood="happy" /><p class="grow">Make your first class, then share its code with your students.</p></section>}
      {classes && classes.length > 0 && (
        <ul class="card sc-list">{classes.map((c) => (
          <li><button class="menu-row" onClick={() => setOpen(c)}>
            <span>{c.name}{c.archived ? ' (archived)' : ''}<br /><small class="muted">{c.students} student{c.students === 1 ? '' : 's'}{c.codes?.length ? ` · ${c.codes.length} open code${c.codes.length === 1 ? '' : 's'}` : ''}</small></span><b>›</b>
          </button></li>
        ))}</ul>
      )}
      <Btn class="block" disabled={live.length >= state.class_limit} onClick={() => setMaking(true)}>{live.length >= state.class_limit ? `Your plan allows ${state.class_limit} classes` : 'Make a class'}</Btn>
      {t.school_id && (
        <section class="card">
          <b>Your school page</b>
          {!mod || ['rejected', 'removed'].includes(mod.status) ? (
            <>
              <p class="small muted">Ask to look after {t.school_name}'s page: fix its name and report problems. We approve each request.</p>
              <Btn kind="secondary" class="block" onClick={async () => { try { await requestModeration(); reload(); } catch (e) { setError(e); } }}>Ask to look after the page</Btn>
            </>
          ) : <p class="small"><span class={`sc-tag ${mod.status === 'approved' ? 'ok' : 'wait'}`}>{mod.status === 'approved' ? 'You look after this page' : 'Request sent'}</span></p>}
        </section>
      )}
      <PoolHistory />
      <NewClassSheet open={making} onClose={() => setMaking(false)} onMade={() => { setMaking(false); loadClasses(); }} />
      <FundSheet open={funding} credits={me?.credits ?? 0} onClose={() => setFunding(false)} onDone={() => { setFunding(false); reload(); }} />
    </>
  );
}

function PoolHistory() {
  const [rows, setRows] = useState(null);
  const [show, setShow] = useState(false);
  useEffect(() => { if (show && !rows) poolHistory().then(setRows).catch(() => setRows([])); }, [show]);
  const label = { grant: 'Added by CAIE Cracker', fund: 'From your credits', allocate: 'Given to students' };
  return (
    <section class="card">
      <button class="menu-row" onClick={() => setShow(!show)}><span>Pool history</span><b>{show ? '⌄' : '›'}</b></button>
      {show && (!rows ? <p class="muted small">Loading…</p> : rows.length === 0 ? <p class="muted small">Nothing yet.</p> : (
        <ul class="sc-list">{rows.map((r) => (
          <li class="sc-row"><span class="grow">{label[r.kind] || r.kind}{r.class ? ` · ${r.class}` : ''}{r.students ? ` · ${r.students} students` : ''}<br /><small class="muted">{new Date(r.created_at).toLocaleString()}</small></span>
            <b class={r.delta > 0 ? 'plus' : 'minus'}>{r.delta > 0 ? '+' : ''}{r.delta}</b></li>
        ))}</ul>
      ))}
    </section>
  );
}

function NewClassSheet({ open, onClose, onMade }) {
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function make() {
    setBusy(true); setError(null);
    try { await createClass(name.trim(), subject || null); setName(''); setSubject(''); onMade(); } catch (e) { setError(e); }
    setBusy(false);
  }
  return (
    <Sheet open={open} onClose={onClose} title="New class">
      <label>Class name<input value={name} maxLength={60} placeholder="AS Physics, Section B" onInput={(e) => setName(e.target.value)} /></label>
      <label>Subject (optional)
        <select value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">Any subject</option>
          {SUBJECT_META.map((s) => <option value={s.code}>{s.level} Level {s.name} ({s.code})</option>)}
        </select>
      </label>
      {error && <p class="form-err small">{error.message}</p>}
      <Btn class="block" disabled={busy || !name.trim()} onClick={make}>{busy ? 'Making…' : 'Make class'}</Btn>
    </Sheet>
  );
}

function FundSheet({ open, credits, onClose, onDone }) {
  const [amount, setAmount] = useState(10);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(null);
  useEffect(() => { if (open) { setReqId(null); setError(null); } }, [open]);
  async function move() {
    setBusy(true); setError(null);
    const id = reqId || newRequestId();
    setReqId(id);   // a retry reuses the same id, so the credits only move once
    try { await fundPool(Number(amount), id); onDone(); } catch (e) { setError(e); }
    setBusy(false);
  }
  return (
    <Sheet open={open} onClose={onClose} title="Add credits to your class pool">
      <p class="small">You have {credits} credits. Only credits you bought can move into the pool. To get credits for a whole school, contact us.</p>
      <label>Credits to move<input type="number" min="1" max="100000" value={amount} onInput={(e) => setAmount(e.target.value)} /></label>
      {error && <p class="form-err small">{error.message}</p>}
      <Btn class="block" disabled={busy || !(Number(amount) >= 1)} onClick={move}>{busy ? 'Moving…' : `Move ${Number(amount) || 0} credits`}</Btn>
    </Sheet>
  );
}

function ClassDetail({ cls, pool, onBack }) {
  const [codes, setCodes] = useState(cls.codes || []);
  const [members, setMembers] = useState(null);
  const [sel, setSel] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [giving, setGiving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [poolNow, setPoolNow] = useState(pool);
  const [copied, setCopied] = useState(null);
  const loadMembers = async () => { setError(null); try { setMembers(await classMembers(cls.id)); } catch (e) { setError(e); } };
  useEffect(() => { loadMembers(); }, []);
  const run = async (key, fn) => { setBusy(key); setError(null); try { await fn(); } catch (e) { setError(e); } setBusy(null); };
  const addCode = (kind, hours) => run(kind, async () => { const c = await makeClassCode(cls.id, kind, hours); setCodes([c, ...codes]); });
  const addMany = () => run('bulk', async () => { const list = await makeClassCodes(cls.id, 10); setCodes([...list, ...codes]); });
  const cancel = (code) => run(code, async () => { await revokeClassCode(code); setCodes(codes.filter((c) => c.code !== code)); });
  async function share(code) {
    const link = classJoinLink(code);
    const text = `Join my class "${cls.name}" on CAIE Cracker with the code ${code}: ${link}`;
    try {
      if (navigator.share) await navigator.share({ title: 'CAIE Cracker class', text, url: link });
      else { await navigator.clipboard.writeText(text); setCopied(code); setTimeout(() => setCopied(null), 2000); }
    } catch (_) { /* cancelled */ }
  }
  const allIds = (members || []).map((m) => m.user_id);
  const all = sel.length > 0 && sel.length === allIds.length;
  return (
    <>
      <button class="link-btn" onClick={onBack}>‹ All classes</button>
      <h3>{cls.name}</h3>
      {error && <ErrorBox error={error} />}
      <section class="card">
        <b>Join codes</b>
        <p class="muted small">A single use code works for one student for 30 days. A timed code works for anyone for as long as you pick.</p>
        <div class="sc-grid2">
          <Btn kind="secondary" disabled={!!busy || cls.archived} onClick={() => addCode('once')}>Single use code</Btn>
          <Btn kind="secondary" disabled={!!busy || cls.archived} onClick={() => addCode('timed', 72)}>Code for 3 days</Btn>
          <Btn kind="secondary" disabled={!!busy || cls.archived} onClick={() => addCode('timed', 24 * 14)}>Code for 2 weeks</Btn>
          <Btn kind="secondary" disabled={!!busy || cls.archived} onClick={addMany}>10 single use codes</Btn>
        </div>
        {codes.length > 0 && (
          <ul class="sc-list">{codes.map((c) => (
            <li class="sc-row">
              <div class="grow"><span class="sc-code">{c.code}</span><br /><small class="muted">{c.kind === 'once' ? 'One student' : c.uses_left ? `${c.uses_left} students` : 'Anyone'} · {timeLeft(c.expires_at)}</small></div>
              <Btn kind="ghost" onClick={() => share(c.code)}>{copied === c.code ? 'Copied' : 'Share'}</Btn>
              <Btn kind="ghost" disabled={busy === c.code} onClick={() => cancel(c.code)}>Cancel</Btn>
            </li>
          ))}</ul>
        )}
      </section>
      <section class="card">
        <div class="sc-row"><b class="grow">Students ({members?.length ?? '…'})</b>
          {members?.length > 0 && <button class="link-btn small" onClick={() => setSel(all ? [] : allIds)}>{all ? 'Clear' : 'Select all'}</button>}
        </div>
        {members && members.length === 0 && <p class="muted small">No students yet. Share a code to invite them.</p>}
        {members && members.length > 0 && (
          <ul class="sc-list">{members.map((m) => (
            <li><label class="sc-check">
              <input type="checkbox" checked={sel.includes(m.user_id)} onChange={() => setSel(sel.includes(m.user_id) ? sel.filter((x) => x !== m.user_id) : [...sel, m.user_id])} />
              <span class="grow"><b>{m.name}</b><br /><small class="muted">
                {m.answered_7d} questions this week{m.max_7d > 0 ? ` · ${Math.round((100 * m.marks_7d) / m.max_7d)}% of marks` : ''}{m.drills_7d ? ` · ${m.drills_7d} drills` : ''}{m.streak ? ` · ${m.streak} day streak` : ''}
              </small></span>
            </label></li>
          ))}</ul>
        )}
        {members?.length > 0 && (
          <div class="sc-grid2">
            <Btn disabled={!members.length} onClick={() => setGiving(true)}>{sel.length ? `Give credits to ${sel.length}` : 'Give credits to all'}</Btn>
            <Btn kind="ghost" disabled={!sel.length} onClick={() => setRemoving(true)}>Remove {sel.length || ''}</Btn>
          </div>
        )}
      </section>
      <Btn kind="ghost" class="block" disabled={!!busy} onClick={() => run('archive', async () => { await updateClass(cls.id, { archived: !cls.archived }); onBack(); })}>
        {cls.archived ? 'Bring this class back' : 'Archive this class'}
      </Btn>
      <GiveSheet open={giving} onClose={() => setGiving(false)} cls={cls} count={sel.length || members?.length || 0} users={sel} pool={poolNow}
        onDone={(r) => { setGiving(false); setPoolNow(r.pool ?? poolNow); setSel([]); loadMembers(); }} />
      <Sheet open={removing} onClose={() => setRemoving(false)} title={`Remove ${sel.length} student${sel.length === 1 ? '' : 's'}?`}>
        <p>They'll leave {cls.name}. Credits you already gave them stay theirs.</p>
        <Btn class="block" onClick={() => run('remove', async () => { await removeFromClass(cls.id, sel); setRemoving(false); setSel([]); loadMembers(); })}>Remove</Btn>
        <Btn kind="ghost" class="block" onClick={() => setRemoving(false)}>Keep them</Btn>
      </Sheet>
    </>
  );
}

function GiveSheet({ open, onClose, cls, count, users, pool, onDone }) {
  const [each, setEach] = useState(5);
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(null);
  useEffect(() => { if (open) { setReqId(null); setError(null); } }, [open]);
  const total = count * (Number(each) || 0);
  async function give() {
    setBusy(true); setError(null);
    const id = reqId || newRequestId();
    setReqId(id);   // a retry after a dropped connection reuses the same id, so nobody is paid twice
    try { onDone(await allocateCredits(cls.id, users, Number(each), note.trim(), id)); } catch (e) { setError(e); }
    setBusy(false);
  }
  return (
    <Sheet open={open} onClose={onClose} title={`Give credits to ${count} student${count === 1 ? '' : 's'}`}>
      <label>Credits for each student<input type="number" min="1" max="100" value={each} onInput={(e) => setEach(e.target.value)} /></label>
      <label>Note they'll see (optional)<input value={note} maxLength={120} placeholder={`From your teacher, ${cls.name}`} onInput={(e) => setNote(e.target.value)} /></label>
      <p class="small">Total {total} of the {pool} credits in your pool.</p>
      {error && <p class="form-err small">{error.message}</p>}
      <Btn class="block" disabled={busy || total < 1 || total > pool} onClick={give}>{busy ? 'Giving…' : total > pool ? 'Not enough credits in your pool' : `Give ${total} credits`}</Btn>
    </Sheet>
  );
}
