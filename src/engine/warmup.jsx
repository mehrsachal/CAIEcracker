// 60-second warm-up (C14): quick cards of formulas, tests and identities. Original cards, graded on the phone,
// never used for anything competitive. Counts toward study time (up to 2 minutes a run) and warm-up badges.
import { usePlaying } from '../playing.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { subjectMeta } from '../api.js';
import { Btn, ErrorBox } from '../ui.jsx';
import { finishDrill, loadDrillDeck, loadDrillSubjects, logEvent } from '../api/engine.js';
import { BadgeIcon } from '../icons-more.jsx';
import './engine.css';

const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

export function Warmup({ subjects = [], onClose, seconds = 60 }) {
  usePlaying();
  const [avail, setAvail] = useState(null);
  const [subject, setSubject] = useState(null);
  const [cards, setCards] = useState(null);
  const [i, setI] = useState(0);
  const [right, setRight] = useState(0);
  const [picked, setPicked] = useState(null);
  const [left, setLeft] = useState(seconds);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState(null);
  const started = useRef(0);
  useEffect(() => { loadDrillSubjects().then((r) => setAvail((r || []).map((x) => x.subject))).catch(setErr); }, []);
  const mine = (avail || []).filter((c) => !subjects.length || subjects.includes(c));
  const choices = mine.length ? mine : avail || [];

  async function start(code) {
    setErr(null); setSubject(code);
    try {
      const deck = await loadDrillDeck(code);
      setCards(deck.map((c) => ({ ...c, options: shuffle([c.answer, ...(c.wrong || [])]) })));
      setI(0); setRight(0); setPicked(null); setLeft(seconds); setDone(null); started.current = Date.now();
      logEvent('warmup_start', 'warmup', { subject: code });
    } catch (e) { setErr(e); }
  }
  const end = async (r = right, n = i) => {
    if (done) return;
    const total = Math.max(1, n);
    setDone({ right: r, total });
    try {
      const res = await finishDrill(subject, null, Math.min(r, total), total, Date.now() - started.current);
      setDone({ right: r, total, badges: res?.badges_earned || [], best: res?.best });
      // A badge is a peak: short celebration (lazy, respects reduced motion).
      if ((res?.badges_earned || []).length) import('../celebrate.js').then((m) => m.celebrate()).catch(() => {});
    } catch (_) { /* the score still shows */ }
  };
  useEffect(() => {
    if (!cards || done) return undefined;
    if (left <= 0) { end(); return undefined; }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left, cards, done]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (opt) => {
    if (picked) return;
    const c = cards[i]; const ok = opt === c.answer;
    setPicked(opt);
    const r = right + (ok ? 1 : 0); setRight(r);
    setTimeout(() => {
      setPicked(null);
      if (i + 1 >= cards.length) end(r, i + 1); else setI(i + 1);
    }, ok ? 350 : 900);
  };

  if (err) return <div class="screen"><ErrorBox error={err} onRetry={() => { setErr(null); if (subject) start(subject); }} /><Btn kind="ghost" onClick={onClose}>Close</Btn></div>;
  if (!cards) {
    return (
      <div class="screen eng-warmup">
        <h2>60-second warm-up</h2>
        <p class="muted small">Quick cards to get your brain going: formulas, tests and identities. Pick a subject.</p>
        {avail === null ? <p class="muted">Loading…</p> : choices.length === 0 ? <p class="muted">No warm-ups for your subjects yet.</p> : (
          <div class="eng-drill-opts">{choices.map((c) => <Btn kind="secondary" onClick={() => start(c)}>{subjectMeta(c).name}</Btn>)}</div>
        )}
        <button class="link-btn" onClick={onClose}>Back</button>
      </div>
    );
  }
  if (done) {
    return (
      <div class="screen eng-warmup center">
        <h2>{done.right} of {done.total} right</h2>
        {done.best != null && <p class="muted small">Your best in {subjectMeta(subject).short}: {done.best}</p>}
        {(done.badges || []).map((b) => <p class="eng-badge-earned"><BadgeIcon badge={b} size={20} /> <b>{b.name} earned</b></p>)}
        <Btn class="block" onClick={() => start(subject)}>Go again</Btn>
        <button class="link-btn" onClick={onClose}>Done</button>
      </div>
    );
  }
  const c = cards[i];
  return (
    <div class="screen eng-warmup">
      <div class="row-btns"><small class="muted">{subjectMeta(subject).short} · {right} right</small><b aria-live="polite">{left}s</b></div>
      <h2 class="eng-drill-q">{c.prompt}</h2>
      <div class="eng-drill-opts">
        {c.options.map((o) => (
          <button class={`option ${picked ? (o === c.answer ? 'correct' : o === picked ? 'wrong' : '') : ''}`} onClick={() => pick(o)}>{o}</button>
        ))}
      </div>
      <button class="link-btn" onClick={() => end()}>Stop</button>
    </div>
  );
}
