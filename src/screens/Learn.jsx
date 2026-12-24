import { useMemo, useState } from 'preact/hooks';
import { DIFFICULTY, SUBJECTS, localDate } from '../api.js';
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

export function countReady(ready, { subject, unitId, topicId, dmin = 1, dmax = 5 }) {
  return ready
    .filter((r) => r.subject_code === subject && (unitId == null || r.unit_id === unitId) && (topicId == null || r.topic_id === topicId)
      && (r.difficulty ?? 3) >= dmin && (r.difficulty ?? 3) <= dmax)
    .reduce((a, r) => a + r.n, 0);
}

export function unitMastery(stats, unitId) {
  const rows = (stats?.by_topic || []).filter((t) => t.unit_id === unitId);
  const max = rows.reduce((a, r) => a + Number(r.max || 0), 0);
  const marks = rows.reduce((a, r) => a + Number(r.marks || 0), 0);
  return max ? marks / max : null;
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
        <Ring value={todayXp / goal} size={34} stroke={4} color="#ff9600"><span class="ring-txt">{Math.min(99, Math.round((todayXp / goal) * 100))}</span></Ring>
      </div>
      <Sheet open={pick} onClose={() => setPick(false)} title="Choose a subject">
        <div class="subject-list">
          {SUBJECTS.map((x) => (
            <button class={`subject-row ${x.code === subject ? 'on' : ''}`} onClick={() => { setSubject(x.code); setPick(false); }}>
              <span class="emoji big">{x.emoji}</span>
              <span><b>{x.name}</b><br /><small class="muted">{x.code}</small></span>
            </button>
          ))}
        </div>
      </Sheet>
    </header>
  );
}

export function Learn({ subject, topics, ready, stats, profile, onStart, go }) {
  const units = useMemo(() => subjectUnits(topics, subject), [topics, subject]);
  const [open, setOpen] = useState(null);
  const s = SUBJECTS.find((x) => x.code === subject);
  const totalReady = countReady(ready, { subject });
  const today = (stats?.daily || []).find((d) => d.day === localDate());
  const goal = profile?.daily_goal_xp || 30;
  const mistakes = (stats?.by_topic || []).reduce((a, t) => a + Number(t.open_mistakes || 0), 0);
  const weak = (stats?.by_topic || []).filter((t) => Number(t.max) >= 2 && Number(t.accuracy) < 65);

  return (
    <div class="screen learn">
      <section class="hello card" style={{ '--accent': s.color }}>
        <div>
          <h2>{s.name}</h2>
          <p class="muted">{totalReady} past-paper questions ready · daily goal {Number(today?.xp || 0)}/{goal} XP</p>
        </div>
        <div class="quick">
          <Btn kind="secondary" disabled={!mistakes} onClick={() => onStart({ mode: 'review', subject, title: 'Review mistakes', qmode: 'mistakes', limit: 8 })}>
            🔁 Mistakes{mistakes ? ` (${mistakes})` : ''}
          </Btn>
          <Btn kind="secondary" disabled={!weak.length} onClick={() => go('progress')}>🎯 Weak spots{weak.length ? ` (${weak.length})` : ''}</Btn>
        </div>
      </section>

      {totalReady === 0 && (
        <div class="card notice">Questions for {s.name} are still being added. Physics has a full sample paper ready now.</div>
      )}

      <div class="path">
        {units.map((u, i) => {
          const n = countReady(ready, { subject, unitId: u.id });
          const m = unitMastery(stats, u.id);
          const offset = [0, 1, 2, 1, 0, -1, -2, -1][i % 8];
          return (
            <div class="path-row" style={{ '--off': offset }}>
              <button class={`node ${n ? '' : 'locked'} ${m != null && m >= 0.8 ? 'gold' : ''}`} style={{ '--accent': s.color }}
                onClick={() => setOpen(u)} aria-label={`${u.title}`}>
                <Ring value={m ?? 0} size={78} stroke={6} color={m != null && m >= 0.8 ? '#ffc800' : s.color}>
                  <span class="node-face">{n ? (m != null && m >= 0.8 ? '👑' : '★') : '🔒'}</span>
                </Ring>
              </button>
              <div class="node-label">
                <b>{u.code}. {u.title}</b>
                <small class="muted">{n ? `${n} questions${m != null ? ` · ${Math.round(m * 100)}% mastered` : ''}` : 'Coming soon'} · {u.level}</small>
              </div>
            </div>
          );
        })}
      </div>

      <UnitSheet unit={open} subject={subject} ready={ready} stats={stats} onClose={() => setOpen(null)} onStart={(cfg) => { setOpen(null); onStart(cfg); }} />
    </div>
  );
}

function UnitSheet({ unit, subject, ready, stats, onClose, onStart }) {
  const [topicId, setTopicId] = useState(null);
  const [diff, setDiff] = useState('mixed');
  if (!unit) return null;
  const d = DIFFICULTY.find((x) => x.id === diff);
  const avail = countReady(ready, { subject, unitId: unit.id, topicId, dmin: d.min, dmax: d.max });
  const topicStats = new Map((stats?.by_topic || []).map((t) => [t.topic_id, t]));
  const close = () => { setTopicId(null); setDiff('mixed'); onClose(); };
  return (
    <Sheet open={!!unit} onClose={close} title={`${unit.code}. ${unit.title}`}>
      {unit.description && <p class="muted small">{unit.description}</p>}
      <h3 class="label">Topic</h3>
      <div class="chips">
        <button class={`chip ${topicId == null ? 'on' : ''}`} onClick={() => setTopicId(null)}>All ({countReady(ready, { subject, unitId: unit.id })})</button>
        {unit.children.map((t) => {
          const n = countReady(ready, { subject, topicId: t.id });
          const ts = topicStats.get(t.id);
          return (
            <button class={`chip ${topicId === t.id ? 'on' : ''}`} disabled={!n} onClick={() => setTopicId(t.id)}>
              {t.code} {t.title} {n ? `(${n})` : ''}{ts ? ` · ${ts.accuracy ?? 0}%` : ''}
            </button>
          );
        })}
      </div>
      <h3 class="label">Difficulty</h3>
      <div class="seg">
        {DIFFICULTY.map((x) => {
          const n = countReady(ready, { subject, unitId: unit.id, topicId, dmin: x.min, dmax: x.max });
          return <button class={`seg-btn ${diff === x.id ? 'on' : ''}`} onClick={() => setDiff(x.id)}>{x.label}<small>{n}</small></button>;
        })}
      </div>
      <Btn class="block" disabled={!avail} onClick={() => onStart({
        mode: 'lesson', subject, unitId: unit.id, topicId, dmin: d.min, dmax: d.max, limit: 6,
        title: topicId ? unit.children.find((t) => t.id === topicId)?.title : unit.title,
      })}>
        {avail ? `Start lesson · ${Math.min(6, avail)} questions` : 'No questions here yet'}
      </Btn>
    </Sheet>
  );
}
