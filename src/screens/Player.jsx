import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { completeSession, loadAsset, paperShort } from '../api.js';
import { answerText, autoMark, isAuto, msPoints } from '../marking.js';
import { Blocks, Btn, Md, diffLabel } from '../ui.jsx';

const markWeight = (b) => {
  const m = /([A-Z])(\d+)/.exec(b.mark || '');
  return m ? Number(m[2]) : 1;
};

function partLabel(q) {
  const m = /Q\S+$/.exec(q.code || '');
  return m ? m[0] : `Q${q.question_no || ''}${q.part || ''}`;
}

export const isScan = (q) => (q.stem_blocks || []).some((b) => b && b.type === 'image' && b.role === 'scan');
const msImages = (q) => (q.mark_scheme_blocks || []).filter((b) => b && b.type === 'image');

export function hasAnswer(q, a) {
  if (!a) return false;
  if (q.answer_type === 'mcq') return !!a.option;
  if (q.answer_type === 'numeric') return String(a.value || '').trim() !== '';
  return String(a.text || '').trim() !== '';
}

function AnswerInput({ q, value, onChange, locked, paper }) {
  const t = q.answer_type;
  if (t === 'mcq') {
    let opts = Array.isArray(q.options) && q.options.length ? q.options : ['A', 'B', 'C', 'D'].map((id) => ({ id, blocks: [] }));
    const lettersOnly = isScan(q) || q.options_layout === 'image';
    return (
      <>
      {lettersOnly && <p class="hint small">Pick the letter of your answer from the options in the question above.</p>}
      <div class={`options ${lettersOnly ? 'letters' : q.options_layout === 'grid' || q.options_layout === 'table' ? 'grid' : ''}`}>
        {opts.map((o) => {
          const picked = value?.option === o.id;
          const right = locked && o.id === q.correct_answer?.option;
          const wrong = locked && picked && !right;
          return (
            <button class={`option ${picked ? 'picked' : ''} ${right ? 'right' : ''} ${wrong ? 'wrong' : ''}`} disabled={locked}
              onClick={() => onChange({ option: o.id })}>
              <span class="opt-id">{o.id}</span>
              {!lettersOnly && <Blocks blocks={o.blocks} class="opt-body" />}
            </button>
          );
        })}
      </div>
      </>
    );
  }
  if (t === 'numeric') {
    return (
      <div class="numeric">
        <input type="text" inputmode="decimal" placeholder="Your answer" value={value?.value || ''} disabled={locked}
          onInput={(e) => onChange({ value: e.target.value })} aria-label="Numeric answer" />
        {q.correct_answer?.unit && <span class="unit">{q.correct_answer.unit}</span>}
      </div>
    );
  }
  const sketch = ['graph', 'sketch', 'practical'].includes(t) || ['sketch', 'drawing'].includes(q.question_type);
  return (
    <div class="written">
      <p class="hint">{paper ? '✏️ Answer on paper or type it here. You mark it against the mark scheme at the end.' : sketch ? '✏️ Draw this on paper, then tap Check to see the mark scheme.' : '✏️ Work it out on paper or type it here, then tap Check to see the mark scheme.'}</p>
      <textarea rows={3} placeholder="Your answer (optional)"
        value={value?.text || ''} disabled={locked} onInput={(e) => onChange({ text: e.target.value })} />
    </div>
  );
}

function QuestionCard({ q, value, onChange, locked, paper }) {
  const hasCtx = Array.isArray(q.context_blocks) && q.context_blocks.length > 0;
  const refs = Array.isArray(q.ref_blocks) ? q.ref_blocks : [];
  return (
    <div class="qcard">
      <div class="qmeta">
        <span class="chip small">{partLabel(q)}</span>
        <span class="chip small">{q.marks || 1} mark{(q.marks || 1) === 1 ? '' : 's'}</span>
        {q.difficulty && <span class={`chip small d${q.difficulty}`}>{diffLabel(q.difficulty)}</span>}
        {q.component && <span class="chip small ghost">{paperShort(q.subject_code, q.component)}</span>}
      </div>
      {q.topic_title && <p class="topic-line">{q.topic_title}</p>}
      <div class="paper-sheet" title="Tap a picture to zoom">
        {hasCtx && <Blocks blocks={q.context_blocks} class="ctx" />}
        {refs.length > 0 && (
          <div class="refs">
            {refs.map((b) => <div class="ref"><p class="small muted">Fig. {b.ref_fig}, from an earlier part of this question</p><Blocks blocks={[b]} /></div>)}
          </div>
        )}
        <Blocks blocks={q.stem_blocks} class="stem" />
      </div>
      <AnswerInput q={q} value={value} onChange={onChange} locked={locked} paper={paper} />
      <p class="source muted small">{q.paper_cie_code || ''} · {partLabel(q)}</p>
    </div>
  );
}

// Mark scheme. Scanned mark schemes get a marks stepper; text ones get tick boxes.
function Stepper({ q, ticks, setTicks }) {
  const max = q.marks || 1;
  const n = Math.min(ticks.size, max);
  const set = (k) => setTicks(new Set([...Array(Math.max(0, Math.min(max, k))).keys()]));
  return (
    <div class="stepper">
      <span>Marks you earned</span>
      <div class="stepper-ctl">
        <button onClick={() => set(n - 1)} aria-label="One mark less">−</button>
        <b>{n} / {max}</b>
        <button onClick={() => set(n + 1)} aria-label="One mark more">+</button>
      </div>
    </div>
  );
}

export function SelfMark({ q, ticks, setTicks, autoMarks, readOnly = false }) {
  const imgs = msImages(q);
  const pts = msPoints(q).filter((b) => b.type !== 'text' || !imgs.length);
  const tickable = imgs.length ? [] : pts.filter((b) => b.type === 'ms_point');
  const max = q.marks || 1;
  const marks = tickable.length ? Math.min(max, tickable.reduce((a, b, i) => a + (ticks.has(i) ? markWeight(b) : 0), 0)) : Math.min(ticks.size, max);
  const ans = answerText(q);
  return (
    <div class="selfmark">
      {ans && !/^Option /.test(ans) && <div class="model"><b>Answer:</b> <Md text={ans} inline /></div>}
      {ans && /^Option /.test(ans) && <div class="model"><b>Correct answer:</b> {ans.replace('Option ', '')}</div>}
      {imgs.length > 0 && (
        <>
          <p class="small muted">Mark scheme</p>
          <div class="paper-sheet ms-sheet"><Blocks blocks={imgs} /></div>
        </>
      )}
      {tickable.length > 0 && !readOnly ? (
        <>
          <p class="small muted">{autoMarks != null ? 'Earned some method marks? Tick the points you got.' : 'Tick each mark-scheme point your answer has.'}</p>
          <ul class="ms">
            {pts.map((b) => {
              if (b.type !== 'ms_point') return <li class="ms-alt"><Md text={b.md} /></li>;
              const i = tickable.indexOf(b);
              const on = ticks.has(i);
              return (
                <li class={`ms-pt ${on ? 'on' : ''}`} onClick={() => { const n = new Set(ticks); on ? n.delete(i) : n.add(i); setTicks(n); }}>
                  <span class="box">{on ? '✓' : ''}</span>
                  <span class="ms-md"><Md text={b.md} /></span>
                  <span class="ms-code">{b.mark}</span>
                </li>
              );
            })}
          </ul>
          <p class="selfmark-total"><b>{marks}</b> / {max} marks</p>
        </>
      ) : readOnly ? null : (
        <Stepper q={q} ticks={ticks} setTicks={setTicks} />
      )}
    </div>
  );
}

export function selfMarks(q, ticks) {
  const max = q.marks || 1;
  if (msImages(q).length) return Math.min(ticks.size, max);
  const tickable = msPoints(q).filter((b) => b.type === 'ms_point');
  if (!tickable.length) return Math.min(ticks.size, max);
  return Math.min(max, tickable.reduce((a, b, i) => a + (ticks.has(i) ? markWeight(b) : 0), 0));
}

function Explain({ q }) {
  const ai = q.ai_explanation_blocks;
  const er = q.examiner_comment_blocks;
  if (!(ai && ai.length) && !(er && er.length)) return null;
  return (
    <div class="explain">
      {ai && ai.length > 0 && <details><summary>💡 Explanation</summary><Blocks blocks={ai} /></details>}
      {er && er.length > 0 && <details><summary>📝 Examiner's comments</summary><Blocks blocks={er} /></details>}
    </div>
  );
}

export function Player({ cfg, questions, onExit, onFinished }) {
  const paper = cfg.mode === 'paper';
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState({});
  const [checked, setChecked] = useState({}); // pqid -> {auto, marks}
  const [ticks, setTicks] = useState({}); // pqid -> Set
  const [phase, setPhase] = useState('play'); // play | mark | saving
  const [error, setError] = useState(null);
  const started = useRef(new Date().toISOString());
  const qStart = useRef(Date.now());
  const times = useRef({});
  const total = questions.length;
  const totalMarks = useMemo(() => questions.reduce((a, q) => a + (q.marks || 1), 0), [questions]);
  const [secs, setSecs] = useState(paper ? Math.round(totalMarks * 75) : 0); // 1.25 min per mark

  useEffect(() => {
    if (!paper || phase !== 'play') return undefined;
    const t = setInterval(() => setSecs((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [paper, phase]);

  useEffect(() => {
    qStart.current = Date.now();
    window.scrollTo(0, 0);
    // Warm up the next question's figures and this question's mark scheme.
    const warm = (blocks) => (blocks || []).forEach((b) => { if (b && b.type === 'image') loadAsset({ bucket: b.bucket, path: b.path, asset: b.asset }); });
    const nq = questions[i + 1];
    if (nq) { warm(nq.context_blocks); warm(nq.stem_blocks); warm(nq.ref_blocks); }
    const cq = questions[i];
    if (cq) warm(cq.mark_scheme_blocks);
  }, [i]);

  const q = questions[i];
  const pid = q?.past_question_id;
  const answer = answers[pid];
  const result = checked[pid];
  const tk = ticks[pid] || new Set();

  const setAnswer = (v) => setAnswers({ ...answers, [pid]: v });
  const setTk = (s) => setTicks({ ...ticks, [pid]: s });
  const recordTime = () => { times.current[pid] = (times.current[pid] || 0) + (Date.now() - qStart.current); };

  function check() {
    recordTime();
    if (isAuto(q)) {
      const r = autoMark(q, answer);
      setChecked({ ...checked, [pid]: { auto: true, ...r } });
    } else {
      setChecked({ ...checked, [pid]: { auto: false } });
    }
  }

  function marksFor(qq) {
    const r = checked[qq.past_question_id];
    const t = ticks[qq.past_question_id] || new Set();
    if (isAuto(qq)) {
      const a = r && r.auto ? r : autoMark(qq, answers[qq.past_question_id]);
      if (a.correct) return a.marks;
      return selfMarks(qq, t);
    }
    return selfMarks(qq, t);
  }

  async function finish() {
    setPhase('saving');
    setError(null);
    const attempts = questions.map((qq) => ({
      past_question_id: qq.past_question_id,
      marks_awarded: marksFor(qq),
      answer: answers[qq.past_question_id] || null,
      time_ms: Math.round(times.current[qq.past_question_id] || 0),
    }));
    try {
      const res = await completeSession({
        mode: cfg.mode, subject: cfg.subject, attempts, unitId: cfg.unitId ?? null, topicId: cfg.topicId ?? null,
        dmin: cfg.dmin ?? null, dmax: cfg.dmax ?? null, paperCode: cfg.paperCode ?? null, startedAt: started.current,
      });
      onFinished({ res, attempts, questions, cfg });
    } catch (e) {
      setError(e);
      setPhase(paper ? 'mark' : 'play');
    }
  }

  function next() {
    if (i + 1 < total) setI(i + 1);
    else finish();
  }

  function quit() {
    const any = Object.keys(answers).length || Object.keys(checked).length;
    if (!any || window.confirm('Leave now? Your progress in this session will not be saved.')) onExit();
  }

  if (phase === 'mark') {
    return <MarkPhase questions={questions} answers={answers} ticks={ticks} setTicks={setTicks} marksFor={marksFor}
      onSubmit={finish} onBack={() => setPhase('play')} error={error} />;
  }

  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const pct = paper ? (Object.keys(answers).filter((k) => hasAnswer(questions.find((x) => String(x.past_question_id) === k) || {}, answers[k])).length / total) * 100
    : ((i + (result ? 1 : 0)) / total) * 100;

  let verdict = null;
  if (!paper && result) {
    if (result.auto && result.correct) verdict = 'good';
    else if (result.auto) verdict = 'bad';
    else verdict = 'self';
  }

  return (
    <div class={`player ${verdict ? 'v-' + verdict : ''}`}>
      <div class="player-top">
        <button class="x" onClick={quit} aria-label="Quit">✕</button>
        <div class="bar big"><div class="bar-fill" style={{ width: `${pct}%` }} /></div>
        {paper ? <span class={`timer ${secs < 300 ? 'low' : ''}`}>⏱ {fmt(secs)}</span> : <span class="count">{i + 1}/{total}</span>}
      </div>
      {paper && (
        <div class="qnav">
          {questions.map((qq, k) => (
            <button class={`dot ${k === i ? 'cur' : ''} ${hasAnswer(qq, answers[qq.past_question_id]) ? 'done' : ''}`} onClick={() => { recordTime(); setI(k); }}>
              {partLabel(qq).replace(/^Q/, '')}
            </button>
          ))}
        </div>
      )}
      <div class="player-body">
        {cfg.title && i === 0 && !result && <p class="lesson-title">{cfg.title}</p>}
        <QuestionCard q={q} value={answer} onChange={setAnswer} locked={!paper && !!result} paper={paper} />
        {error && <p class="form-error">Couldn't save: {String(error.message || error)}</p>}
      </div>

      {!paper && !result && (
        <div class="footer">
          <Btn kind="ghost" onClick={() => { recordTime(); setChecked({ ...checked, [pid]: { auto: isAuto(q), marks: 0, correct: false, skipped: true } }); }}>Skip</Btn>
          <Btn onClick={check} disabled={isAuto(q) && !hasAnswer(q, answer)}>Check</Btn>
        </div>
      )}

      {!paper && result && (
        <div class={`feedback f-${verdict}`}>
          {verdict === 'good' && <h3>✅ Correct! +{result.marks} mark{result.marks === 1 ? '' : 's'}</h3>}
          {verdict === 'bad' && <h3>{result.skipped ? '⏭ Skipped' : '❌ Not quite'}</h3>}
          {verdict === 'self' && <h3>{result.skipped ? '⏭ Skipped' : '🧐 Compare with the mark scheme'}</h3>}
          {verdict === 'bad' && result.skipped ? null : verdict === 'bad' && (q.marks || 1) > 1 ? (
            <SelfMark q={q} ticks={tk} setTicks={setTk} autoMarks={0} />
          ) : verdict === 'bad' ? (
            <div class="model"><b>Correct answer:</b> <Md text={answerText(q).replace(/^Option /, '')} inline /></div>
          ) : null}
          {verdict === 'self' && !result.skipped && <SelfMark q={q} ticks={tk} setTicks={setTk} />}
          {(verdict === 'self' || verdict === 'bad') && result.skipped && <SelfMark q={q} ticks={new Set()} setTicks={() => {}} readOnly />}
          <Explain q={q} />
          <Btn class="block" kind={verdict === 'good' ? 'primary' : verdict === 'bad' ? 'danger' : 'primary'} onClick={next} disabled={phase === 'saving'}>
            {phase === 'saving' ? 'Saving…' : i + 1 < total ? 'Continue' : 'Finish'}
          </Btn>
        </div>
      )}

      {paper && (
        <div class="footer">
          <Btn kind="ghost" disabled={i === 0} onClick={() => { recordTime(); setI(i - 1); }}>← Back</Btn>
          {i + 1 < total
            ? <Btn kind="secondary" onClick={() => { recordTime(); setI(i + 1); }}>Next →</Btn>
            : <Btn onClick={() => { recordTime(); setPhase('mark'); }}>Finish & mark</Btn>}
        </div>
      )}
      {paper && secs === 0 && phase === 'play' && (
        <div class="time-up"><p>⏰ Time's up. You can keep going or mark the paper now.</p><Btn onClick={() => setPhase('mark')}>Mark paper</Btn></div>
      )}
    </div>
  );
}

function MarkPhase({ questions, answers, ticks, setTicks, marksFor, onSubmit, onBack, error }) {
  const [open, setOpen] = useState(null);
  const total = questions.reduce((a, q) => a + (q.marks || 1), 0);
  const got = questions.reduce((a, q) => a + marksFor(q), 0);
  return (
    <div class="screen markphase">
      <header class="mark-head">
        <button class="x" onClick={onBack} aria-label="Back to paper">←</button>
        <div><h2>Mark your paper</h2><p class="muted small">Multiple-choice and numeric answers are marked for you. Tick the mark-scheme points for the rest.</p></div>
      </header>
      <div class="score-pill">{got} / {total} marks</div>
      <ul class="mark-list">
        {questions.map((q) => {
          const pid = q.past_question_id;
          const a = answers[pid];
          const auto = isAuto(q) ? autoMark(q, a) : null;
          const m = marksFor(q);
          const isOpen = open === pid;
          return (
            <li class={`mark-item ${auto?.correct ? 'ok' : ''}`}>
              <button class="mark-row" onClick={() => setOpen(isOpen ? null : pid)}>
                <span class="chip small">{partLabel(q)}</span>
                <span class="mark-ans muted">{a ? (a.option || a.value || (a.text ? a.text.slice(0, 40) : '—')) : '—'}</span>
                <b>{m}/{q.marks || 1}</b>
                <span>{auto?.correct ? '✅' : isOpen ? '▴' : '▾'}</span>
              </button>
              {isOpen && (
                <div class="mark-detail">
                  <Blocks blocks={q.stem_blocks} class="stem small" />
                  {a?.text && <p class="your"><b>Your answer:</b> {a.text}</p>}
                  {auto?.correct
                    ? <div class="model"><b>Answer:</b> <Md text={answerText(q)} inline /></div>
                    : <SelfMark q={q} ticks={ticks[pid] || new Set()} setTicks={(s) => setTicks({ ...ticks, [pid]: s })} autoMarks={auto ? 0 : null} />}
                  <Explain q={q} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p class="form-error">Couldn't save: {String(error.message || error)}</p>}
      <div class="footer"><Btn class="block" onClick={onSubmit}>Submit paper</Btn></div>
    </div>
  );
}

export function Results({ data, onDone, onRetry }) {
  const { res, attempts, questions, cfg } = data;
  const pct = res.marks_max ? Math.round((Number(res.marks_awarded) / Number(res.marks_max)) * 100) : 0;
  const byId = new Map(questions.map((q) => [q.past_question_id, q]));
  const msg = pct >= 90 ? 'Outstanding!' : pct >= 70 ? 'Great work!' : pct >= 50 ? 'Good effort!' : 'Keep practising!';
  return (
    <div class="screen results">
      <div class="confetti" aria-hidden="true">{pct >= 70 ? '🎉' : '💪'}</div>
      <h1>{msg}</h1>
      <p class="muted">{cfg.title || (cfg.mode === 'paper' ? cfg.paperCode : 'Lesson')} complete</p>
      <div class="result-tiles">
        <div class="tile xp"><small>XP</small><b>+{res.xp_earned}</b></div>
        <div class="tile acc"><small>Score</small><b>{pct}%</b></div>
        <div class="tile streak"><small>Streak</small><b>🔥 {res.profile?.streak || 1}</b></div>
      </div>
      <p class="marks-line">{Number(res.marks_awarded)} / {Number(res.marks_max)} marks</p>
      <ul class="result-list">
        {attempts.map((a) => {
          const q = byId.get(a.past_question_id);
          const full = a.marks_awarded >= (q.marks || 1);
          return (
            <li><span>{full ? '✅' : a.marks_awarded > 0 ? '🟡' : '❌'}</span><span class="small">{partLabel(q)} · {q.topic_title}</span><b>{a.marks_awarded}/{q.marks || 1}</b></li>
          );
        })}
      </ul>
      <div class="footer col">
        <Btn class="block" onClick={onDone}>Continue</Btn>
        {cfg.mode !== 'paper' && <Btn kind="ghost" class="block" onClick={onRetry}>Practise again</Btn>}
      </div>
    </div>
  );
}
