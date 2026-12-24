import { useEffect, useMemo, useState } from 'preact/hooks';
import { DIFFICULTY, PAPERS, SUBJECTS, localDate } from '../api.js';
import { Btn, Ring, Sheet } from '../ui.jsx';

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

export function TopBar({ subject, setSubject, profile, stats }) {
  const [pick, setPick] = useState(false);
  const s = SUBJECTS.find((x) => x.code === subject) || SUBJECTS[0];
  const today = (stats?.daily || []).find((d) => d.day === localDate());
  const todayXp = Number(today?.xp || 0);
  const goal = profile?.daily_goal_xp || 30;
  return (
    <header class="topbar">
      <button class="subject-pill" onClick={() => setPick(true)} aria-label="Change subject">
        <span class="emoji">{s.emoji}</span><span>{s.short}</span><span class="caret">▾</span>
      </button>
      <div class="topbar-stats">
        <span class="stat streak" title="Day streak">🔥 {profile?.streak || 0}</span>
        <span class="stat xp" title="Total XP">⚡ {profile?.xp || 0}</span>
        <Ring value={todayXp / goal} size={34} stroke={4} color="#ff9600"><span class="ring-txt">🎯</span></Ring>
      </div>
      <SubjectSheet open={pick} subject={subject} onPick={(c) => { setSubject(c); setPick(false); }} onClose={() => setPick(false)} />
    </header>
  );
}

export function SubjectSheet({ open, subject, onPick, onClose }) {
  return (
    <Sheet open={open} onClose={onClose} title="Choose a subject">
      <div class="subject-list">
        {SUBJECTS.map((x) => (
          <button class={`subject-row ${x.code === subject ? 'on' : ''}`} onClick={() => onPick(x.code)} style={{ '--accent': x.color }}>
            <span class="subject-icon">{x.emoji}</span>
            <span><b>{x.name}</b><br /><small class="muted">{x.code}</small></span>
          </button>
        ))}
      </div>
    </Sheet>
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
  useEffect(() => {
    if (open) { setSubj(subj0); setUnitId(unit0?.id ?? null); setTopicId(null); setComponents([]); setKind(null); setDiff('mixed'); }
  }, [open, subj0, unit0?.id]);
  if (!open) return null;
  const units = subjectUnits(topics, subject);
  const unit = units.find((u) => u.id === unitId) || null;
  const d = DIFFICULTY.find((x) => x.id === diff);
  const base = { subject, unitId, topicId, components, kind };
  const avail = countReady(ready, { ...base, dmin: d.min, dmax: d.max });
  const papers = Object.entries(PAPERS[subject] || {}).map(([c, label]) => ({ c: Number(c), label }));
  const togglePaper = (c) => setComponents(components.includes(c) ? components.filter((x) => x !== c) : [...components, c]);

  return (
    <Sheet open={open} onClose={onClose} title={unit ? `${unit.code}. ${unit.title}` : 'Build a quiz'}>
      {!unit0 && (
        <>
          <h3 class="label">Subject</h3>
          <div class="seg three">
            {SUBJECTS.map((x) => (
              <button class={`seg-btn ${subject === x.code ? 'on' : ''}`} onClick={() => { setSubj(x.code); setUnitId(null); setTopicId(null); setComponents([]); setSubject && setSubject(x.code); }}>
                <span>{x.emoji}</span>{x.short}
              </button>
            ))}
          </div>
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

      {!unit0 && (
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

      <Btn class="block" disabled={!avail} onClick={() => onStart({
        mode: 'lesson', subject, unitId, topicId, dmin: d.min, dmax: d.max, limit: len, components, kind,
        title: topicId ? unit?.children.find((t) => t.id === topicId)?.title : unit ? unit.title : `${SUBJECTS.find((x) => x.code === subject).short} quiz`,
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
  const s = SUBJECTS.find((x) => x.code === subject);
  const totalReady = countReady(ready, { subject });
  const mistakes = (stats?.by_topic || []).filter((t) => t.subject_code === subject).reduce((a, t) => a + Number(t.open_mistakes || 0), 0);

  return (
    <div class="screen learn">
      <section class="subject-hero" style={{ '--accent': s.color }}>
        <div class="subject-icon big">{s.emoji}</div>
        <div class="hero-text">
          <h2>{s.name}</h2>
          <p class="muted small">{totalReady.toLocaleString()} past-paper questions, 2017 to 2026</p>
        </div>
      </section>
      <div class="quick">
        <Btn onClick={() => setQuiz(true)}>Build a quiz</Btn>
        <Btn kind="secondary" disabled={!mistakes} onClick={() => onStart({ mode: 'review', subject, title: 'Review mistakes', qmode: 'mistakes', limit: 10 })}>
          Review mistakes{mistakes ? ` (${mistakes})` : ''}
        </Btn>
      </div>

      <h3 class="section-title">Your path</h3>
      <p class="muted small">Tap a unit to practise it. Each ring fills as you score marks.</p>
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
                  <span class="node-face">{n ? (crown ? '👑' : u.code) : '🔒'}</span>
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
