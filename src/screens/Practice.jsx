// Practice (screen spec 02): pick a subject, see its syllabus grid turn green, start a set in two taps.
// Replaces the old Learn and Papers tabs. Grid data comes from the engine (PRACTICE_DATA slot) when it
// is plugged in; until then it is worked out on the device from topics and the student's stats.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { DIFFICULTY, SUBJECTS, papersFor, subjectMeta } from '../api.js';
import { Btn, ListRow, Nib, Sheet, Skeleton, Toggle, getPrefs, subjectMark } from '../kit.jsx';
import { Icon } from '../icons.jsx';
import { track } from '../shell/events.js';
import { DRILLS, PapersView, PRACTICE_DATA } from '../shell/slots.jsx';
import { SubjectSheet, countReady, subjectUnits } from './Learn.jsx';

const STATE_WORDS = {
  earned: ['✓', 'Strong: you get most of these marks'],
  partial: ['½', 'Getting there: about half the marks'],
  missed: ['–', 'Worth another go: most marks still to win'],
  started: ['·', 'Started: too few answers to judge yet'],
  untouched: ['○', 'Not tried yet'],
};

function pointState(row) {
  if (!row || !Number(row.attempts)) return 'untouched';
  const acc = Number(row.accuracy ?? (Number(row.max) ? (100 * Number(row.marks)) / Number(row.max) : 0));
  return acc >= 80 ? 'earned' : acc >= 40 ? 'partial' : 'missed';
}

// practice_v1 shape worked out on the device: units with their syllabus points and a state for each.
export function practiceFromStats(topics, stats, subject) {
  const byTopic = new Map((stats?.by_topic || []).filter((t) => t.subject_code === subject).map((t) => [t.topic_id, t]));
  const units = subjectUnits(topics || [], subject).map((u) => {
    const kids = u.children.length ? u.children : [u];
    return {
      id: u.id, code: u.code, name: u.title, level: u.level || null,
      points: kids.map((t) => {
        const r = byTopic.get(t.id);
        const st = pointState(r);
        return {
          id: t.id, code: t.code, name: t.title, state: st, unit_id: u.id, kind: u.children.length ? 'point' : 'unit',
          mastered: st === 'earned' && Number(r?.accuracy) >= 90 && Number(r?.max) >= 10,
          accuracy: r ? Number(r.accuracy) : null, attempts: r ? Number(r.attempts) : 0, open_mistakes: r ? Number(r.open_mistakes || 0) : 0,
        };
      }),
    };
  });
  const coverage = { earned: 0, partial: 0, missed: 0, untouched: 0 };
  units.forEach((u) => u.points.forEach((p) => { coverage[p.state] += 1; }));
  const mistakes = [...byTopic.values()].reduce((a, t) => a + Number(t.open_mistakes || 0), 0);
  return { predicted: null, coverage, units, due_count: null, mistakes };
}

const cacheKey = (s) => `cc.practice.v1.${s}`;
function readCache(s) { try { return JSON.parse(localStorage.getItem(cacheKey(s)) || 'null'); } catch (_) { return null; } }

// Server data (engine) for one subject: cached first, refreshed after paint.
function usePracticeData(subject, ctx) {
  const [data, setData] = useState(() => (PRACTICE_DATA ? readCache(subject) : null));
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!PRACTICE_DATA) return undefined;
    let live = true;
    setData(readCache(subject)); setError(null);
    PRACTICE_DATA(subject, ctx).then((d) => {
      if (!live) return;
      setData(d);
      try { localStorage.setItem(cacheKey(subject), JSON.stringify(d)); } catch (_) { /* full */ }
    }).catch((e) => { if (live) setError(e); });
    return () => { live = false; };
  }, [subject, tick]);
  return [data, error, () => setTick((n) => n + 1)];
}

function CoverageBar({ coverage }) {
  const total = Object.values(coverage || {}).reduce((a, n) => a + Number(n || 0), 0);
  if (!total) return null;
  const pct = (n) => `${(100 * Number(n || 0)) / total}%`;
  return (
    <div class="coverage">
      <p class="cap">{coverage.earned} of {total} syllabus points green</p>
      <div class="cov-bar" role="img" aria-label={`${coverage.earned} strong, ${coverage.partial} getting there, ${coverage.missed} worth another go, ${coverage.started || 0} started, ${coverage.untouched} not tried`}>
        <i class="e" style={{ width: pct(coverage.earned) }} /><i class="p" style={{ width: pct(coverage.partial) }} /><i class="m" style={{ width: pct(coverage.missed) }} />
      </div>
    </div>
  );
}

function TopicSheet({ point, subject, ready, onClose, onStart }) {
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  useEffect(() => { setOnlyMistakes(!!point?.open_mistakes); }, [point?.id]);
  if (!point) return null;
  const isUnit = point.kind === 'unit';
  const n = countReady(ready, { subject, topicId: isUnit ? null : point.id, unitId: isUnit ? point.id : null });
  const [glyph, words] = STATE_WORDS[point.state] || STATE_WORDS.untouched;
  const facts = [point.accuracy != null ? `${Math.round(point.accuracy)}% of marks` : null, point.attempts ? `${point.attempts} answered` : null,
    point.last_label || null, point.freq_label || null].filter(Boolean).join(' · ');
  const go = (limit) => {
    track('topic_start', { topic: point.id, limit });
    onStart({ mode: onlyMistakes ? 'review' : 'lesson', subject, topicId: isUnit ? null : point.id, unitId: isUnit ? point.id : point.unit_id ?? null,
      dmin: 1, dmax: 5, limit, title: point.name, qmode: onlyMistakes ? 'mistakes' : 'new', instant: getPrefs().instantQuiz, ai: getPrefs().ai });
  };
  return (
    <Sheet open={!!point} onClose={onClose} title={`${point.code ? `${point.code} ` : ''}${point.name}`}>
      <p><span class={`state-tag s-${point.state || 'untouched'}`}><span aria-hidden="true">{glyph}</span> {words}</span></p>
      {facts && <p class="muted small">{facts}</p>}
      {n === 0 ? <p class="muted">No questions for this point yet.</p> : (
        <>
          {point.open_mistakes > 0 && <Toggle on={onlyMistakes} onChange={setOnlyMistakes} label="Only mistakes" hint={`${point.open_mistakes} to fix`} />}
          <div class="sheet-actions">
            <Btn class="block" onClick={() => go(5)}>Practise 5 questions</Btn>
            {n > 5 && <Btn kind="secondary" class="block" onClick={() => go(10)}>Practise 10</Btn>}
          </div>
        </>
      )}
    </Sheet>
  );
}

const CQ_DIFF = ['easy', 'mixed', 'hard'];
const CQ_LEN = [5, 10, 20];
// Custom quiz: four fields, all prefilled, works with none touched.
function CustomQuizSheet({ open, subject, ready, onClose, onStart }) {
  const [comps, setComps] = useState([]);
  const [diff, setDiff] = useState('mixed');
  const [len, setLen] = useState(10);
  const [onlyWrong, setOnlyWrong] = useState(false);
  useEffect(() => { if (open) { setComps([]); setDiff('mixed'); setLen(10); setOnlyWrong(false); } }, [open, subject]);
  if (!open) return null;
  const d = DIFFICULTY.find((x) => x.id === diff);
  const papers = Object.entries(papersFor(subject, ready)).map(([c, label]) => ({ c: Number(c), label: label.split(' · ')[0] }))
    .filter((p) => countReady(ready, { subject, components: [p.c] }) > 0);
  const avail = countReady(ready, { subject, components: comps, dmin: d.min, dmax: d.max });
  const n = Math.min(len, avail);
  const toggle = (c) => setComps(comps.includes(c) ? comps.filter((x) => x !== c) : [...comps, c]);
  return (
    <Sheet open={open} onClose={onClose} title="Custom quiz">
      {papers.length > 1 && (
        <>
          <h3 class="label">Paper</h3>
          <div class="chips">
            <button class={`chip ${comps.length === 0 ? 'on' : ''}`} onClick={() => setComps([])}>Any</button>
            {papers.map((p) => <button class={`chip ${comps.includes(p.c) ? 'on' : ''}`} onClick={() => toggle(p.c)}>{p.label}</button>)}
          </div>
        </>
      )}
      <h3 class="label">Difficulty</h3>
      <div class="segmented" role="group" aria-label="Difficulty">
        {CQ_DIFF.map((id) => <button class={diff === id ? 'on' : ''} aria-pressed={diff === id ? 'true' : 'false'} onClick={() => setDiff(id)}>{DIFFICULTY.find((x) => x.id === id).label}</button>)}
      </div>
      <h3 class="label">Length</h3>
      <div class="segmented" role="group" aria-label="Length">
        {CQ_LEN.map((l) => <button class={len === l ? 'on' : ''} aria-pressed={len === l ? 'true' : 'false'} onClick={() => setLen(l)}>{l}</button>)}
      </div>
      <div class="toggles" style={{ marginTop: '12px' }}>
        <Toggle on={onlyWrong} onChange={setOnlyWrong} label="Only questions I got wrong" hint="Off: questions you haven't tried come first" />
      </div>
      <Btn class="block" disabled={!n} onClick={() => {
        track('custom_quiz_start', { len, diff });
        onStart({ mode: onlyWrong ? 'review' : 'lesson', subject, components: comps, dmin: d.min, dmax: d.max, limit: len, qmode: onlyWrong ? 'mistakes' : 'new',
          title: `${subjectMeta(subject).short} quiz`, instant: getPrefs().instantQuiz, ai: getPrefs().ai });
      }}>{n ? `Start ${n} questions · ~${Math.max(1, Math.round(n * 1.4))} min` : 'No questions match these choices'}</Btn>
    </Sheet>
  );
}

function SubjectGrid({ units, subject, wide, onOpen }) {
  const [closed, setClosed] = useState(() => new Set());
  const isA = subjectMeta(subject).level !== 'O';
  const [lvl, setLvl] = useState(() => { try { return localStorage.getItem('cc.practice.level') || 'all'; } catch (_) { return 'all'; } });
  const pickLvl = (v) => { setLvl(v); try { localStorage.setItem('cc.practice.level', v); } catch (_) { /* ignore */ } };
  const isAS = (u) => !u.level || /^AS$/i.test(u.level);
  const hasA2 = isA && units.some((u) => !isAS(u));
  const shown = units.filter((u) => !hasA2 || lvl === 'all' || (lvl === 'as' ? isAS(u) : !isAS(u)))
    .sort((a, b) => Number(!isAS(a)) - Number(!isAS(b)));
  let dividerDone = false;
  return (
    <div class="subject-grid">
      {hasA2 && (
        <div class="lvl-filter" role="group" aria-label="Level">
          {[['all', 'All'], ['as', 'AS only'], ['a2', 'A2 only']].map(([v, l]) => <button class={`chip ${lvl === v ? 'on' : ''}`} onClick={() => pickLvl(v)}>{l}</button>)}
        </div>
      )}
      {shown.map((u) => {
        const divider = hasA2 && lvl === 'all' && !isAS(u) && !dividerDone;
        if (divider) dividerDone = true;
        const earned = u.points.filter((p) => p.state === 'earned').length;
        const isClosed = closed.has(u.id);
        return (
          <div class={`unit-block ${wide ? 'wide' : ''}`}>
            {divider && <p class="level-divider">A Level</p>}
            <button type="button" class={`unit-head ${isClosed ? 'closed' : ''}`} aria-expanded={isClosed ? 'false' : 'true'}
              onClick={() => { const n = new Set(closed); if (isClosed) n.delete(u.id); else n.add(u.id); setClosed(n); }}>
              <span class="uh-name">{u.code ? `${u.code} ` : ''}{u.name}</span>
              <span class="uh-bar" aria-hidden="true"><i style={{ width: `${u.points.length ? (100 * earned) / u.points.length : 0}%` }} /></span>
              <span class="chev" aria-hidden="true"><Icon name="chevron" size={18} /></span>
            </button>
            {!isClosed && (
              <div class="cells">
                {u.points.map((p) => (
                  <span class="cell-wrap">
                    <button type="button" class={`cell s-${p.state} ${p.mastered ? 'mastered' : ''} ${p.changed ? 'changed' : ''}`}
                      aria-label={`${p.code || ''} ${p.name}: ${STATE_WORDS[p.state]?.[1] || ''}`} title={p.name} onClick={() => onOpen({ ...p, unit_id: u.id })} />
                    <span class="cell-name">{p.name}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Performance report fix 4: while the student picks a quiz, fetch the quiz screen and maths typesetting
// on idle, so the first question doesn't wait on the network. Once per visit.
let warmed = false;
function warmQuiz() {
  if (warmed) return; warmed = true;
  const go = () => { import('./Player.jsx').catch(() => {}); import('../render.js').then((m) => m.prefetchMath()).catch(() => {}); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 5000 }); else setTimeout(go, 2000);
}

export function Practice({ subject, setSubject, onAddSubject, topics, ready, stats, profile, me, view = 'topics', resumable, onStart, onStartPaper, onResume, go, paperAccess = true, wide = false }) {
  useEffect(() => { warmQuiz(); }, []);
  const [adding, setAdding] = useState(false);
  const [point, setPoint] = useState(null);
  const [custom, setCustom] = useState(false);
  const [server, serverError, retry] = usePracticeData(subject, { profile });
  useEffect(() => { track('practice_view', { subject }); }, []);
  const local = useMemo(() => practiceFromStats(topics, stats, subject), [topics, stats, subject]);
  // Until the server's numbers arrive, the quick guess shows only the units, so the summary doesn't change in front of the student (tester U6).
  const data = server ? { ...local, ...server, units: server.units?.length ? server.units : local.units }
    : PRACTICE_DATA && !serverError ? { ...local, coverage: null, mistakes: 0 } : local;
  const s = subjectMeta(subject);
  const drillsOn = !!(DRILLS && DRILLS.has && DRILLS.has(subject));
  const v = view === 'papers' && !paperAccess ? 'topics' : view === 'drills' && !drillsOn ? 'topics' : view;
  const setView = (x) => { track('segment_switch', { to: x }); go(x === 'topics' ? 'practice' : `practice/${x}`); };
  const pick = (c) => { track('subject_switch', { to: c }); setSubject(c); };
  const paperResume = resumable && resumable.cfg?.mode === 'paper' ? resumable : null;
  const totalReady = countReady(ready, { subject });
  const byPaper = Object.entries(papersFor(subject, ready)).map(([c, label]) => ({ c: Number(c), label, n: countReady(ready, { subject, components: [Number(c)] }) })).filter((p) => p.n);

  if (!SUBJECTS.length) {
    return (
      <div class="screen practice">
        <section class="card empty-state">
          <Nib size={56} mood="happy" />
          <p><b>Pick your subjects to start</b></p>
          <Btn onClick={() => setAdding(true)}>Choose subjects</Btn>
        </section>
        <SubjectSheet open={adding} startAdding subject={subject} onPick={(c) => { pick(c); setAdding(false); }} onClose={() => setAdding(false)}
          onAdd={onAddSubject ? (c) => { onAddSubject(c); setAdding(false); } : null} />
      </div>
    );
  }

  const pred = data.predicted;
  const due = data.due_count != null ? Number(data.due_count) : null;
  const mistakes = Number(data.mistakes || 0);

  return (
    <div class="screen practice">
      <div class="subj-chips" role="tablist" aria-label="Your subjects">
        {SUBJECTS.map((x) => (
          <button role="tab" aria-selected={x.code === subject ? 'true' : 'false'} class={`chip ${x.code === subject ? 'on' : ''}`} onClick={() => pick(x.code)}>
            <b>{subjectMark(x).code}</b> {x.short || x.name}
          </button>
        ))}
        {onAddSubject && <button class="chip" onClick={() => setAdding(true)} aria-label="Add a subject"><Icon name="plus" size={16} /> Add</button>}
      </div>

      <section class="card subj-head">
        <div class="sh-top">
          <span class={`grade-pill ${pred?.grade ? '' : 'none'}`} aria-label={pred?.grade ? `Predicted grade ${pred.grade}` : 'No predicted grade yet'}>{pred?.grade || '–'}</span>
          <div>
            <h2>{s.level === 'O' ? 'O Level' : 'A Level'} {String(s.name).replace(/^(AS & A|A|O) Level /, '')} · {s.code}</h2>
            {pred?.grade
              ? <p class="muted small" style={{ margin: 0 }}>Predicted from {pred.papers} timed paper{Number(pred.papers) === 1 ? '' : 's'}{pred.next_threshold ? ` · ${pred.next_threshold}` : ''}</p>
              : paperAccess
                ? <p class="muted small" style={{ margin: 0 }}><a onClick={() => setView('papers')}>Do one timed paper</a> to see your predicted grade</p>
                : <p class="muted small" style={{ margin: 0 }}>{totalReady.toLocaleString()} questions ready</p>}
          </div>
        </div>
        {data.coverage && Object.values(data.coverage).some(Boolean)
          ? (data.coverage.untouched === Object.values(data.coverage).reduce((a, b) => a + Number(b || 0), 0)
            ? <p class="cap muted" style={{ margin: '12px 0 0' }}>Your grid fills in as you practise</p>
            : <CoverageBar coverage={data.coverage} />)
          : null}
      </section>
      {serverError && <p class="muted small">Couldn't refresh {s.short}. Showing what's on this device. <a onClick={retry}>Try again</a></p>}

      {(paperAccess || drillsOn) && (
        <div class="segmented" role="tablist" aria-label="Practice type">
          <button role="tab" aria-selected={v === 'topics' ? 'true' : 'false'} class={v === 'topics' ? 'on' : ''} onClick={() => setView('topics')}>Topics</button>
          {paperAccess && <button role="tab" aria-selected={v === 'papers' ? 'true' : 'false'} class={v === 'papers' ? 'on' : ''} onClick={() => setView('papers')}>Papers</button>}
          {drillsOn && <button role="tab" aria-selected={v === 'drills' ? 'true' : 'false'} class={v === 'drills' ? 'on' : ''} onClick={() => setView('drills')}>Drills</button>}
        </div>
      )}

      {v === 'topics' && (
        <>
          {(due || mistakes) ? (
            <section class="card list-card list-rows">
              <ListRow lead={<Icon name="review" />} title={due ? `${due} questions due for review` : `${mistakes} mistakes to fix`}
                trail={<span class="go-text">Review</span>}
                onClick={() => onStart({ mode: 'review', subject, title: 'Review', qmode: 'mistakes', limit: 10 })} />
            </section>
          ) : null}
          {data.units.length > 0
            ? <SubjectGrid units={data.units} subject={subject} wide={wide} onOpen={(p) => { track('topic_sheet_open', { topic: p.id }); setPoint(p); }} />
            : byPaper.length > 0 ? (
              <section class="card list-card list-rows">
                <p class="muted small" style={{ margin: '12px 0 4px' }}>The topic grid for {s.short} is on the way. Practise by paper meanwhile.</p>
                {byPaper.map((p) => (
                  <ListRow lead={<Icon name="paper" />} title={p.label} sub={`${p.n.toLocaleString()} questions`}
                    onClick={() => onStart({ mode: 'lesson', subject, components: [p.c], limit: 10, title: p.label.split(' · ')[1] || p.label })} />
                ))}
              </section>
            ) : <Skeleton lines={3} class="plain" />}
          <Btn kind="secondary" class="block custom-quiz" disabled={!totalReady} onClick={() => { track('custom_quiz_open'); setCustom(true); }}>Custom quiz</Btn>
        </>
      )}

      {v === 'papers' && (
        <>
          {paperResume && (
            <section class="card list-card list-rows">
              <ListRow lead={<Icon name="clock" />} title={`Resume ${paperResume.cfg.title || 'your paper'}`}
                sub={`${Object.keys(paperResume.answers || {}).length} of ${paperResume.questions?.length || 0} answered`}
                trail={<span class="go-text">Resume</span>} onClick={() => onResume(paperResume)} />
            </section>
          )}
          <PapersView subject={subject} stats={stats} onStartPaper={(p, o) => { track('paper_start', { paper: p.paper_code }); onStartPaper(p, o); }} />
        </>
      )}

      {v === 'drills' && drillsOn && <DRILLS.View subject={subject} go={go} onStartDrill={onStart} />}

      <TopicSheet point={point} subject={subject} ready={ready} onClose={() => setPoint(null)} onStart={(c) => { setPoint(null); onStart(c); }} />
      <CustomQuizSheet open={custom} subject={subject} ready={ready} onClose={() => setCustom(false)} onStart={(c) => { setCustom(false); onStart(c); }} />
      <SubjectSheet open={adding} startAdding subject={subject} onPick={(c) => { pick(c); setAdding(false); }} onClose={() => setAdding(false)}
        onAdd={onAddSubject ? (c) => { onAddSubject(c); setAdding(false); } : null} />
    </div>
  );
}
