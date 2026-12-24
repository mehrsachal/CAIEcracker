import { useMemo } from 'preact/hooks';
import { SUBJECTS, localDate } from '../api.js';
import { Bar, Btn, Spinner } from '../ui.jsx';
import { countReady, subjectUnits } from './Learn.jsx';

const TYPE_NAMES = {
  definition: 'Definitions', calculation: 'Calculations', explanation: 'Explanations', sketch: 'Sketches and graphs',
  derivation: '“Show that” derivations', mcq: 'Multiple choice', description: 'Descriptions', practical: 'Practical skills',
};

function tone(acc) {
  if (acc == null) return 'var(--line-strong)';
  if (acc >= 80) return 'var(--green)';
  if (acc >= 60) return 'var(--yellow)';
  return 'var(--red)';
}

export function weakSpots(stats, subject) {
  return (stats?.by_topic || [])
    .filter((t) => t.subject_code === subject && Number(t.max) >= 2)
    .map((t) => ({ ...t, score: (Number(t.marks) + 1) / (Number(t.max) + 2) }))
    .filter((t) => Number(t.accuracy) < 70 || Number(t.open_mistakes) > 0)
    .sort((a, b) => a.score - b.score)
    .slice(0, 6);
}

export function Progress({ subject, stats, topics, ready, profile, onStart }) {
  const s = SUBJECTS.find((x) => x.code === subject);
  const units = useMemo(() => subjectUnits(topics, subject), [topics, subject]);
  if (!stats) return <div class="screen"><Spinner label="Loading your progress…" /></div>;

  const mine = (stats.by_topic || []).filter((t) => t.subject_code === subject);
  const marks = mine.reduce((a, t) => a + Number(t.marks), 0);
  const max = mine.reduce((a, t) => a + Number(t.max), 0);
  const acc = max ? Math.round((marks / max) * 100) : null;
  const weak = weakSpots(stats, subject);
  const byUnit = units.map((u) => {
    const rows = mine.filter((t) => t.unit_id === u.id);
    const m = rows.reduce((a, t) => a + Number(t.marks), 0);
    const x = rows.reduce((a, t) => a + Number(t.max), 0);
    return { u, acc: x ? Math.round((m / x) * 100) : null, tries: rows.reduce((a, t) => a + Number(t.attempts), 0), ready: countReady(ready, { subject, unitId: u.id }) };
  });
  const untried = byUnit.filter((r) => r.ready > 0 && r.tries === 0);
  const types = (stats.by_type || []).filter((t) => t.attempts > 0 && (!t.subject_code || t.subject_code === subject)).sort((a, b) => a.accuracy - b.accuracy);

  // last 35 days activity grid
  const daily = new Map((stats.daily || []).map((d) => [d.day, Number(d.xp)]));
  const days = [];
  for (let k = 34; k >= 0; k--) {
    const d = new Date(); d.setDate(d.getDate() - k);
    const key = localDate(d);
    days.push({ key, xp: daily.get(key) || 0 });
  }
  const goal = profile?.daily_goal_xp || 30;

  return (
    <div class="screen progress">
      <h2>Your progress · {s.short}</h2>
      <div class="result-tiles">
        <div class="tile acc"><small>Accuracy</small><b>{acc == null ? '–' : `${acc}%`}</b></div>
        <div class="tile xp"><small>Total XP</small><b>{profile?.xp || 0}</b></div>
        <div class="tile streak"><small>Best streak</small><b>🔥 {profile?.best_streak || 0}</b></div>
      </div>

      <section class="card">
        <h3>Last 5 weeks</h3>
        <div class="heat">
          {days.map((d) => <span class="heat-cell" title={`${d.key}: ${d.xp} XP`} style={{ opacity: d.xp ? 0.35 + Math.min(1, d.xp / goal) * 0.65 : 1, background: d.xp ? 'var(--green)' : 'var(--line)' }} />)}
        </div>
      </section>

      <section class="card weak">
        <h3>🎯 Weak spots</h3>
        {weak.length === 0 ? (
          <p class="muted small">{mine.length ? 'No weak topics right now. Nice! Try harder questions to find new ones.' : 'Do a few lessons and your weakest topics will show up here.'}</p>
        ) : (
          <ul class="weak-list">
            {weak.map((t) => (
              <li>
                <div class="weak-info">
                  <b>{t.topic_code} {t.topic_title}</b>
                  <small class="muted">{t.unit_title} · {t.marks}/{t.max} marks{Number(t.open_mistakes) ? ` · ${t.open_mistakes} to retry` : ''}</small>
                  <Bar value={t.accuracy} color={tone(Number(t.accuracy))} />
                </div>
                <Btn kind="secondary" onClick={() => onStart({ mode: 'weak', subject, topicId: t.topic_id, unitId: t.unit_id, dmin: 1, dmax: 5, limit: 6, title: `Weak spot: ${t.topic_title}`, qmode: Number(t.open_mistakes) ? 'mistakes' : 'new' })}>Practise</Btn>
              </li>
            ))}
          </ul>
        )}
      </section>

      {types.length > 0 && (
        <section class="card">
          <h3>By question type</h3>
          {types.map((t) => (
            <div class="row-bar"><span>{TYPE_NAMES[t.question_type] || t.question_type || 'Other'}</span><Bar value={t.accuracy} color={tone(Number(t.accuracy))} /><b>{t.accuracy}%</b></div>
          ))}
          {types[0] && Number(types[0].accuracy) < 60 && <p class="small muted">You lose the most marks on {(TYPE_NAMES[types[0].question_type] || types[0].question_type || 'these').toLowerCase()}. Read the examiner's comments after each one.</p>}
        </section>
      )}

      {(stats.by_difficulty || []).filter((d) => d.difficulty != null && (!d.subject_code || d.subject_code === subject)).length > 0 && (
        <section class="card">
          <h3>By difficulty</h3>
          {(stats.by_difficulty || []).filter((d) => d.difficulty != null && (!d.subject_code || d.subject_code === subject)).map((d) => (
            <div class="row-bar"><span>{d.difficulty <= 2 ? 'Easy' : d.difficulty === 3 ? 'Medium' : 'Hard'} (level {d.difficulty})</span><Bar value={d.accuracy} color={tone(Number(d.accuracy))} /><b>{d.accuracy}%</b></div>
          ))}
        </section>
      )}

      <section class="card">
        <h3>Units</h3>
        {byUnit.filter((r) => r.tries > 0).length === 0 && <p class="muted small">Your units appear here once you've answered a few questions.</p>}
        {byUnit.filter((r) => r.tries > 0).map((r) => (
          <div class="row-bar"><span>{r.u.code}. {r.u.title}</span><Bar value={r.acc ?? 0} color={tone(r.acc)} /><b>{r.acc == null ? '–' : `${r.acc}%`}</b></div>
        ))}
        {untried.length > 0 && <p class="small muted">{untried.length} unit{untried.length === 1 ? '' : 's'} not tried yet. Open Learn to start one.</p>}
      </section>

      {(stats.recent || []).length > 0 && (
        <section class="card">
          <h3>Recent sessions</h3>
          <ul class="recent">
            {stats.recent.filter((r) => r.subject_code === subject).map((r) => (
              <li><span>{r.mode === 'paper' ? '📄' : r.mode === 'review' ? '🔁' : r.mode === 'weak' ? '🎯' : '⭐'}</span>
                <span class="small">{r.mode === 'paper' ? r.paper_code : r.mode}</span>
                <span class="small muted">{new Date(r.finished_at).toLocaleDateString()}</span>
                <b>{Number(r.marks_awarded)}/{Number(r.marks_max)}</b></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
