import { useEffect, useMemo, useState } from 'preact/hooks';
import { AVAILABLE, DIFFICULTY, LEVEL_NAME, SUBJECTS, papersFor, subjectMeta } from '../api.js';
import { readCache } from '../api/engine.js';
import { Btn, Ring, Sheet, SubjectTile, Toggle, getPrefs, setPrefs } from '../ui.jsx';
import { Icon } from '../icons-more.jsx';

export function subjectUnits(topics, subject) {
  const units = topics.filter((t) => t.subject_code === subject && !t.parent_id);
  const kids = new Map();
  topics.forEach((t) => {
    if (t.subject_code === subject && t.parent_id) {
      if (!kids.has(t.parent_id)) kids.set(t.parent_id, []);
      kids.get(t.parent_id).push(t);
    }
  });
  return units.map((u) => ({ ...u, children: kids.get(u.id) || [] }));
}

export function countReady(ready, { subject, unitId = null, topicId = null, dmin = 1, dmax = 5, components = null, kind = null }) {
  return ready
    .filter((r) => (subject == null || r.subject_code === subject)
      && (unitId == null || r.unit_id === unitId) && (topicId == null || r.topic_id === topicId)
      && (r.difficulty ?? 3) >= dmin && (r.difficulty ?? 3) <= dmax
      && (!components || !components.length || components.includes(r.component))
      && (!kind || (kind === 'mcq' ? r.is_mcq : !r.is_mcq)))
    .reduce((a, r) => a + r.n, 0);
}

export function unitMastery(stats, unitId) {
  const rows = (stats?.by_topic || []).filter((t) => t.unit_id === unitId);
  const max = rows.reduce((a, r) => a + Number(r.max || 0), 0);
  const marks = rows.reduce((a, r) => a + Number(r.marks || 0), 0);
  return max ? marks / max : null;
}

export function unitMaxMarks(stats, unitId) {
  return (stats?.by_topic || []).filter((t) => t.unit_id === unitId).reduce((a, r) => a + Number(r.max || 0), 0);
}

export function TopBar({ subject, setSubject, profile, stats, onAddSubject, credits = null }) {
  const [pick, setPick] = useState(false);
  const s = SUBJECTS.find((x) => x.code === subject) || SUBJECTS[0];
  // Today's minutes against the daily goal, from the cached Home payload (no extra call here).
  const home = readCache('home_v1', profile?.user_id);
  const goal = home?.goal_minutes || profile?.daily_goal_min || 15;
  const mins = home?.today_minutes || 0;
  return (
    <header class="topbar">
      <button class="subject-pill" onClick={() => setPick(true)} aria-label="Change subject">
        <SubjectTile subject={s} size={24} /><span>{s.short}</span>{hasBothLevels() && <span class={`lvl lvl-${s.level}`}>{s.level === 'O' ? 'O' : 'A'}</span>}<span class="caret">▾</span>
      </button>
      <div class="topbar-stats">
        <span class="stat streak" title="Day streak">🔥 {profile?.streak || 0}</span>
        <span title={`${mins} of ${goal} minutes today`} aria-label={`${mins} of ${goal} minutes today`}><Ring value={mins / goal} size={34} stroke={4} color="#ff9600"><span class="ring-txt">{mins}</span></Ring></span>
        {credits != null && <CreditPill credits={credits} />}
      </div>
      <SubjectSheet open={pick} subject={subject} onPick={(c) => { setSubject(c); setPick(false); }} onClose={() => setPick(false)}
        onAdd={onAddSubject ? (c) => { onAddSubject(c); setPick(false); } : null} />
    </header>
  );
}

// Credits are the app's one currency: always visible, tap to see how to earn or buy more.
export function CreditPill({ credits }) {
  return <a class="credit-pill" href="#/store" title="Your credits" aria-label={`${credits} credits`}><span class="gem">💎</span><b>{credits}</b></a>;
}

// Top ribbon for screens without a subject picker.
export function Ribbon({ profile, credits }) {
  return (
    <header class="topbar ribbon">
      <div class="ribbon-brand"><img src="./icon.svg" alt="" width="28" height="28" /><b>CAIE Cracker</b></div>
      <div class="topbar-stats">
        <span class="stat streak" title="Day streak">🔥 {profile?.streak || 0}</span>
        <CreditPill credits={credits ?? 0} />
      </div>
    </header>
  );
}

const hasBothLevels = () => new Set(SUBJECTS.map((x) => x.level)).size > 1;
export const subjectGroups = () => ['O', 'A'].map((l) => ({ level: l, list: SUBJECTS.filter((x) => (x.level || 'A') === l) })).filter((g) => g.list.length);

export function SubjectSheet({ open, subject, onPick, onClose, onAdd = null, startAdding = false }) {
  const [adding, setAdding] = useState(!!startAdding);
  useEffect(() => { if (!open) setAdding(!!startAdding); }, [open]);
  const groups = subjectGroups();
  const mine = new Set(SUBJECTS.map((x) => x.code));
  const more = ['O', 'A'].map((l) => ({ level: l, list: AVAILABLE.filter((x) => (x.level || 'A') === l && !mine.has(x.code)) })).filter((g) => g.list.length);
  if (adding) {
    return (
      <Sheet open={open} onClose={onClose} title="Add a subject">
        {more.length === 0 && <p class="muted">You already have every subject that's available.</p>}
        {more.map((g) => (
          <div class="subject-group">
            <h3 class="label">{LEVEL_NAME[g.level]}</h3>
            <div class="subject-list">
              {g.list.map((x) => (
                <button class="subject-row" onClick={() => onAdd(x.code)} style={{ '--accent': x.color }}>
                  <SubjectTile subject={x} size={36} />
                  <span class="grow"><b>{x.name}</b><br /><small class="muted">{x.code}</small></span>
                  <span class="chip small">Add</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        <Btn kind="ghost" class="block" onClick={() => setAdding(false)}>Back</Btn>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title="Choose a subject">
      {groups.map((g) => (
        <div class="subject-group">
          {groups.length > 1 && <h3 class="label">{LEVEL_NAME[g.level]}</h3>}
          <div class="subject-list">
            {g.list.map((x) => (
              <button class={`subject-row ${x.code === subject ? 'on' : ''}`} onClick={() => onPick(x.code)} style={{ '--accent': x.color }}>
                <SubjectTile subject={x} size={36} />
                <span class="grow"><b>{x.name}</b><br /><small class="muted">{x.code}{x.ready ? ` · ${Number(x.ready).toLocaleString()} questions` : ''}</small></span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {onAdd && more.length > 0 && <Btn kind="secondary" class="add-subject" onClick={() => setAdding(true)}>＋ Add a subject</Btn>}
    </Sheet>
  );
}

// Compact subject chooser for sheets: buttons for up to three subjects, a grouped list beyond that.
function SubjectChooser({ value, onChange }) {
  if (SUBJECTS.length <= 3) {
    return (
      <div class="seg three">
        {SUBJECTS.map((x) => (
          <button class={`seg-btn ${value === x.code ? 'on' : ''}`} onClick={() => onChange(x.code)}><SubjectTile subject={x} size={20} />{x.short}</button>
        ))}
      </div>
    );
  }
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Subject">
      {subjectGroups().map((g) => (
        <optgroup label={LEVEL_NAME[g.level]}>
          {g.list.map((x) => <option value={x.code}>{x.name} ({x.code})</option>)}
        </optgroup>
      ))}
    </select>
  );
}

const KINDS = [
  { id: null, label: 'All' },
  { id: 'mcq', label: 'Multiple choice' },
  { id: 'written', label: 'Written' },
];
const LENGTHS = [5, 10, 15];

// One sheet for every quiz: pick paper, question type, difficulty, topic and length.
export function QuizSheet({ open, onClose, onStart, ready, topics, subject: subj0, unit: unit0 = null, setSubject }) {
  const [subject, setSubj] = useState(subj0);
  const [unitId, setUnitId] = useState(unit0?.id ?? null);
  const [topicId, setTopicId] = useState(null);
  const [components, setComponents] = useState([]);
  const [kind, setKind] = useState(null);
  const [diff, setDiff] = useState('mixed');
  const [len, setLen] = useState(10);
  const [prefs, setP] = useState(getPrefs());
  const pref = (patch) => setP(setPrefs(patch));
  useEffect(() => {
    if (open) { setSubj(subj0); setUnitId(unit0?.id ?? null); setTopicId(null); setComponents([]); setKind(null); setDiff('mixed'); }
  }, [open, subj0, unit0?.id]);
  if (!open) return null;
  const units = subjectUnits(topics, subject);
  const unit = units.find((u) => u.id === unitId) || null;
  const d = DIFFICULTY.find((x) => x.id === diff);
  const base = { subject, unitId, topicId, components, kind };
  const avail = countReady(ready, { ...base, dmin: d.min, dmax: d.max });
  const papers = Object.entries(papersFor(subject, ready)).map(([c, label]) => ({ c: Number(c), label }));
  const togglePaper = (c) => setComponents(components.includes(c) ? components.filter((x) => x !== c) : [...components, c]);

  return (
    <Sheet open={open} onClose={onClose} title={unit ? `${unit.code}. ${unit.title}` : 'Build a quiz'}>
      {!unit0 && (
        <>
          <h3 class="label">Subject</h3>
          <SubjectChooser value={subject} onChange={(c) => { setSubj(c); setUnitId(null); setTopicId(null); setComponents([]); setKind(null); setSubject && setSubject(c); }} />
        </>
      )}

      <h3 class="label">Paper</h3>
      <div class="chips">
        <button class={`chip ${components.length === 0 ? 'on' : ''}`} onClick={() => setComponents([])}>Any paper</button>
        {papers.map((p) => {
          const n = countReady(ready, { ...base, components: [p.c] });
          return <button class={`chip ${components.includes(p.c) ? 'on' : ''}`} disabled={!n} onClick={() => togglePaper(p.c)}>{p.label} <small>{n}</small></button>;
        })}
      </div>

      <h3 class="label">Question type</h3>
      <div class="seg three">
        {KINDS.map((k) => {
          const n = countReady(ready, { ...base, kind: k.id });
          return <button class={`seg-btn ${kind === k.id ? 'on' : ''}`} disabled={!n} onClick={() => setKind(k.id)}>{k.label}<small>{n}</small></button>;
        })}
      </div>

      <h3 class="label">Difficulty</h3>
      <div class="seg">
        {DIFFICULTY.map((x) => {
          const n = countReady(ready, { ...base, dmin: x.min, dmax: x.max });
          return <button class={`seg-btn ${diff === x.id ? 'on' : ''}`} onClick={() => setDiff(x.id)}>{x.label}<small>{n}</small></button>;
        })}
      </div>

      {!unit0 && units.length > 0 && (
        <>
          <h3 class="label">Unit</h3>
          <select value={unitId ?? ''} onChange={(e) => { setUnitId(e.target.value ? Number(e.target.value) : null); setTopicId(null); }}>
            <option value="">All units</option>
            {units.map((u) => <option value={u.id} disabled={!countReady(ready, { subject, unitId: u.id })}>{u.code}. {u.title}</option>)}
          </select>
        </>
      )}

      {unit && unit.children.length > 0 && (
        <>
          <h3 class="label">Topic</h3>
          <div class="chips">
            <button class={`chip ${topicId == null ? 'on' : ''}`} onClick={() => setTopicId(null)}>Whole unit</button>
            {unit.children.map((t) => {
              const n = countReady(ready, { ...base, topicId: t.id });
              return <button class={`chip ${topicId === t.id ? 'on' : ''}`} disabled={!n} onClick={() => setTopicId(t.id)}>{t.code} {t.title} <small>{n}</small></button>;
            })}
          </div>
        </>
      )}

      <h3 class="label">Length</h3>
      <div class="seg three">
        {LENGTHS.map((l) => <button class={`seg-btn ${len === l ? 'on' : ''}`} onClick={() => setLen(l)}>{l} questions</button>)}
      </div>

      <h3 class="label">Marking</h3>
      <div class="toggles">
        <Toggle on={prefs.instantQuiz} onChange={(v) => pref({ instantQuiz: v })} label="Instant marking"
          hint={prefs.instantQuiz ? 'See the answer after each question' : 'Answer everything first, then mark at the end'} />
        <Toggle on={prefs.ai} onChange={(v) => pref({ ai: v })} label="AI check" hint="Offer an AI check of written answers (uses credits)" />
      </div>

      <Btn class="block" disabled={!avail} onClick={() => onStart({
        mode: 'lesson', subject, unitId, topicId, dmin: d.min, dmax: d.max, limit: len, components, kind,
        instant: prefs.instantQuiz, ai: prefs.ai,
        title: topicId ? unit?.children.find((t) => t.id === topicId)?.title : unit ? unit.title : `${subjectMeta(subject).short} quiz`,
      })}>
        {avail ? `Start · ${Math.min(len, avail)} questions` : 'No questions match these choices'}
      </Btn>
    </Sheet>
  );
}

export function Learn({ subject, topics, ready, stats, onStart, go }) {
  const units = useMemo(() => subjectUnits(topics, subject), [topics, subject]);
  const [open, setOpen] = useState(null);
  const [quiz, setQuiz] = useState(false);
  const s = subjectMeta(subject);
  const totalReady = countReady(ready, { subject });
  const byPaper = Object.entries(papersFor(subject, ready)).map(([c, label]) => ({ c: Number(c), label, n: countReady(ready, { subject, components: [Number(c)] }) })).filter((p) => p.n);
  const mistakes = (stats?.by_topic || []).filter((t) => t.subject_code === subject).reduce((a, t) => a + Number(t.open_mistakes || 0), 0);

  return (
    <div class="screen learn">
      <section class="subject-hero" style={{ '--accent': s.color }}>
        <SubjectTile subject={s} size={56} />
        <div class="hero-text">
          <h2>{s.level === 'O' ? 'O Level ' : ''}{s.name}</h2>
          <p class="muted small">{totalReady.toLocaleString()} past-paper questions ready · {s.code}</p>
        </div>
      </section>
      <div class="quick">
        <Btn onClick={() => setQuiz(true)}>Build a quiz</Btn>
        <Btn kind="secondary" disabled={!mistakes} onClick={() => onStart({ mode: 'review', subject, title: 'Review mistakes', qmode: 'mistakes', limit: 10 })}>
          Review mistakes{mistakes ? ` (${mistakes})` : ''}
        </Btn>
      </div>

      {['9702', '9701', '9700'].includes(subject) && go && <button class="menu-row card" onClick={() => go('drills?subject=' + subject)}><span>Practical drills: quick 1 minute practice for Paper 3</span><b>›</b></button>}

      {units.length === 0 && (
        <>
          <h3 class="section-title">Practise by paper</h3>
          <p class="muted small">Topic lessons for this subject are on the way. Pick a paper to get 10 of its questions.</p>
          <div class="paper-picks">
            {byPaper.map((p) => (
              <button class="paper-pick" style={{ '--accent': s.color }}
                onClick={() => onStart({ mode: 'lesson', subject, components: [p.c], limit: 10, title: p.label.split(' · ')[1] || p.label })}>
                <b>{p.label}</b><small class="muted">{p.n.toLocaleString()} questions</small>
              </button>
            ))}
          </div>
        </>
      )}
      {units.length > 0 && <h3 class="section-title">Your path</h3>}
      {units.length > 0 && <p class="muted small">Tap a unit to practise it. Each ring fills as you score marks.</p>}
      <div class="path">
        {units.map((u, i) => {
          const n = countReady(ready, { subject, unitId: u.id });
          const m = unitMastery(stats, u.id);
          const crown = m != null && m >= 0.8 && unitMaxMarks(stats, u.id) >= 8;
          const offset = [0, 1, 2, 1, 0, -1, -2, -1][i % 8];
          return (
            <div class="path-row" style={{ '--off': offset }}>
              <button class={`node ${n ? '' : 'locked'} ${crown ? 'gold' : ''}`} style={{ '--accent': s.color }}
                onClick={() => n && setOpen(u)} aria-label={u.title}>
                <Ring value={m ?? 0} size={78} stroke={6} color={crown ? '#ffc800' : s.color}>
                  <span class="node-face">{n ? (crown ? <Icon name="trophy" size={20} label="Mastered" /> : u.code) : <Icon name="lock" size={20} label="Locked" />}</span>
                </Ring>
              </button>
              <div class="node-label">
                <b>{u.title}</b>
                <small class="muted">{n ? `${n} questions${m != null ? ` · ${Math.round(m * 100)}%` : ''}` : 'Coming soon'} · {u.level}</small>
              </div>
            </div>
          );
        })}
      </div>

      <QuizSheet open={!!open} unit={open} subject={subject} ready={ready} topics={topics} onClose={() => setOpen(null)} onStart={(c) => { setOpen(null); onStart(c); }} />
      <QuizSheet open={quiz} subject={subject} ready={ready} topics={topics} onClose={() => setQuiz(false)} onStart={(c) => { setQuiz(false); onStart(c); }} />
    </div>
  );
}
