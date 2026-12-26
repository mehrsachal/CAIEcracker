import { useEffect, useMemo, useState } from 'preact/hooks';
import { SUBJECTS, loadMySessions, loadReview, subjectMeta } from '../api.js';
import { readCache } from '../api/engine.js';
import { ProgressGridCard } from '../engine/lazy.jsx';
import { Bar, Btn, ErrorBox, ListRow, Sheet, Spinner, SubjectTile } from '../ui.jsx';
import { Icon } from '../icons-more.jsx';
import { ReviewItem } from './Player.jsx';
import { countReady, subjectUnits } from './Learn.jsx';

const TYPE_NAMES = {
  definition: 'Definitions', calculation: 'Calculations', explanation: 'Explanations', sketch: 'Sketches and graphs',
  derivation: '“Show that” derivations', mcq: 'Multiple choice', description: 'Descriptions', practical: 'Practical skills', data_analysis: 'Data analysis', comparison: 'Comparisons', evaluation: 'Evaluations', graph: 'Graphs',
};

// Design system: earned, partial and missed tokens (missed marks are neutral, never red).
function tone(acc) {
  if (acc == null) return 'var(--line-strong)';
  if (acc >= 80) return 'var(--earned, #15803D)';
  if (acc >= 60) return 'var(--partial, #B45309)';
  return 'var(--missed, #5D6483)';
}
const glyphOf = (got, max) => (got >= max ? ['earned', '✓', 'full marks'] : got > 0 ? ['partial', '½', 'some marks'] : ['missed', '–', 'no marks']);

export function weakSpots(stats, subject) {
  return (stats?.by_topic || [])
    .filter((t) => t.subject_code === subject && Number(t.max) >= 2)
    .map((t) => ({ ...t, score: (Number(t.marks) + 1) / (Number(t.max) + 2) }))
    .filter((t) => Number(t.accuracy) < 70 || Number(t.open_mistakes) > 0)
    .sort((a, b) => a.score - b.score)
    .slice(0, 6);
}

export function Progress({ subject: subject0, stats, topics, ready, profile, onStart }) {
  // Students taking several subjects pick one here (tester P28).
  const [subject, setSubj] = useState(subject0);
  useEffect(() => setSubj(subject0), [subject0]);
  const s = subjectMeta(subject);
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

  const home = readCache('home_v1', profile?.user_id);

  return (
    <div class="screen progress">
      <h2 class="prog-head"><SubjectTile subject={s} size={32} /> Progress and history</h2>
      {SUBJECTS.length > 1 && (
        <div class="chip-row" role="tablist" aria-label="Subject">
          {SUBJECTS.map((x) => <button type="button" role="tab" aria-selected={x.code === subject ? 'true' : 'false'} class={`chip ${x.code === subject ? 'on' : ''}`} onClick={() => setSubj(x.code)}>{x.short || x.name}</button>)}
        </div>
      )}
      <div class="prog-stats">
        <div class="stat-tile"><Icon name="check" size={20} /><b class="num">{acc == null ? '–' : `${acc}%`}</b><small>Marks earned</small></div>
        <div class="stat-tile"><Icon name="clock" size={20} /><b class="num">{home?.today_minutes || 0} min</b><small>Today</small></div>
        <div class="stat-tile"><Icon name="flame" size={20} /><b class="num">{profile?.best_streak || 0}</b><small>Best streak</small></div>
      </div>

      <ProgressGridCard />

      <section class="card weak">
        <h3>Weak spots</h3>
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
            <div class="row-bar"><span>{TYPE_NAMES[t.question_type] || String(t.question_type || 'Other').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</span><Bar value={t.accuracy} color={tone(Number(t.accuracy))} /><b>{t.accuracy}%</b></div>
          ))}
          {types[0] && Number(types[0].accuracy) < 60 && <p class="small muted">You lose the most marks on {(TYPE_NAMES[types[0].question_type] || types[0].question_type || 'these').toLowerCase()}. Read the examiner's comments after each one.</p>}
        </section>
      )}

      {(stats.by_difficulty || []).filter((d) => d.difficulty != null && (!d.subject_code || d.subject_code === subject)).length > 0 && (
        <section class="card">
          <h3>By difficulty</h3>
          {(stats.by_difficulty || []).filter((d) => d.difficulty != null && (!d.subject_code || d.subject_code === subject)).map((d) => (
            <div class="row-bar"><span>{['', 'Very easy', 'Easy', 'Medium', 'Hard', 'Very hard'][d.difficulty] || 'Level ' + d.difficulty}</span><Bar value={d.accuracy} color={tone(Number(d.accuracy))} /><b>{d.accuracy}%</b></div>
          ))}
        </section>
      )}

      <section class="card">
        <h3>Units</h3>
        {byUnit.filter((r) => r.tries > 0).length === 0 && <p class="muted small">Your units appear here once you've answered a few questions.</p>}
        {byUnit.filter((r) => r.tries > 0).map((r) => (
          <div class="row-bar"><span>{r.u.code}. {r.u.title}</span><Bar value={r.acc ?? 0} color={tone(r.acc)} /><b>{r.acc == null ? '–' : `${r.acc}%`}</b></div>
        ))}
        {untried.length > 0 && <p class="small muted">{untried.length} unit{untried.length === 1 ? '' : 's'} not tried yet. Open Practice to start one.</p>}
      </section>

      <History subject={subject} />
    </div>
  );
}

const MODE_ICON = { paper: 'paper', review: 'review', weak: 'target' };
const MODE_NAME = { lesson: 'Quiz', review: 'Mistakes review', weak: 'Weak spots', paper: 'Paper' };

// Every finished quiz and paper for this subject; tap one to see your answers and the mark scheme.
export function History({ subject }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const load = () => { setError(null); loadMySessions().then(setList).catch(setError); };
  useEffect(load, []);
  const mine = (list || []).filter((r) => r.subject_code === subject);
  return (
    <section class="card">
      <h3>Your quizzes and papers</h3>
      {error && <ErrorBox error={error} onRetry={load} />}
      {!list && !error && <Spinner />}
      {list && mine.length === 0 && <p class="muted small">Finished quizzes and papers show here, so you can check your answers again.</p>}
      <div class="history-list">
        {mine.map((r) => (
          <ListRow lead={<Icon name={MODE_ICON[r.mode] || 'practice'} />} onClick={() => setOpen(r)}
            title={r.paper_code ? `Paper ${r.paper_code}` : MODE_NAME[r.mode] || 'Quiz'}
            sub={`${new Date(r.finished_at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${r.questions} question${r.questions === 1 ? '' : 's'}`}
            trail={<b class="num">{Number(r.marks_awarded)}/{Number(r.marks_max)}</b>} />
        ))}
      </div>
      <ReviewSession session={open} onClose={() => setOpen(null)} />
    </section>
  );
}

function ReviewSession({ session, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [k, setK] = useState(0);
  useEffect(() => {
    setData(null); setError(null); setK(0);
    if (session) loadReview(session.id).then(setData).catch(setError);
  }, [session?.id]);
  if (!session) return null;
  const items = data?.items || [];
  const it = items[k];
  return (
    <Sheet open={!!session} onClose={onClose} title={session.mode === 'paper' ? session.paper_code : MODE_NAME[session.mode] || 'Review'}>
      {error && <ErrorBox error={error} />}
      {!data && !error && <Spinner />}
      {items.length > 0 && (
        <>
          <div class="chips">
            {items.map((x, n) => (
              <button class={`chip small ${n === k ? 'on' : ''}`} onClick={() => setK(n)} aria-label={`${(x.code || '').split(' ').pop()}, ${glyphOf(Number(x.marks_awarded), Number(x.marks_max))[2]}`}>
                {(x.code || '').split(' ').pop()} <span class={`glyph ${glyphOf(Number(x.marks_awarded), Number(x.marks_max))[0]}`} aria-hidden="true">{glyphOf(Number(x.marks_awarded), Number(x.marks_max))[1]}</span>
              </button>
            ))}
          </div>
          <ReviewItem item={{ q: it.q, answer: it.answer, marks_awarded: Number(it.marks_awarded), marks_max: Number(it.marks_max) }} />
          <div class="row-btns">
            <Btn kind="quiet" disabled={k === 0} onClick={() => setK(k - 1)}>Previous</Btn>
            <Btn kind="secondary" disabled={k + 1 >= items.length} onClick={() => setK(k + 1)}>Next</Btn>
          </div>
        </>
      )}
    </Sheet>
  );
}
