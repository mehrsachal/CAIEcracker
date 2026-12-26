// Quiz player to UX spec 03 (question, marking, answers at the end, leaving). Group D features: B1 AI checks in
// the background, B2 back and exam mode, B4 diff, B5 question a mark, B6 tools, B8 keyword bingo, B9 hints,
// B10 examiner line, B11 and G11 help, B12 syllabus badge. The result screen is in ../quiz/Result.jsx.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { completeSession, loadAsset, loadQuestionExtras, prefetchImages } from '../api.js';
import { answerText, autoMark, isAuto, msPoints } from '../marking.js';
import { Blocks, Btn, Md, Nib, Sheet } from '../ui.jsx';
import { animate, haptic } from '../motion.js';
import { usePlaying } from '../playing.js';
import { Icon } from '../icons-more.jsx';
import { RESUME_KEY, clearResume, loadResume } from '../resume.js';
import { aiBindSession, aiGet, aiQueue, aiReset, aiSetCredits, aiSubscribe } from '../quiz/aiStore.js';
import { AiResult, useAi } from '../quiz/AiResult.jsx';
import { HintLadder, KeywordBingo, SyllabusBadge } from '../quiz/Aids.jsx';
import { hasTools, trapLine } from '../quiz/lines.js';
import { track } from '../quiz/track.js';
import '../quiz/quiz.css';
import { MsReader, gridOf } from '../quiz/MsReader.jsx';
import { loadPhotoStatus, photoLocked, setPitchBlocked, showUpgrade, usePhotoStatus } from '../marketing/upgrade.jsx';

export { Results } from '../quiz/Result.jsx';

const markWeight = (b) => {
  const m = /([A-Z])(\d+)/.exec(b.mark || '');
  return m ? Number(m[2]) : 1;
};

export function partLabel(q) {
  const m = /Q\S+$/.exec(q.code || '');
  return m ? m[0] : `Q${q.question_no || ''}${q.part || ''}`;
}

export const isScan = (q) => (q.stem_blocks || []).some((b) => b && b.type === 'image' && b.role === 'scan');
const msImages = (q) => (q.mark_scheme_blocks || []).filter((b) => b && b.type === 'image');
const isWritten = (q) => !isAuto(q);

export function hasAnswer(q, a) {
  if (!a) return false;
  if (q.answer_type === 'mcq') return !!a.option;
  if (q.answer_type === 'numeric') return String(a.value || '').trim() !== '';
  return String(a.text || '').trim() !== '' || !!a.paper || Number(a.photos) > 0;
}

// Loads a component the first time it is needed (Tools and Help sheets stay out of the quiz's first load).
function Lazy({ load, name, ...props }) {
  const [C, setC] = useState(null);
  useEffect(() => { let on = true; load().then((m) => { if (on) setC(() => m[name]); }); return () => { on = false; }; }, []);
  return C ? <C {...props} /> : null;
}
const loadTools = () => import('../quiz/Tools.jsx');
const loadHelp = () => import('../quiz/Help.jsx');

// Photos of written answers stay in memory only (never saved on the device or sent anywhere until an AI check).
export const PHOTOS = new Map();
const MAX_PHOTOS = 3;

function SnapAnswer({ q, value, onChange, locked }) {
  const pid = q.past_question_id;
  const list = PHOTOS.get(pid) || [];
  const [, force] = useState(0);
  const [err, setErr] = useState(null);
  const [cam, setCam] = useState(null); // webcam preview on a laptop, only after a tap
  const [drag, setDrag] = useState(false);
  async function addFiles(files0) {
    const files = [...files0].filter((f) => /^image\//.test(f.type)).slice(0, MAX_PHOTOS - list.length);
    if (!files.length) return;
    setErr(null);
    try {
      const add = [];
      for (const f of files) add.push(await compressPhoto(f));
      PHOTOS.set(pid, [...list, ...add].slice(0, MAX_PHOTOS));
      onChange({ ...(value || {}), photos: PHOTOS.get(pid).length });
      force((n) => n + 1);
    } catch (_) { setErr('That photo could not be opened. Try another one.'); }
  }
  const pick = (e) => { const fl = e.target.files; addFiles(fl || []); e.target.value = ''; };
  // Laptop ways in (spec 11 section 16): paste (Ctrl+V), drag and drop, or the webcam after a tap. Same limits.
  useEffect(() => {
    if (locked) return undefined;
    const onPaste = (e) => { const fl = [...(e.clipboardData?.files || [])]; if (fl.length) { e.preventDefault(); addFiles(fl); } };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [locked, list.length]);
  async function openCam() {
    setErr(null);
    try { const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1600 } }, audio: false }); setCam(st); }
    catch (_) { setErr("The camera didn't open. You can choose a file instead."); }
  }
  function closeCam() { cam?.getTracks().forEach((t) => t.stop()); setCam(null); }
  useEffect(() => () => cam?.getTracks().forEach((t) => t.stop()), [cam]);
  async function shoot(video) {
    const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    closeCam();
    if (blob) addFiles([new File([blob], 'webcam.jpg', { type: 'image/jpeg' })]);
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
      {!locked && list.length < MAX_PHOTOS && !cam && (
        <div class={`snap-drop ${drag ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer?.files || []); }}>
          <label class="photo-pick">
            <input type="file" accept="image/*" capture="environment" multiple onChange={pick} hidden />
            <span class="btn btn-secondary block">{list.length ? 'Add another page' : 'Snap your written answer'}</span>
          </label>
          {typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && <Btn kind="quiet" class="desk-tab-only" onClick={openCam}>Use webcam</Btn>}
          <p class="muted tiny desk-tab-only">Or drop a picture here, or paste one (Ctrl+V).</p>
        </div>
      )}
      {cam && (
        <div class="webcam">
          <video autoPlay playsInline muted ref={(v) => { if (v && v.srcObject !== cam) v.srcObject = cam; }} />
          <div class="row"><Btn onClick={(e) => shoot(e.currentTarget.closest('.webcam').querySelector('video'))}>Take picture</Btn><Btn kind="ghost" onClick={closeCam}>Cancel</Btn></div>
        </div>
      )}
      {err && <p class="form-error small">{err}</p>}
    </div>
  );
}

// How a student answers written parts: on paper (default), typed, or a photo. Chosen once and remembered.
const WAYS = [['paper', "I'll write it on paper"], ['type', 'Type my answer'], ['photo', 'Photo of my working']];
const getWay = () => { try { return localStorage.getItem('cc.writeWay') || 'paper'; } catch (_) { return 'paper'; } };
const saveWay = (w) => { try { localStorage.setItem('cc.writeWay', w); } catch (_) { /* ignore */ } };

function AnswerInput({ q, value, onChange, locked, deferred }) {
  const t = q.answer_type;
  const [way0, setWay] = useState(() => (value?.text ? 'type' : Number(value?.photos) > 0 ? 'photo' : getWay()));
  const ps = usePhotoStatus();
  const [photoNote, setPhotoNote] = useState(false);
  // Picture answers are for paid plans: a free account answering by photo moves to typing (ledger 57).
  const way = way0 === 'photo' && photoLocked(ps) && !(Number(value?.photos) > 0) ? 'type' : way0;
  if (t === 'mcq') {
    const opts = Array.isArray(q.options) && q.options.length ? q.options : ['A', 'B', 'C', 'D'].map((id) => ({ id, blocks: [] }));
    const lettersOnly = isScan(q) || q.options_layout === 'image';
    return (
      <>
        {lettersOnly && <p class="hint small">Pick the letter of your answer from the options in the question above.</p>}
        <div class={`options ${lettersOnly ? 'letters' : q.options_layout === 'grid' || q.options_layout === 'table' ? 'grid' : ''}`}>
          {opts.map((o) => {
            const picked = value?.option === o.id;
            const right = locked && o.id === q.correct_answer?.option;
            const missed = locked && picked && !right;
            return (
              <button class={`option ${picked ? 'picked' : ''} ${right ? 'right' : ''} ${missed ? 'missed' : ''}`} disabled={locked}
                aria-pressed={picked ? 'true' : 'false'} onClick={() => onChange({ ...(value || {}), option: o.id })}>
                <span class="opt-id">{o.id}</span>{lettersOnly && <kbd class="opt-key" aria-hidden="true">{opts.indexOf(o) + 1}</kbd>}
                {!lettersOnly && <Blocks blocks={o.blocks} class="opt-body" />}
                {right && <span class="opt-glyph" aria-label="the answer">✓</span>}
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
          onInput={(e) => onChange({ ...(value || {}), value: e.target.value })} aria-label="Numeric answer" />
        {q.correct_answer?.unit && <span class="unit">{q.correct_answer.unit}</span>}
      </div>
    );
  }
  const long = Number(q.marks) >= 8 || t === 'essay';
  const words = (value?.text || '').trim().split(/\s+/).filter(Boolean).length;
  const pick = (w) => {
    if (w === 'photo' && photoLocked(ps)) { if (!showUpgrade('photo_answers')) setPhotoNote(true); return; }
    setWay(w); saveWay(w); if (w === 'paper' && !locked) onChange({ ...(value || {}), paper: true });
  };
  return (
    <div class="written">
      {!locked && (
        <div class="write-ways seg" role="tablist" aria-label="How you answer">
          {WAYS.map(([id, label]) => <button type="button" role="tab" aria-selected={way === id ? 'true' : 'false'} class={`seg-btn ${way === id ? 'on' : ''}`} data-feature={id === 'photo' ? 'play.picture' : undefined} onClick={() => pick(id)}>{label}{id === 'photo' && photoLocked(ps) ? ' (paid plans)' : ''}</button>)}
        </div>
      )}
      {photoNote && <p class="muted small">Picture answers come with paid plans and packs. You can type your answer instead.</p>}
      {way === 'type' && (
        <>
          <textarea rows={long ? 10 : 6} placeholder={long ? 'Plan and write your answer. Use paragraphs for each point.' : 'Type your answer or working'}
            class={long ? 'long' : ''} value={value?.text || ''} disabled={locked} onInput={(e) => onChange({ ...(value || {}), text: e.target.value })} />
          {long && <p class="muted small word-count">{words} words · {q.marks} marks</p>}
        </>
      )}
      {way === 'photo' && <SnapAnswer q={q} value={value} onChange={onChange} locked={locked} />}
      {way === 'paper' && !locked && (
        <button class={`paper-toggle ${value?.paper ? 'on' : ''}`} aria-pressed={value?.paper ? 'true' : 'false'} onClick={() => onChange({ ...(value || {}), paper: !value?.paper })}>
          <span class="box">{value?.paper ? '✓' : ''}</span> {deferred ? "I've written my answer on paper" : "I've written it on paper. Show me the mark scheme next."}
        </button>
      )}
      {locked && value?.paper && !value?.text && <p class="muted small">Written on paper</p>}
    </div>
  );
}

// Earlier parts of the same question, so a part never shows without the information it builds on.
function EarlierParts({ q, open }) {
  const blocks = Array.isArray(q.earlier_blocks) ? q.earlier_blocks : [];
  if (!blocks.length) return null;
  return (
    <details class="earlier" open={open}>
      <summary><span class="when-closed">Show</span><span class="when-open">Hide</span> earlier parts of Question {q.question_no || ''}</summary>
      <div class="paper-sheet earlier-sheet"><Blocks blocks={blocks} class="ctx" /></div>
    </details>
  );
}

function QuestionCard({ q, value, onChange, locked, deferred, follows, extras, practice, children }) {
  const hasCtx = Array.isArray(q.context_blocks) && q.context_blocks.length > 0;
  // Open only when the student hasn't just seen those parts (Sachal's 25 Dec alert: no part without the information
  // it builds on), placed under the question's opening text with a Hide/Show label (tester P22).
  const earlierOpen = !follows;
  const earlierPaths = new Set(earlierOpen ? (q.earlier_blocks || []).map((b) => b && b.path) : []);
  const refs = (Array.isArray(q.ref_blocks) ? q.ref_blocks : []).filter((b) => !earlierPaths.has(b.path));
  const ex = extras || {};
  return (
    <div class="qcard">
      <div class="qmeta">
        <span class="chip small">{partLabel(q)}</span>
        <span class="qmarks">{q.marks || 1} mark{(q.marks || 1) === 1 ? '' : 's'}</span>
        {q.topic_title && <span class="topic-line muted">{q.topic_title}</span>}
        <SyllabusBadge s={ex.syllabus} />
      </div>
      <div class="paper-sheet" title="Tap a picture to zoom">
        {hasCtx && <Blocks blocks={q.context_blocks} class="ctx" />}
        <EarlierParts q={q} open={earlierOpen} />
        {refs.length > 0 && (
          <div class="refs">
            {refs.map((b) => <div class="ref"><p class="small muted">Fig. {b.ref_fig}, from an earlier part of this question</p><Blocks blocks={[b]} /></div>)}
          </div>
        )}
        <Blocks blocks={q.stem_blocks} class="stem" />
      </div>
      {isScan(q) && <p class="zoom-hint">Tap the page to zoom in. Pinch to zoom further.</p>}
      <div class="qanswer">
        <AnswerInput q={q} value={value} onChange={onChange} locked={locked} deferred={deferred} />
        {practice && !locked && isWritten(q) && <KeywordBingo keywords={ex.keywords} text={value?.text} />}
        {practice && !locked && <HintLadder hints={ex.hints} used={Number(value?.hints) || 0} onUse={(n) => onChange({ ...(value || {}), hints: n })} />}
        {children}
      </div>
    </div>
  );
}

// Mark scheme. Scanned mark schemes get a marks stepper; text ones get tick boxes with their mark codes.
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
      {imgs.length > 0 && (imgs.some(gridOf) ? (
        <>
          <MsReader blocks={imgs} guidanceDefault={readOnly} />
          <details class="ms-original">
            <summary>View the original mark scheme</summary>
            <div class="paper-sheet ms-sheet"><Blocks blocks={imgs} /></div>
          </details>
        </>
      ) : (
        <details class="ms-original" open>
          <summary>View the original mark scheme</summary>
          <div class="paper-sheet ms-sheet"><Blocks blocks={imgs} /></div>
        </details>
      ))}
      {tickable.length > 0 && !readOnly ? (
        <>
          <p class="small muted">{autoMarks != null ? 'Earned some method marks? Tick the points you got.' : 'Tick each mark scheme point your answer has.'}</p>
          <ul class="ms">
            {pts.map((b) => {
              if (b.type !== 'ms_point') return <li class="ms-alt"><Md text={b.md} /></li>;
              const i = tickable.indexOf(b);
              const on = ticks.has(i);
              return (
                <li class={`ms-pt ${on ? 'on' : ''}`} role="checkbox" aria-checked={on ? 'true' : 'false'} onClick={() => { const n = new Set(ticks); on ? n.delete(i) : n.add(i); setTicks(n); }}>
                  <span class="ms-code">{b.mark}</span>
                  <span class="ms-md"><Md text={b.md} /></span>
                  <span class="box">{on ? '✓' : '–'}</span>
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
const aiReady = (q, me) => { const s = me?.settings || {}; return s.ai_enabled !== false && !!s.ai_ready && (q.mark_scheme_blocks || []).length > 0; };
const aiBody = (q, text) => ({ past_question_id: q.past_question_id, answer_text: String(text || '').trim(), photos: (PHOTOS.get(q.past_question_id) || []).map((p) => ({ b64: p.b64, type: 'image/jpeg' })) });

// "Check with AI": runs in the background (B1). With a typed answer or a photo it starts at once; for an answer
// written on paper it asks for a typed version or a photo first.
export function AiCheck({ q, me, answer, self }) {
  const pid = q.past_question_id;
  const c = useAi(pid);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(answer?.text || '');
  const [, force] = useState(0);
  const ps = usePhotoStatus();
  if (!aiReady(q, me)) return null;
  const cost = aiCost(q, me?.settings);
  const credits = Number(me?.credits ?? 0);
  const photos = PHOTOS.get(pid) || [];
  const retry = () => { setOpen(true); };
  if (c && c.state !== 'error' && c.state !== 'refused') return <AiResult pid={pid} self={self} max={q.marks || 1} />;
  if (c && !open) return <AiResult pid={pid} self={self} max={q.marks || 1} onRetry={retry} offline={typeof navigator !== 'undefined' && navigator.onLine === false} />;
  const start = (t) => {
    track('ai_check_start', { pq: pid }); aiQueue(pid, aiBody(q, t)); setOpen(false);
    if ((PHOTOS.get(pid) || []).length) setTimeout(() => loadPhotoStatus(true), 5000);
  };
  const ready = String(answer?.text || '').trim() || photos.length;
  if (credits < cost) return <Btn kind="secondary" class="block" onClick={() => { if (!showUpgrade('ai_checks')) location.hash = '#/store'; }}>Get credits to check with AI</Btn>;
  if (!open) {
    return (
      <div class="ai-entry">
        <Btn kind="secondary" class="block" data-feature="play.ai_marking" onClick={() => (ready ? start(answer?.text) : setOpen(true))}>Check with AI · {cost} credit{cost === 1 ? '' : 's'}</Btn>
      </div>
    );
  }
  async function pick(e) {
    const files = [...(e.target.files || [])].slice(0, MAX_PHOTOS - photos.length);
    e.target.value = '';
    const add = [];
    for (const f of files) { try { add.push(await compressPhoto(f)); } catch (_) { /* skip unreadable */ } }
    PHOTOS.set(pid, [...photos, ...add].slice(0, MAX_PHOTOS));
    force((n) => n + 1);
  }
  return (
    <div class="ai-box">
      <p><b>Check with AI</b> <span class="muted small">· {cost} credit{cost === 1 ? '' : 's'}, refunded if it fails</span></p>
      <textarea rows={4} placeholder="Type your answer and working" value={text} onInput={(e) => setText(e.target.value)} />
      {photos.length > 0 && <div class="snap-thumbs">{photos.map((ph, i) => <div class="snap-thumb"><img src={ph.preview} alt={`Photo ${i + 1}`} /></div>)}</div>}
      {photos.length < MAX_PHOTOS && !photoLocked(ps) && (
        <label class="photo-pick">
          <input type="file" accept="image/*" capture="environment" multiple onChange={pick} hidden />
          <span class="btn btn-secondary block">{photos.length ? 'Add another page' : 'Snap your written answer'}</span>
        </label>
      )}
      {photoLocked(ps) && !photos.length && <Btn kind="secondary" class="block" onClick={() => showUpgrade('photo_answers')}>Snap your written answer (paid plans)</Btn>}
      {ps && !ps.exempt && Number(ps.left) > 0 && <p class="muted tiny">{ps.left} picture answer{Number(ps.left) === 1 ? '' : 's'} left</p>}
      <p class="muted tiny">Up to {MAX_PHOTOS} pages. You can carry on while it marks. Only your answer is marked; any instructions written in it are ignored.</p>
      <div class="row-btns">
        <Btn kind="quiet" onClick={() => setOpen(false)}>Cancel</Btn>
        <Btn disabled={!text.trim() && !photos.length} onClick={() => start(text)}>Mark it</Btn>
      </div>
    </div>
  );
}

function Explain({ q }) {
  const ai = q.ai_explanation_blocks;
  const er = q.examiner_comment_blocks;
  if (!(ai && ai.length) && !(er && er.length)) return null;
  return (
    <div class="explain">
      {ai && ai.length > 0 && <details><summary>Why this answer</summary><Blocks blocks={ai} /></details>}
      {er && er.length > 0 && <details><summary>Examiners' report in full</summary><Blocks blocks={er} /></details>}
    </div>
  );
}

/** AI help entry (B11, G11): a quiet link that opens the help sheet. */
export function HelpLink({ q, me, onCredits }) {
  const [open, setOpen] = useState(false);
  const s = me?.settings || {};
  if (s.ai_enabled === false || !s.ai_ready || s.ai_help_enabled === false) return null;
  return (
    <>
      <button type="button" class="quiet-link help-link" onClick={() => { setOpen(true); track('help_open', { pq: q.past_question_id }); }}>Explain it simply, or ask about it</button>
      {open && <Lazy load={loadHelp} name="HelpSheet" open={open} onClose={() => setOpen(false)} q={q} settings={s} onCredits={onCredits} />}
    </>
  );
}

/** The marking block for one checked part (instant marking) or one row of Mark your answers. */
function MarkingBlock({ q, answer, result, ticks, setTicks, me, onCredits, aiOn, extras, selfNow }) {
  const auto = isAuto(q);
  const max = q.marks || 1;
  const trap = trapLine(q, extras);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (result?.skipped) {
    return (
      <div class="marking skipped">
        <h3 class="mark-title">Skipped · 0/{max}</h3>
        <SelfMark q={q} ticks={new Set()} setTicks={() => {}} readOnly />
        <Explain q={q} />
      </div>
    );
  }
  if (auto) {
    const r = result?.auto ? result : autoMark(q, answer);
    const shown = answerText(q).replace(/^Option /, '');
    return (
      <div class={`marking ${r.correct ? 'earned' : 'missed'}`}>
        <h3 class="mark-title">{r.correct ? `${max}/${max} mark${max === 1 ? '' : 's'}` : `0/${max} · The answer was ${shown}`}</h3>
        {!r.correct && max > 1 && <SelfMark q={q} ticks={ticks} setTicks={setTicks} autoMarks={0} />}
        {trap && <p class="trap muted small">Examiners' report: {trap}</p>}
        <HelpLink q={q} me={me} onCredits={onCredits} />
        <Explain q={q} />
      </div>
    );
  }
  return (
    <div class="marking written">
      <div class="mark-title-row"><h3 class="mark-title">Mark it like an examiner</h3><b class="mark-total">{selfNow}/{max}</b></div>
      {offline && <p class="offline-bar small">Offline · we'll save when you're back</p>}
      <SelfMark q={q} ticks={ticks} setTicks={setTicks} />
      {trap && <p class="trap muted small">Examiners' report: {trap}</p>}
      {aiOn && <AiCheck q={q} me={me} answer={answer} self={selfNow} />}
      <HelpLink q={q} me={me} onCredits={onCredits} />
      <Explain q={q} />
    </div>
  );
}

// In-progress sessions: helpers live in resume.js so Home can read them without this file.
export { loadResume, clearResume };

function LeaveSheet({ open, onStay, onLeave }) {
  return (
    <Sheet open={open} onClose={onStay} title="Leave this practice?">
      <p>Your answers are saved. You can finish it from Home.</p>
      <Btn class="block" onClick={onStay}>Keep going</Btn>
      <Btn kind="quiet" class="block" onClick={onLeave}>Leave</Btn>
    </Sheet>
  );
}

export function Player({ cfg, questions, onExit, onFinished, me, onCredits, resume = null }) {
  // No upgrade prompts during a timed paper (ledger 58).
  useEffect(() => { setPitchBlocked(cfg?.mode === 'paper'); return () => setPitchBlocked(false); }, [cfg?.mode]);
  const paper = cfg.mode === 'paper';
  // Answers at the end (exam mode): full papers by default, or whenever instant marking is off.
  const deferred = cfg.instant === false || (cfg.instant == null && paper);
  const aiOn = cfg.ai !== false;
  usePlaying(true, deferred); // no tips or banners over a question; no vibration in papers and exam-style sets
  const [i, setI] = useState(resume?.i || 0);
  const [answers, setAnswers] = useState(resume?.answers || {});
  const [askFinish, setAskFinish] = useState(null);
  const [checked, setChecked] = useState(resume?.checked || {}); // pqid -> {auto, marks, correct, skipped}
  const [ticks, setTicks] = useState(() => Object.fromEntries(Object.entries(resume?.ticks || {}).map(([k, v]) => [k, new Set(v)])));
  const [phase, setPhase] = useState('play'); // play | mark | saving
  const [error, setError] = useState(null);
  const [extras, setExtras] = useState({});
  const [tools, setTools] = useState(false);
  const [leave, setLeave] = useState(false);
  const [timerHidden, setTimerHidden] = useState(false);
  const [, bump] = useState(0);
  const started = useRef(resume?.started || new Date().toISOString());
  const qStart = useRef(Date.now());
  const times = useRef(resume?.times || {});
  const fbRef = useRef(null);
  const total = questions.length;
  const totalMarks = useMemo(() => questions.reduce((a, q) => a + (q.marks || 1), 0), [questions]);
  const [secs, setSecs] = useState(resume?.secs ?? (paper ? (cfg.durationMin ? cfg.durationMin * 60 : Math.round(totalMarks * 75)) : 0));

  // New quiz: fresh AI store; AI results re-render the player (totals and the Checking chip).
  useEffect(() => { aiReset(); aiSetCredits(onCredits || null); return aiSubscribe(() => bump((n) => n + 1)); }, []);
  // One call per quiz for syllabus badges, hints, keywords and examiner trap lines. Failure just hides them.
  useEffect(() => {
    let on = true;
    loadQuestionExtras(questions.map((q) => q.past_question_id)).then((x) => { if (on) setExtras(x || {}); }).catch(() => {});
    return () => { on = false; };
  }, []);
  // Back (Android back, swipe back) opens the leave sheet instead of leaving the app.
  useEffect(() => {
    try { history.pushState({ ccQuiz: 1 }, ''); } catch (_) { /* ignore */ }
    // A sheet closing itself calls history.back(); that is not the phone's Back button (kit.jsx marks it ccOwn).
    const onPop = (e) => { if (e?.ccOwn) return; try { history.pushState({ ccQuiz: 1 }, ''); } catch (_) { /* ignore */ } setLeave(true); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Keep the session on the device so it can be resumed (after every answer, and every 15 s in timed papers).
  useEffect(() => {
    if (phase === 'saving') return;
    try {
      localStorage.setItem(RESUME_KEY, JSON.stringify({
        cfg, questions, i, answers, checked, secs, started: started.current, savedAt: Date.now(), times: times.current,
        ticks: Object.fromEntries(Object.entries(ticks).map(([k, v]) => [k, [...v]])),
      }));
    } catch (_) { /* storage full: resume just won't be offered */ }
  }, [i, answers, checked, ticks, Math.floor(secs / 15)]);

  useEffect(() => {
    if (!paper || phase !== 'play') return undefined;
    const t = setInterval(() => setSecs((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [paper, phase]);

  const q = questions[i];
  useEffect(() => {
    qStart.current = Date.now();
    window.scrollTo(0, 0);
    if (q) track('q_view', { pq: q.past_question_id });
    const warm = (blocks) => (blocks || []).forEach((b) => { if (b && b.type === 'image') loadAsset({ bucket: b.bucket, path: b.path, asset: b.asset }); });
    const nq = questions[i + 1];
    if (nq) { warm(nq.earlier_blocks); warm(nq.context_blocks); warm(nq.stem_blocks); warm(nq.ref_blocks); }
    if (q) warm(q.mark_scheme_blocks);
  }, [i]);
  useEffect(() => { prefetchImages(questions.slice(i + 1, i + 3)); }, [i, questions]);

  const pid = q?.past_question_id;
  const answer = answers[pid];
  const result = checked[pid];
  const tk = ticks[pid] || new Set();

  const setAnswer = (v) => setAnswers((all) => ({ ...all, [pid]: v }));
  const setTk = (s) => setTicks((all) => ({ ...all, [pid]: s }));
  const recordTime = () => { if (pid != null) times.current[pid] = (times.current[pid] || 0) + (Date.now() - qStart.current); qStart.current = Date.now(); };
  const go = (to) => { recordTime(); setI(to); };

  // Auto-marked parts answer in the panel at the bottom, so the page stays put; written parts scroll to their marking.
  const toMarking = () => {
    const el = fbRef.current; if (!el) return;
    el.querySelectorAll('.ms-original').forEach((d) => { d.open = true; });
    el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  useEffect(() => { if (result && !deferred && !result.auto) fbRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [!!result, i]);
  // Right: the answer bounces. Wrong: a small shake. Only at the moment of checking, never when coming back to a part.
  const justChecked = useRef(false);
  useEffect(() => {
    if (!justChecked.current || !result?.auto) return;
    justChecked.current = false;
    animate(document.querySelector(result.correct ? '.option.right, .numeric' : '.option.missed, .numeric'), result.correct ? 'bounce' : 'shake');
    haptic(result.correct ? 'right' : 'wrong');
  }, [result]);

  function check() {
    recordTime();
    track('q_check', { pq: pid });
    justChecked.current = true;
    if (isAuto(q)) setChecked({ ...checked, [pid]: { auto: true, ...autoMark(q, answer) } });
    else setChecked({ ...checked, [pid]: { auto: false } });
  }
  function skip() {
    recordTime();
    track('q_skip', { pq: pid });
    setChecked({ ...checked, [pid]: { auto: isAuto(q), marks: 0, correct: false, skipped: true } });
  }

  // The AI mark counts when there is one; otherwise the student's own mark (auto for MCQ and numeric).
  function aiMarks(qq) { const c = aiGet(qq.past_question_id); return !isAuto(qq) && c?.state === 'done' && c.result ? Number(c.result.marks_awarded) || 0 : null; }
  function selfFor(qq) {
    const r = checked[qq.past_question_id];
    const t = ticks[qq.past_question_id] || new Set();
    if (r?.skipped) return 0;
    if (isAuto(qq)) {
      const a = r && r.auto ? r : autoMark(qq, answers[qq.past_question_id]);
      return a.correct ? a.marks : selfMarks(qq, t);
    }
    return selfMarks(qq, t);
  }
  function marksFor(qq) { const a = aiMarks(qq); return a != null && !checked[qq.past_question_id]?.skipped ? a : selfFor(qq); }

  async function finish() {
    recordTime();
    setPhase('saving');
    setError(null);
    const sent = {};
    const attempts = questions.map((qq) => {
      const c = aiGet(qq.past_question_id);
      const aid = !isAuto(qq) && c?.state === 'done' && !checked[qq.past_question_id]?.skipped ? c.id : null;
      if (aid) sent[qq.past_question_id] = aid;
      const ans = answers[qq.past_question_id];
      return {
        past_question_id: qq.past_question_id,
        marks_awarded: marksFor(qq),
        answer: checked[qq.past_question_id]?.skipped ? null : ans || null,
        ai_check_id: aid,
        time_ms: Math.round(times.current[qq.past_question_id] || 0),
      };
    });
    try {
      const res = await completeSession({
        mode: cfg.mode, subject: cfg.subject, attempts, unitId: cfg.unitId ?? null, topicId: cfg.topicId ?? null,
        dmin: cfg.dmin ?? null, dmax: cfg.dmax ?? null, paperCode: cfg.paperCode ?? null, startedAt: started.current,
      });
      clearResume();
      if (res?.session_id) aiBindSession(res.session_id, questions.filter((qq) => !isAuto(qq)).map((qq) => qq.past_question_id), sent);
      onFinished({ res, attempts, questions, cfg, answers, extras });
    } catch (e) {
      setError(e);
      setPhase(deferred ? 'mark' : 'play');
    }
  }

  function next() {
    if (i + 1 < total) go(i + 1);
    else finish();
  }

  function quit() {
    const any = Object.keys(answers).length || Object.keys(checked).length;
    if (!any) { clearResume(); onExit(); return; }
    setLeave(true);
  }

  // Keyboard: A to D pick, Enter checks or continues, arrows move (exam mode), T opens tools.
  const keys = useRef({});
  keys.current = { q, answer, result, deferred, phase, i, total, check, next, setAnswer, go, quit, toMarking, subj: q?.subject_code || cfg.subject };
  useEffect(() => {
    const onKey = (e) => {
      const k = keys.current;
      if (!k.q || k.phase !== 'play' || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
      if (document.querySelector('.sheet, .viewer')) return;
      if (!typing && (e.key === 't' || e.key === 'T') && hasTools(k.subj)) { e.preventDefault(); setTools(true); return; }
      if (e.key === 'Escape') { e.preventDefault(); k.quit(); return; }
      if (!typing && (e.key === 'm' || e.key === 'M') && k.result && !k.deferred) { e.preventDefault(); k.toMarking(); return; }
      if (!typing && k.q.answer_type === 'mcq' && !(k.result && !k.deferred)) {
        const map = { a: 'A', b: 'B', c: 'C', d: 'D', 1: 'A', 2: 'B', 3: 'C', 4: 'D' };
        const opt = map[e.key.toLowerCase()];
        if (opt) { e.preventDefault(); k.setAnswer({ ...(k.answer || {}), option: opt }); return; }
      }
      if (e.key === 'Enter' && !(typing && tag === 'TEXTAREA')) {
        if (!k.deferred && !k.result && hasAnswer(k.q, k.answer)) { e.preventDefault(); k.check(); } else if (!k.deferred && k.result) { e.preventDefault(); k.next(); } else if (k.deferred && !typing && k.i + 1 < k.total) { e.preventDefault(); k.go(k.i + 1); }
        return;
      }
      if (!typing && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        const to = k.i + (e.key === 'ArrowRight' ? 1 : -1);
        if (to < 0 || to >= k.total) return;
        if (k.deferred || (e.key === 'ArrowLeft') || k.result) { e.preventDefault(); k.go(to); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const leaveSheet = <LeaveSheet open={leave} onStay={() => setLeave(false)} onLeave={() => { setLeave(false); track('session_leave', { at: i }); onExit(); }} />;

  if (phase === 'mark') {
    return (
      <>
        <MarkPhase questions={questions} answers={answers} ticks={ticks} setTicks={setTicks} marksFor={marksFor} selfFor={selfFor}
          checked={checked} me={me} onCredits={onCredits} aiOn={aiOn} extras={extras}
          onSubmit={finish} onBack={() => setPhase('play')} error={error} saving={false} />
        {leaveSheet}
      </>
    );
  }

  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const nChecked = questions.filter((qq) => checked[qq.past_question_id]).length;
  const nAnswered = questions.filter((qq) => hasAnswer(qq, answers[qq.past_question_id])).length;
  // Before marking: say how many are blank, and if a paper is too quick to count toward the grade (tester P20, P26).
  function tryFinish() {
    recordTime();
    const blank = total - nAnswered;
    const dur = paper ? (cfg.durationMin ? cfg.durationMin * 60 : Math.round(totalMarks * 75)) : 0;
    const quick = paper && (Date.now() - new Date(started.current).getTime()) / 1000 < 0.4 * dur;
    if (blank > 0 || quick) setAskFinish({ blank, quick, need: Math.ceil((0.4 * dur) / 60) });
    else setPhase('mark');
  }
  const showFeedback = !deferred && !!result;
  const panel = showFeedback && result.auto && !result.skipped; // right or wrong, in the panel at the bottom
  const why = (q.marks || 1) > 1 && !result?.correct ? 'See the mark scheme'
    : trapLine(q, extras[pid]) || q.ai_explanation_blocks?.length || q.examiner_comment_blocks?.length ? 'See why' : null;
  const kbdHint = <p class="kbd-hint">{q.answer_type === 'mcq' ? 'Keys: A to D to pick, ' : 'Keys: '}Enter to {deferred ? 'go to the next question' : 'check and continue'}, ← → to move, M for the mark scheme, T for tools</p>;
  const aiHere = aiGet(pid);
  const checking = aiHere && (aiHere.state === 'running' || aiHere.state === 'queued');

  return (
    <div class={`player ${showFeedback ? 'checked' : ''}`}>
      <div class="player-top">
        <button class="x" onClick={quit} aria-label="Leave">✕</button>
        <div class="segbar" aria-label={`${deferred ? nAnswered : nChecked} of ${total} done`}>
          {questions.map((qq, k) => <span class={`seg-part ${(deferred ? hasAnswer(qq, answers[qq.past_question_id]) : checked[qq.past_question_id]) ? 'done' : ''} ${k === i ? 'cur' : ''}`} />)}
        </div>
        {paper
          ? <button class={`timer ${secs < 300 ? 'low' : ''}`} onClick={() => setTimerHidden(!timerHidden)} aria-label={timerHidden ? 'Show timer' : 'Hide timer'}>{timerHidden ? 'Timer hidden' : fmt(secs)}</button>
          : <span class="count">{i + 1}/{total}</span>}
        {hasTools(q.subject_code || cfg.subject) && <button class="icon-btn tools-btn" onClick={() => { setTools(true); track('tools_open', { pq: pid }); }} aria-label="Tools: formula sheet and calculator"><Icon name="ruler" size={22} /></button>}
      </div>
      {deferred && (
        <div class="qnav">
          {questions.map((qq, k) => (
            <button class={`dot ${k === i ? 'cur' : ''} ${hasAnswer(qq, answers[qq.past_question_id]) ? 'done' : ''}`} onClick={() => go(k)}
              ref={k === i ? (el) => { try { el?.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (_) { /* old browser */ } } : undefined}>
              {partLabel(qq).replace(/^Q/, '')}
            </button>
          ))}
        </div>
      )}
      <div class="player-body">
        {cfg.title && i === 0 && !result && <p class="lesson-title">{cfg.title}</p>}
        <QuestionCard q={q} value={answer} onChange={setAnswer} locked={showFeedback} deferred={deferred} extras={extras[pid]} practice={!deferred}
          follows={i > 0 && questions[i - 1]?.paper_code === q.paper_code && questions[i - 1]?.question_no === q.question_no}>
        {showFeedback && (
          <div class="feedback" ref={fbRef}>
            <MarkingBlock q={q} answer={answer} result={result} ticks={tk} setTicks={setTk} me={me} onCredits={onCredits} aiOn={aiOn} extras={extras[pid]} selfNow={selfFor(q)} />
          </div>
        )}
        {kbdHint}
        </QuestionCard>
        {error && <p class="form-error">Couldn't save: {String(error.message || error)}</p>}
      </div>

      {!deferred && !result && (
        <div class="footer">
          {i > 0 && <Btn kind="quiet" class="back" onClick={() => go(i - 1)} aria-label="Back to the last part">‹</Btn>}
          <Btn kind="quiet" onClick={skip}>Skip</Btn>
          <Btn onClick={check} disabled={!hasAnswer(q, answer)}>Check</Btn>
        </div>
      )}
      {!deferred && result && (
        <div class={`footer ${panel ? `fb ${result.correct ? 'ok' : 'no'}` : ''}`}>
          {panel && (
            <div class="fb-row" role="status">
              <Nib size={44} mood={result.correct ? 'celebrate' : 'keepgoing'} />
              <div class="fb-text"><b>{result.correct ? 'Nice one!' : 'Not quite'}</b>
                <span>{!result.correct && <>The answer is <Md text={answerText(q).replace(/^Option /, '')} inline />. </>}
                  {why && <button type="button" class="link" data-feature="play.mark_scheme" onClick={toMarking}>{why}</button>}</span></div>
            </div>
          )}
          {i > 0 && <Btn kind="quiet" class="back" onClick={() => go(i - 1)} aria-label="Back to the last part">‹</Btn>}
          {checking && <span class="chip small checking">Checking…</span>}
          <Btn class="block" onClick={next} disabled={phase === 'saving'}>
            {phase === 'saving' ? 'Saving…' : i + 1 < total ? 'Continue' : 'Finish'}
          </Btn>
        </div>
      )}
      {deferred && (
        <div class="footer">
          <Btn kind="quiet" disabled={i === 0} onClick={() => go(i - 1)}>‹ Back</Btn>
          {i + 1 < total
            ? <Btn kind="secondary" onClick={() => go(i + 1)}>Next</Btn>
            : <Btn onClick={tryFinish}>Finish and mark</Btn>}
        </div>
      )}
      <Sheet open={!!askFinish} onClose={() => setAskFinish(null)} title="Finish and mark?">
        {askFinish?.blank > 0 && <p>{askFinish.blank} of {total} {askFinish.blank === 1 ? 'part is' : 'parts are'} not answered. Blank parts score 0.</p>}
        {askFinish?.quick && <p>This is quicker than a real sitting, so it will be saved as practice and won't count toward your predicted grade. Papers count after about {askFinish.need} minutes.</p>}
        <Btn class="block" onClick={() => { setAskFinish(null); setPhase('mark'); }}>Finish and mark</Btn>
        <Btn kind="secondary" class="block" onClick={() => setAskFinish(null)}>Keep going</Btn>
      </Sheet>
      {paper && secs === 0 && phase === 'play' && (
        <div class="time-up"><p>Time is up. You can keep going or mark the paper now.</p><Btn onClick={() => setPhase('mark')}>Mark paper</Btn></div>
      )}
      {tools && <Lazy load={loadTools} name="ToolsSheet" open={tools} onClose={() => setTools(false)} subject={q.subject_code || cfg.subject} component={q.component} />}
      {leaveSheet}
    </div>
  );
}

function MarkPhase({ questions, answers, ticks, setTicks, marksFor, selfFor, checked, onSubmit, onBack, error, me, onCredits, aiOn = true, extras }) {
  const [open, setOpen] = useState(null);
  const total = questions.reduce((a, q) => a + (q.marks || 1), 0);
  const got = questions.reduce((a, q) => a + marksFor(q), 0);
  // Written parts with a typed answer or a photo that have no AI check yet can all be sent at once.
  const batch = aiOn ? questions.filter((q) => !isAuto(q) && aiReady(q, me) && !aiGet(q.past_question_id)
    && (String(answers[q.past_question_id]?.text || '').trim() || (PHOTOS.get(q.past_question_id) || []).length)) : [];
  const batchCost = batch.reduce((a, q) => a + aiCost(q, me?.settings), 0);
  const pending = questions.filter((q) => { const c = aiGet(q.past_question_id); return c && (c.state === 'queued' || c.state === 'running'); }).length;
  const oq = open != null ? questions.find((q) => q.past_question_id === open) : null;
  const how = (q, a) => {
    if (!a) return 'no answer';
    if (a.option) return `your answer: ${a.option}`;
    if (a.value) return `your answer: ${a.value}`;
    if (a.text) return 'your answer: typed';
    if (Number(a.photos) > 0) return 'your answer: photo';
    if (a.paper) return 'your answer: on paper';
    return 'no answer';
  };
  return (
    <div class="screen markphase">
      <header class="mark-head">
        <button class="x" onClick={onBack} aria-label="Back to the questions">‹</button>
        <div><h2>Mark your answers</h2><p class="muted small">Multiple choice is marked for you. For the rest, count your marks against the mark scheme{aiOn ? ', or check with AI' : ''}.</p></div>
      </header>
      {batch.length > 0 && Number(me?.credits ?? 0) >= batchCost && (
        <Btn kind="secondary" class="block" onClick={() => { batch.forEach((q) => aiQueue(q.past_question_id, aiBody(q, answers[q.past_question_id]?.text))); track('ai_check_start', { n: batch.length }); }}>
          Check {batch.length} written answer{batch.length === 1 ? '' : 's'} with AI · {batchCost} credit{batchCost === 1 ? '' : 's'}
        </Btn>
      )}
      {pending > 0 && <p class="muted small">{pending} answer{pending === 1 ? '' : 's'} being checked. You can submit now; the AI marks are added when they land.</p>}
      <ul class="mark-list">
        {questions.map((q) => {
          const pid = q.past_question_id;
          const a = answers[pid];
          const auto = isAuto(q) ? autoMark(q, a) : null;
          const m = marksFor(q);
          const c = aiGet(pid);
          return (
            <li class={`mark-item ${auto?.correct ? 'ok' : ''}`}>
              <button class="mark-row" onClick={() => setOpen(pid)}>
                <span class="chip small">{partLabel(q)}</span>
                <span class="mark-ans muted">{q.marks || 1} mark{(q.marks || 1) === 1 ? '' : 's'} · {how(q, a)}{c && (c.state === 'queued' || c.state === 'running') ? ' · checking' : ''}</span>
                <b>{m}/{q.marks || 1}</b>
                <span class="go">›</span>
              </button>
            </li>
          );
        })}
      </ul>
      <Sheet open={!!oq} onClose={() => setOpen(null)} title={oq ? `${partLabel(oq)} · ${oq.marks || 1} mark${(oq.marks || 1) === 1 ? '' : 's'}` : ''}>
        {oq && (
          <div class="mark-detail">
            <Blocks blocks={oq.stem_blocks} class="stem small" />
            {answers[oq.past_question_id]?.text && <p class="your"><b>Your answer:</b> {answers[oq.past_question_id].text}</p>}
            <MarkingBlock q={oq} answer={answers[oq.past_question_id]} result={checked[oq.past_question_id]}
              ticks={ticks[oq.past_question_id] || new Set()} setTicks={(s) => setTicks((all) => ({ ...all, [oq.past_question_id]: s }))}
              me={me} onCredits={onCredits} aiOn={aiOn} extras={extras?.[oq.past_question_id]} selfNow={selfFor(oq)} />
            <Btn class="block" kind="secondary" onClick={() => setOpen(null)}>Done</Btn>
          </div>
        )}
      </Sheet>
      {error && <p class="form-error">Couldn't save: {String(error.message || error)}</p>}
      <div class="footer sticky-total">
        <span class="score-pill">{got}/{total}</span>
        <Btn class="block" onClick={onSubmit}>Submit marks</Btn>
      </div>
    </div>
  );
}

// One answered question: the question, what you answered, your marks and the mark scheme.
export function ReviewItem({ item, me, onCredits }) {
  const { q, answer, marks_awarded: got, marks_max: max } = item;
  if (!q) return <p class="muted">This question isn't available to view right now.</p>;
  const auto = isAuto(q) ? autoMark(q, answer) : null;
  const yours = answer ? (answer.option ? `Option ${answer.option}` : answer.value != null && answer.value !== '' ? String(answer.value) : answer.text || (answer.paper ? 'Written on paper' : '')) : '';
  const c = aiGet(q.past_question_id);
  return (
    <div class="review-item">
      <p class="muted small">{q.code} · {got}/{max} mark{max === 1 ? '' : 's'}</p>
      <QuestionCard q={q} value={answer} onChange={() => {}} locked deferred={false} />
      <div class={`your-answer ${auto ? (auto.correct ? 'ok' : 'missed') : ''}`}><b>Your answer:</b> {yours || <span class="muted">No answer</span>}</div>
      {auto && !auto.correct && <div class="model"><b>The answer was</b> <Md text={answerText(q).replace(/^Option /, '')} inline /></div>}
      {!auto && <SelfMark q={q} ticks={new Set()} setTicks={() => {}} readOnly />}
      {!auto && c && <AiResult pid={q.past_question_id} max={max} />}
      {trapLine(q, item.extras) && <p class="trap muted small">Examiners' report: {trapLine(q, item.extras)}</p>}
      {me && <HelpLink q={q} me={me} onCredits={onCredits} />}
      <Explain q={q} />
    </div>
  );
}

export function ReviewSheet({ item, onClose, me, onCredits }) {
  if (!item) return null;
  return (
    <Sheet open={!!item} onClose={onClose} title="Review">
      <ReviewItem item={item} me={me} onCredits={onCredits} />
      <Btn class="block" kind="secondary" onClick={onClose}>Close</Btn>
    </Sheet>
  );
}
