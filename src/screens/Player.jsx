import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { aiCheck, completeSession, loadAsset, paperShort, prefetchImages } from '../api.js';
import { answerText, autoMark, isAuto, msPoints } from '../marking.js';
import { Blocks, Btn, Md, Nib, Sheet, diffLabel } from '../ui.jsx';
import { RESUME_KEY, clearResume, loadResume } from '../resume.js';
import { nextActionCfg } from '../engine/home.jsx';
import { ResultLines } from '../engine/lazy.jsx';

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
  return String(a.text || '').trim() !== '' || !!a.paper || Number(a.photos) > 0;
}

// Photos of written answers stay in memory only (never saved on the device or sent anywhere until an AI check).
export const PHOTOS = new Map();
const MAX_PHOTOS = 3;

function SnapAnswer({ q, value, onChange, locked }) {
  const pid = q.past_question_id;
  const list = PHOTOS.get(pid) || [];
  const [, force] = useState(0);
  const [err, setErr] = useState(null);
  async function pick(e) {
    const files = [...(e.target.files || [])].slice(0, MAX_PHOTOS - list.length);
    e.target.value = '';
    setErr(null);
    try {
      const add = [];
      for (const f of files) add.push(await compressPhoto(f));
      PHOTOS.set(pid, [...list, ...add].slice(0, MAX_PHOTOS));
      onChange({ ...(value || {}), photos: PHOTOS.get(pid).length });
      force((n) => n + 1);
    } catch (_) { setErr('That photo could not be opened. Try another one.'); }
  }
  function remove(i) {
    const next = list.filter((_, k) => k !== i);
    if (next.length) PHOTOS.set(pid, next); else PHOTOS.delete(pid);
    onChange({ ...(value || {}), photos: next.length });
    force((n) => n + 1);
  }
  return (
    <div class="snap">
      {list.length > 0 && (
        <div class="snap-thumbs">
          {list.map((ph, i) => (
            <div class="snap-thumb"><img src={ph.preview} alt={`Photo ${i + 1} of your answer`} />{!locked && <button aria-label="Remove photo" onClick={() => remove(i)}>✕</button>}</div>
          ))}
        </div>
      )}
      {!locked && list.length < MAX_PHOTOS && (
        <label class="photo-pick">
          <input type="file" accept="image/*" capture="environment" multiple onChange={pick} hidden />
          <span class="btn btn-ghost block">📷 {list.length ? 'Add another page' : 'Snap your written answer'}</span>
        </label>
      )}
      {err && <p class="form-error small">{err}</p>}
    </div>
  );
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
  const onPaper = !!value?.paper;
  const long = Number(q.marks) >= 8 || t === 'essay';
  const words = (value?.text || '').trim().split(/\s+/).filter(Boolean).length;
  return (
    <div class="written">
      <p class="hint">{paper ? '✏️ Write your answer as you would in the exam. You mark it against the mark scheme at the end.'
        : sketch ? '✏️ Draw this on paper first. The mark scheme opens when you tap Check.'
        : '✏️ Write your answer as you would in the exam, here or on paper. The mark scheme opens when you tap Check.'}</p>
      <textarea rows={long ? 10 : Number(q.marks) >= 4 ? 6 : 4} placeholder={long ? 'Plan and write your answer. Use paragraphs for each point.' : 'Type your answer or working'}
        class={long ? 'long' : ''} value={value?.text || ''} disabled={locked} onInput={(e) => onChange({ ...(value || {}), text: e.target.value })} />
      {long && <p class="muted small word-count">{words} words · {q.marks} marks</p>}
      <SnapAnswer q={q} value={value} onChange={onChange} locked={locked} />
      {!locked && (
        <button class={`paper-toggle ${onPaper ? 'on' : ''}`} onClick={() => onChange({ ...(value || {}), paper: !onPaper })}>
          <span class="box">{onPaper ? '✓' : ''}</span> I've written my answer on paper
        </button>
      )}
    </div>
  );
}

// Earlier parts of the same question (for example Q5(a) and (b) above Q5(c)), so a part never shows without
// the information it builds on. Open unless the student has just answered the part before it.
function EarlierParts({ q, open }) {
  const blocks = Array.isArray(q.earlier_blocks) ? q.earlier_blocks : [];
  if (!blocks.length) return null;
  return (
    <details class="earlier" open={open}>
      <summary>Earlier parts of Question {q.question_no || ''}</summary>
      <div class="paper-sheet earlier-sheet"><Blocks blocks={blocks} class="ctx" /></div>
    </details>
  );
}

function QuestionCard({ q, value, onChange, locked, paper, follows }) {
  const hasCtx = Array.isArray(q.context_blocks) && q.context_blocks.length > 0;
  const earlierOpen = !follows;
  const earlierPaths = new Set(earlierOpen ? (q.earlier_blocks || []).map((b) => b && b.path) : []);
  const refs = (Array.isArray(q.ref_blocks) ? q.ref_blocks : []).filter((b) => !earlierPaths.has(b.path));
  return (
    <div class="qcard">
      <div class="qmeta">
        <span class="chip small">{partLabel(q)}</span>
        <span class="chip small">{q.marks || 1} mark{(q.marks || 1) === 1 ? '' : 's'}</span>
        {q.difficulty && <span class={`chip small d${q.difficulty}`}>{diffLabel(q.difficulty)}</span>}
        {q.component && <span class="chip small ghost">{paperShort(q.subject_code, q.component)}</span>}
      </div>
      {q.topic_title && <p class="topic-line">{q.topic_title}</p>}
      <EarlierParts q={q} open={earlierOpen} />
      <div class="paper-sheet" title="Tap a picture to zoom">
        {hasCtx && <Blocks blocks={q.context_blocks} class="ctx" />}
        {refs.length > 0 && (
          <div class="refs">
            {refs.map((b) => <div class="ref"><p class="small muted">Fig. {b.ref_fig}, from an earlier part of this question</p><Blocks blocks={[b]} /></div>)}
          </div>
        )}
        <Blocks blocks={q.stem_blocks} class="stem" />
      </div>
      {isScan(q) && <p class="zoom-hint">Tap the page to zoom in. Pinch to zoom further.</p>}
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

async function compressPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.82);
    return { b64: data.split(',')[1], preview: data };
  } finally { URL.revokeObjectURL(url); }
}

export function aiCost(q, settings) {
  const big = Number(settings?.ai_large_marks ?? 5);
  return (q.marks || 1) >= big ? Number(settings?.ai_cost_large ?? 2) : Number(settings?.ai_cost_small ?? 1);
}

// "Check my answer with AI": marks the answer against the mark scheme for a few credits.
export function AiCheckPanel({ q, me, answer, ai, setAi, onCredits }) {
  const settings = me?.settings || {};
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(answer?.text || '');
  const [photos, setPhotos] = useState(() => PHOTOS.get(q.past_question_id) || []);
  const enabled = settings.ai_enabled !== false && settings.ai_ready;
  if (!enabled || !(q.mark_scheme_blocks || []).length) return null;
  const cost = aiCost(q, settings);
  const credits = Number(me?.credits ?? 0);
  const state = ai?.state || 'idle';

  async function pick(e) {
    const files = [...(e.target.files || [])].slice(0, MAX_PHOTOS - photos.length);
    e.target.value = '';
    try {
      const add = [];
      for (const f of files) add.push(await compressPhoto(f));
      const next = [...photos, ...add].slice(0, MAX_PHOTOS);
      setPhotos(next); PHOTOS.set(q.past_question_id, next);
    } catch (_) { setAi({ state: 'error', error: 'That photo could not be opened. Try another one.' }); }
  }
  async function run() {
    setAi({ state: 'running' });
    try {
      const r = await aiCheck({ past_question_id: q.past_question_id, answer_text: text.trim(), photos: photos.map((p) => ({ b64: p.b64, type: 'image/jpeg' })) });
      if (r.credits != null) onCredits?.(r.credits);
      if (r.refused) { setAi({ state: 'refused', message: r.message, result: r.result }); return; }
      setAi({ state: 'done', id: r.check_id, result: r.result, used: false });
    } catch (e) {
      if (e.credits != null) onCredits?.(e.credits);
      setAi({ state: 'error', error: e.message, code: e.code });
    }
  }

  if (state === 'running') {
    return <div class="ai-box running"><Nib mood="thinking" size={56} /><p><b>Marking your answer against the mark scheme…</b><br /><span class="muted small">This usually takes 10 to 30 seconds.</span></p></div>;
  }
  if (state === 'refused') {
    return (
      <div class="ai-box">
        <p><b>Not marked.</b> {ai.message} <span class="muted small">{ai.refunded === false ? 'This used a credit: after 5 unmarkable answers a day, they are no longer refunded.' : 'Your credits were refunded.'}</span></p>
        <ReadBack r={ai.result} />
        <Btn kind="secondary" class="block" onClick={() => { setAi({ state: 'idle' }); setOpen(true); }}>Try again</Btn>
      </div>
    );
  }
  if (state === 'done' && ai.result) {
    const r = ai.result;
    return (
      <div class="ai-box done">
        <div class="ai-head"><span class="ai-badge">AI mark</span><b class="ai-score">{r.marks_awarded} / {r.marks_max}</b></div>
        <ReadBack r={r} />
        {r.points?.length > 0 && (
          <ul class="ai-points">
            {r.points.map((p) => (
              <li class={p.awarded ? 'yes' : 'no'}>
                <span class="ai-tick">{p.awarded ? '✓' : '✗'}</span>
                <span><span class="ms-code">{p.mark}</span> <Md text={p.point} inline /><br /><span class="muted small"><Md text={p.comment} inline /></span></span>
              </li>
            ))}
          </ul>
        )}
        {r.summary && <div class="ai-summary"><Md text={r.summary} /></div>}
        {r.improvements?.length > 0 && <ul class="ai-improve">{r.improvements.map((x) => <li><Md text={x} inline /></li>)}</ul>}
        {ai.used
          ? <p class="form-ok small">Using the AI mark for this question.</p>
          : <Btn kind="secondary" class="block" onClick={() => setAi({ ...ai, used: true })}>Use the AI mark ({r.marks_awarded}/{r.marks_max})</Btn>}
        <p class="muted tiny">AI marking can make mistakes. Compare it with the mark scheme.</p>
      </div>
    );
  }
  if (!open) {
    return (
      <div class="ai-entry">
        {credits >= cost
          ? <Btn kind="ai" class="block" onClick={() => setOpen(true)}>✨ Check my answer with AI · {cost} credit{cost === 1 ? '' : 's'}</Btn>
          : <a class="btn btn-ai block" href="#/store">✨ Get credits to check with AI</a>}
        <p class="muted tiny center">You have {credits} credit{credits === 1 ? '' : 's'}.</p>
      </div>
    );
  }
  return (
    <div class="ai-box">
      <p><b>Check with AI</b> <span class="muted small">· {cost} credit{cost === 1 ? '' : 's'}, refunded if it fails</span></p>
      <textarea rows={4} placeholder="Type your answer and working" value={text} onInput={(e) => setText(e.target.value)} />
      {photos.length > 0 && (
        <div class="snap-thumbs">
          {photos.map((ph, i) => <div class="snap-thumb"><img src={ph.preview} alt={`Photo ${i + 1}`} /><button aria-label="Remove photo" onClick={() => { const n = photos.filter((_, k) => k !== i); setPhotos(n); if (n.length) PHOTOS.set(q.past_question_id, n); else PHOTOS.delete(q.past_question_id); }}>✕</button></div>)}
        </div>
      )}
      {photos.length < MAX_PHOTOS && (
        <label class="photo-pick">
          <input type="file" accept="image/*" capture="environment" multiple onChange={pick} hidden />
          <span class="btn btn-ghost block">📷 {photos.length ? 'Add another page' : 'Snap your written answer'}</span>
        </label>
      )}
      <p class="muted tiny">Up to {MAX_PHOTOS} pages. The AI shows you what it read before the marks. Only your answer is marked; any instructions written in it are ignored.</p>
      {state === 'error' && <p class="form-error small">{ai.error}</p>}
      <div class="row-btns">
        <Btn kind="ghost" onClick={() => setOpen(false)}>Cancel</Btn>
        <Btn kind="ai" disabled={!text.trim() && !photos.length} onClick={run}>Mark it</Btn>
      </div>
    </div>
  );
}

// What the AI read from the photos, so the student can see it read their writing correctly.
function ReadBack({ r }) {
  if (!r || !String(r.transcription || '').trim()) return null;
  return (
    <details class="readback" open={!!(r.illegible && r.illegible.length)}>
      <summary>What the AI read from your photo</summary>
      <pre class="readback-text">{r.transcription}</pre>
      {r.illegible?.length > 0 && <p class="small form-error">Couldn't read: {r.illegible.join('; ')}</p>}
    </details>
  );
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

// In-progress sessions: helpers live in resume.js so Home can read them without this file.
export { loadResume, clearResume };

export function Player({ cfg, questions, onExit, onFinished, me, onCredits, resume = null }) {
  const paper = cfg.mode === 'paper';
  // exam style: answer everything first, mark at the end (papers by default, or when instant marking is off)
  const deferred = cfg.instant === false || (cfg.instant == null && paper);
  const aiOn = cfg.ai !== false;
  const [i, setI] = useState(resume?.i || 0);
  const [answers, setAnswers] = useState(resume?.answers || {});
  const [checked, setChecked] = useState(resume?.checked || {}); // pqid -> {auto, marks}
  const [ticks, setTicks] = useState(() => Object.fromEntries(Object.entries(resume?.ticks || {}).map(([k, v]) => [k, new Set(v)]))); // pqid -> Set
  const [ai, setAiAll] = useState({}); // pqid -> AI check state
  const [phase, setPhase] = useState('play'); // play | mark | saving
  const [error, setError] = useState(null);
  const started = useRef(resume?.started || new Date().toISOString());
  const qStart = useRef(Date.now());
  const times = useRef({});
  const fbRef = useRef(null);
  const total = questions.length;
  const totalMarks = useMemo(() => questions.reduce((a, q) => a + (q.marks || 1), 0), [questions]);
  const [secs, setSecs] = useState(resume?.secs ?? (paper ? (cfg.durationMin ? cfg.durationMin * 60 : Math.round(totalMarks * 75)) : 0));

  // keep the session on the device so it can be resumed
  useEffect(() => {
    if (phase === 'saving') return;
    try {
      localStorage.setItem(RESUME_KEY, JSON.stringify({
        cfg, questions, i, answers, checked, secs, started: started.current, savedAt: Date.now(),
        ticks: Object.fromEntries(Object.entries(ticks).map(([k, v]) => [k, [...v]])),
      }));
    } catch (_) { /* storage full: resume just won't be offered */ }
  }, [i, answers, checked, ticks, Math.floor(secs / 15)]);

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
    if (nq) { warm(nq.earlier_blocks); warm(nq.context_blocks); warm(nq.stem_blocks); warm(nq.ref_blocks); }
    const cq = questions[i];
    if (cq) warm(cq.mark_scheme_blocks);
  }, [i]);

  const q = questions[i];
  // Fetch the next two questions' pictures while this one is being read.
  useEffect(() => { prefetchImages(questions.slice(i + 1, i + 3)); }, [i, questions]);
  const pid = q?.past_question_id;
  const answer = answers[pid];
  const result = checked[pid];
  const tk = ticks[pid] || new Set();

  const setAnswer = (v) => setAnswers({ ...answers, [pid]: v });
  const setTk = (s) => setTicks({ ...ticks, [pid]: s });
  const setAiFor = (id) => (v) => setAiAll((all) => ({ ...all, [id]: v }));
  const recordTime = () => { times.current[pid] = (times.current[pid] || 0) + (Date.now() - qStart.current); };

  useEffect(() => { if (result && fbRef.current) fbRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [!!result, i]);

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
    const a2 = ai[qq.past_question_id];
    if (a2 && a2.used && a2.result) return Number(a2.result.marks_awarded) || 0;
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
      ai_check_id: ai[qq.past_question_id]?.used ? ai[qq.past_question_id].id : null,
      time_ms: Math.round(times.current[qq.past_question_id] || 0),
    }));
    try {
      const res = await completeSession({
        mode: cfg.mode, subject: cfg.subject, attempts, unitId: cfg.unitId ?? null, topicId: cfg.topicId ?? null,
        dmin: cfg.dmin ?? null, dmax: cfg.dmax ?? null, paperCode: cfg.paperCode ?? null, startedAt: started.current,
      });
      clearResume();
      onFinished({ res, attempts, questions, cfg, answers });
    } catch (e) {
      setError(e);
      setPhase(deferred ? 'mark' : 'play');
    }
  }

  function next() {
    if (i + 1 < total) setI(i + 1);
    else finish();
  }

  function quit() {
    const any = Object.keys(answers).length || Object.keys(checked).length;
    const usedAi = Object.values(ai).some((x) => x && x.state === 'done');
    if (!any) { clearResume(); onExit(); return; }
    if (window.confirm(usedAi ? 'Leave now? You can resume this from Home for the next few hours. AI checks you used are already paid for.' : 'Leave now? You can resume this from Home for the next few hours.')) onExit();
  }

  // Keyboard: A-D or 1-4 pick an option, Enter checks or continues, arrows move between questions in a paper.
  const keys = useRef({});
  keys.current = { q, answer, result, deferred, phase, i, total, check, next, setAnswer, recordTime, setI };
  useEffect(() => {
    const onKey = (e) => {
      const k = keys.current;
      if (!k.q || k.phase !== 'play' || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
      if (document.querySelector('.sheet, .viewer')) return;
      if (!typing && k.q.answer_type === 'mcq' && !(k.result && !k.deferred)) {
        const map = { a: 'A', b: 'B', c: 'C', d: 'D', 1: 'A', 2: 'B', 3: 'C', 4: 'D' };
        const opt = map[e.key.toLowerCase()];
        if (opt) { e.preventDefault(); k.setAnswer({ option: opt }); return; }
      }
      if (e.key === 'Enter' && !(typing && tag === 'TEXTAREA')) {
        if (!k.deferred && !k.result && hasAnswer(k.q, k.answer)) { e.preventDefault(); k.check(); }
        else if (!k.deferred && k.result) { e.preventDefault(); k.next(); }
        else if (k.deferred && !typing && k.i + 1 < k.total) { e.preventDefault(); k.recordTime(); k.setI(k.i + 1); }
        return;
      }
      if (k.deferred && !typing && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        const to = k.i + (e.key === 'ArrowRight' ? 1 : -1);
        if (to >= 0 && to < k.total) { e.preventDefault(); k.recordTime(); k.setI(to); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (phase === 'mark') {
    return <MarkPhase questions={questions} answers={answers} ticks={ticks} setTicks={setTicks} marksFor={marksFor}
      ai={ai} setAiFor={setAiFor} me={me} onCredits={onCredits} aiOn={aiOn}
      onSubmit={finish} onBack={() => setPhase('play')} error={error} />;
  }

  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const pct = deferred ? (Object.keys(answers).filter((k) => hasAnswer(questions.find((x) => String(x.past_question_id) === k) || {}, answers[k])).length / total) * 100
    : ((i + (result ? 1 : 0)) / total) * 100;

  let verdict = null;
  if (!deferred && result) {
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
        {me && <span class="credit-pill small" title="Your credits">💎 <b>{me.credits ?? 0}</b></span>}
      </div>
      {deferred && (
        <div class="qnav">
          {questions.map((qq, k) => (
            <button class={`dot ${k === i ? 'cur' : ''} ${hasAnswer(qq, answers[qq.past_question_id]) ? 'done' : ''}`} onClick={() => { recordTime(); setI(k); }}>
              {partLabel(qq).replace(/^Q/, '')}
            </button>
          ))}
        </div>
      )}
      <div class={`player-body ${!deferred && result ? 'split' : ''}`}>
        {cfg.title && i === 0 && !result && <p class="lesson-title">{cfg.title}</p>}
        <QuestionCard q={q} value={answer} onChange={setAnswer} locked={!deferred && !!result} paper={deferred}
          follows={i > 0 && questions[i - 1]?.paper_code === q.paper_code && questions[i - 1]?.question_no === q.question_no} />
        {!deferred && result && (
          <div class={`feedback f-${verdict}`} ref={fbRef}>
            <div class="fb-head">
              <Nib size={54} mood={verdict === 'good' ? 'celebrate' : result.skipped ? 'happy' : verdict === 'bad' ? 'keepgoing' : 'thinking'} />
              <div>
                {verdict === 'good' && <h3>Correct! +{result.marks} mark{result.marks === 1 ? '' : 's'}</h3>}
                {verdict === 'bad' && <h3>{result.skipped ? 'Skipped' : 'Not quite'}</h3>}
                {verdict === 'self' && <h3>{result.skipped ? 'Skipped' : 'Mark it like an examiner'}</h3>}
                <p class="muted small">{verdict === 'good' ? 'Nice work.' : result.skipped ? 'Here is the mark scheme for next time.' : verdict === 'bad' ? 'Every mistake you look at now is a mark saved later.' : 'Compare your answer with the mark scheme and count your marks.'}</p>
              </div>
            </div>
            {verdict === 'bad' && result.skipped ? null : verdict === 'bad' && (q.marks || 1) > 1 ? (
              <SelfMark q={q} ticks={tk} setTicks={setTk} autoMarks={0} />
            ) : verdict === 'bad' ? (
              <div class="model"><b>Correct answer:</b> <Md text={answerText(q).replace(/^Option /, '')} inline /></div>
            ) : null}
            {verdict === 'self' && !result.skipped && <SelfMark q={q} ticks={tk} setTicks={setTk} />}
            {(verdict === 'self' || verdict === 'bad') && result.skipped && <SelfMark q={q} ticks={new Set()} setTicks={() => {}} readOnly />}
            {verdict === 'self' && !result.skipped && aiOn && <AiCheckPanel q={q} me={me} answer={answer} ai={ai[pid]} setAi={setAiFor(pid)} onCredits={onCredits} />}
            <Explain q={q} />
          </div>
        )}
        {error && <p class="form-error">Couldn't save: {String(error.message || error)}</p>}
      </div>

      <p class="kbd-hint">{q.answer_type === 'mcq' ? 'Keys: A–D to pick, ' : ''}Enter to {deferred ? 'go to the next question' : 'check and continue'}{deferred ? ', ← → to move' : ''}</p>
      {!deferred && !result && (
        <div class="footer">
          <Btn kind="ghost" onClick={() => { recordTime(); setChecked({ ...checked, [pid]: { auto: isAuto(q), marks: 0, correct: false, skipped: true } }); }}>Skip</Btn>
          <Btn onClick={check} disabled={!hasAnswer(q, answer)}>Check</Btn>
        </div>
      )}

      {!deferred && result && (
        <div class="footer">
          <Btn class="block" kind={verdict === 'bad' && !result.skipped ? 'danger' : 'primary'} onClick={next} disabled={phase === 'saving'}>
            {phase === 'saving' ? 'Saving…' : i + 1 < total ? 'Continue' : 'Finish'}
          </Btn>
        </div>
      )}

      {deferred && (
        <div class="footer">
          <Btn kind="ghost" disabled={i === 0} onClick={() => { recordTime(); setI(i - 1); }}>← Back</Btn>
          {i + 1 < total
            ? <Btn kind="secondary" onClick={() => { recordTime(); setI(i + 1); }}>Next →</Btn>
            : <Btn onClick={() => { recordTime(); setPhase('mark'); }}>{paper ? 'Finish & mark' : 'Finish & see marks'}</Btn>}
        </div>
      )}
      {paper && secs === 0 && phase === 'play' && (
        <div class="time-up"><p>⏰ Time's up. You can keep going or mark the paper now.</p><Btn onClick={() => setPhase('mark')}>Mark paper</Btn></div>
      )}
    </div>
  );
}

function MarkPhase({ questions, answers, ticks, setTicks, marksFor, onSubmit, onBack, error, ai, setAiFor, me, onCredits, aiOn = true }) {
  const [open, setOpen] = useState(null);
  const total = questions.reduce((a, q) => a + (q.marks || 1), 0);
  const got = questions.reduce((a, q) => a + marksFor(q), 0);
  return (
    <div class="screen markphase">
      <header class="mark-head">
        <button class="x" onClick={onBack} aria-label="Back to paper">←</button>
        <div><h2>Mark your answers</h2><p class="muted small">Multiple-choice answers are marked for you. For the rest, count your marks against the mark scheme{aiOn ? ', or check with AI' : ''}.</p></div>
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
                  {!auto && aiOn && <AiCheckPanel q={q} me={me} answer={a} ai={ai[pid]} setAi={setAiFor(pid)} onCredits={onCredits} />}
                  <Explain q={q} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p class="form-error">Couldn't save: {String(error.message || error)}</p>}
      <div class="footer"><Btn class="block" onClick={onSubmit}>Submit</Btn></div>
    </div>
  );
}

// Ghost compare (friends' earlier runs of the same paper) loads in its own chunk after the result shows.
function GhostSlot({ paperCode }) {
  const [C, setC] = useState(null);
  useEffect(() => { let on = true; import('./Ghost.jsx').then((m) => { if (on) setC(() => m.GhostCompare); }).catch(() => {}); return () => { on = false; }; }, []);
  return C ? <C paperCode={paperCode} /> : null;
}

export function Results({ data, onDone, onRetry, onStart = null }) {
  const { res, attempts, questions, cfg } = data;
  const [open, setOpen] = useState(null);
  const pct = res.marks_max ? Math.round((Number(res.marks_awarded) / Number(res.marks_max)) * 100) : 0;
  const byId = new Map(questions.map((q) => [q.past_question_id, q]));
  const msg = pct >= 90 ? 'Outstanding!' : pct >= 70 ? 'Great work!' : pct >= 50 ? 'Good effort!' : 'Keep practising!';
  return (
    <div class="screen results">
      <Nib size={120} mood={pct >= 70 ? 'celebrate' : pct >= 40 ? 'happy' : 'keepgoing'} class="center" />
      <h1>{msg}</h1>
      <p class="muted">{cfg.title || (cfg.mode === 'paper' ? cfg.paperCode : 'Lesson')} complete</p>
      <div class="result-tiles">
        <div class="tile xp"><small>Today</small><b>{res.engine?.today_minutes ?? 0} min</b></div>
        <div class="tile acc"><small>Score</small><b>{pct}%</b></div>
        <div class="tile streak"><small>Streak</small><b>🔥 {res.profile?.streak || 1}</b></div>
      </div>
      <p class="marks-line">{Number(res.marks_awarded)} / {Number(res.marks_max)} marks</p>
      {res.engine && <ResultLines engine={res.engine} onPractise={onStart ? (a) => onStart({ mode: 'weak', subject: a.subject_code, topicId: a.topic_id ?? null, components: a.component != null ? [a.component] : null, dmin: 1, dmax: 5, limit: 5, title: a.label }) : null} />}
      {(res.rewards || []).map((r) => <div class="card reward">🎁 {r.streak}-day streak! You earned {r.credits} free credit{r.credits === 1 ? '' : 's'}.</div>)}
      {res.saved != null && res.sent != null && res.saved < res.sent && (
        <p class="muted small center">{res.sent - res.saved} question{res.sent - res.saved === 1 ? '' : 's'} had expired and were not counted.</p>
      )}
      {cfg.mode === 'paper' && cfg.paperCode && <GhostSlot paperCode={cfg.paperCode} />}
      <h3 class="section-title">Review your answers</h3>
      <ul class="result-list">
        {attempts.map((a) => {
          const q = byId.get(a.past_question_id);
          const full = a.marks_awarded >= (q.marks || 1);
          return (
            <li class="tap" onClick={() => setOpen({ q, answer: a.answer, marks_awarded: a.marks_awarded, marks_max: q.marks || 1 })}>
              <span>{full ? '✅' : a.marks_awarded > 0 ? '🟡' : '❌'}</span><span class="small">{partLabel(q)} · {q.topic_title || 'Question'}</span><b>{a.marks_awarded}/{q.marks || 1}</b><span class="go">›</span>
            </li>
          );
        })}
      </ul>
      <ReviewSheet item={open} onClose={() => setOpen(null)} />
      <div class="footer col">
        {onStart && res.engine?.next_action ? <Btn class="block" onClick={() => onStart(nextActionCfg(res.engine, cfg.subject).cfg)}>{nextActionCfg(res.engine, cfg.subject).label}</Btn> : <Btn class="block" onClick={onDone}>Continue</Btn>}
        {onStart && res.engine?.next_action && <Btn kind="ghost" class="block" onClick={onDone}>Go to Home</Btn>}
        {cfg.mode !== 'paper' && <Btn kind="ghost" class="block" onClick={onRetry}>Practise again</Btn>}
      </div>
    </div>
  );
}

// One answered question: the question, what you answered, your marks and the mark scheme.
export function ReviewItem({ item }) {
  const { q, answer, marks_awarded: got, marks_max: max } = item;
  if (!q) return <p class="muted">This question isn't available to view right now.</p>;
  const auto = isAuto(q) ? autoMark(q, answer) : null;
  const yours = answer ? (answer.option ? `Option ${answer.option}` : answer.value != null && answer.value !== '' ? String(answer.value) : answer.text || (answer.paper ? 'Written on paper' : '')) : '';
  return (
    <div class="review-item">
      <p class="muted small">{q.code} · {got}/{max} mark{max === 1 ? '' : 's'}</p>
      <QuestionCard q={q} value={answer} onChange={() => {}} locked paper={false} />
      <div class={`your-answer ${auto ? (auto.correct ? 'ok' : 'bad') : ''}`}><b>Your answer:</b> {yours || <span class="muted">No answer</span>}</div>
      {auto && !auto.correct && <div class="model"><b>Correct answer:</b> <Md text={answerText(q).replace(/^Option /, '')} inline /></div>}
      {!auto && <SelfMark q={q} ticks={new Set()} setTicks={() => {}} readOnly />}
      <Explain q={q} />
    </div>
  );
}

export function ReviewSheet({ item, onClose }) {
  if (!item) return null;
  return (
    <Sheet open={!!item} onClose={onClose} title="Review">
      <ReviewItem item={item} />
      <Btn class="block" kind="secondary" onClick={onClose}>Close</Btn>
    </Sheet>
  );
}
