// Focus timer (design spec 11 section 12): a full-screen ring with 25/5, 45/10 or Custom (focus 5 to 90 min, break 1 to
// 20). Nib thinks during focus and sleeps during the break. It counts only while the app is in front, and its minutes
// go to time studying only (no credits, quests, streak or boards; the server caps it at 180 minutes a day).
import { useEffect, useRef, useState } from 'preact/hooks';
import { Btn, Nib } from '../kit.jsx';
import { Icon } from '../icons-more.jsx';
import { subjectMeta } from '../api.js';
import { flush, setFocus } from '../timeLog.js';
import { usePlaying } from '../playing.js';
import { haptic } from '../motion.js';
import './focus.css';

const PRESETS = [[25, 5], [45, 10]];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || lo)));
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function Focus({ subject, onClose }) {
  const [plan, setPlan] = useState([25, 5]);
  const [custom, setCustom] = useState(false);
  const [phase, setPhase] = useState('ready'); // ready | focus | break | done
  const [left, setLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const last = useRef(0);
  usePlaying(true, running && phase === 'focus');
  const total = (phase === 'break' ? plan[1] : plan[0]) * 60;

  useEffect(() => {
    if (!running) return undefined;
    last.current = Date.now();
    const t = setInterval(() => {
      if (document.visibilityState === 'hidden') { last.current = Date.now(); return; } // counts only in front
      const now = Date.now(); const dt = (now - last.current) / 1000; last.current = now;
      setLeft((l) => Math.max(0, l - dt));
    }, 500);
    const vis = () => { if (document.visibilityState === 'hidden') { setRunning(false); } };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [running]);
  useEffect(() => { setFocus(running && phase === 'focus', subject); }, [running, phase, subject]);
  useEffect(() => () => { setFocus(false); flush(); }, []);
  useEffect(() => {
    if (left > 0 || !running) return;
    if (phase === 'focus') { setPhase('break'); setLeft(plan[1] * 60); }
    else { setPhase('done'); setRunning(false); flush(); haptic('done'); }
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(p) { setPlan(p); setLeft(p[0] * 60); setPhase('ready'); setRunning(false); }
  function begin() { setPhase('focus'); setLeft(plan[0] * 60); setRunning(true); }
  const r = 110; const c = 2 * Math.PI * r; const frac = phase === 'ready' ? 1 : left / total;
  return (
    <div class="focus-screen" role="dialog" aria-label="Focus timer">
      <div class="focus-top">
        <Btn kind="ghost" onClick={onClose} aria-label="Close timer">✕</Btn>
        <b>{phase === 'break' ? 'Break' : 'Focus'}{subject ? ` · ${subjectMeta(subject).name}` : ''}</b>
        <span style={{ width: '44px' }} />
      </div>
      <div class="focus-ring">
        <svg viewBox="0 0 260 260" width="260" height="260" aria-hidden="true">
          <circle cx="130" cy="130" r={r} fill="none" stroke="var(--surface-2)" stroke-width="14" />
          <circle cx="130" cy="130" r={r} fill="none" stroke={phase === 'break' ? '#22B573' : '#D4213D'} stroke-width="14" stroke-linecap="round"
            stroke-dasharray={c} stroke-dashoffset={c * (1 - frac)} transform="rotate(-90 130 130)" />
        </svg>
        <div class="focus-mid"><Nib mood={phase === 'break' ? 'sleepy' : phase === 'done' ? 'celebrate' : 'thinking'} size={72} />
          <b class="focus-time" aria-live="off">{mmss(phase === 'ready' ? plan[0] * 60 : left)}</b></div>
      </div>
      {phase === 'done' && <p class="center" role="status">Nice focus! Those minutes count towards your time studying.</p>}
      {phase === 'ready' && (
        <>
          <div class="chips focus-presets" role="radiogroup" aria-label="Timer length">
            {PRESETS.map((p) => <button type="button" role="radio" aria-checked={!custom && plan[0] === p[0] ? 'true' : 'false'} class={`chip ${!custom && plan[0] === p[0] ? 'on' : ''}`} onClick={() => { setCustom(false); pick(p); }}>{p[0]} / {p[1]}</button>)}
            <button type="button" role="radio" aria-checked={custom ? 'true' : 'false'} class={`chip ${custom ? 'on' : ''}`} onClick={() => setCustom(true)}>Custom</button>
          </div>
          {custom && (
            <div class="focus-custom">
              <label>Focus (min) <input type="number" min="5" max="90" value={plan[0]} onChange={(e) => pick([clamp(e.target.value, 5, 90), plan[1]])} /></label>
              <label>Break (min) <input type="number" min="1" max="20" value={plan[1]} onChange={(e) => pick([plan[0], clamp(e.target.value, 1, 20)])} /></label>
            </div>
          )}
          <Btn class="block" onClick={begin}><Icon name="play" size={18} /> Start</Btn>
        </>
      )}
      {(phase === 'focus' || phase === 'break') && (
        <div class="row center-row">
          <Btn kind="primary" onClick={() => setRunning(!running)}><Icon name={running ? 'pause' : 'play'} size={18} /> {running ? 'Pause' : 'Resume'}</Btn>
          <Btn kind="ghost" onClick={() => { setRunning(false); setPhase('done'); flush(); }}>Stop</Btn>
        </div>
      )}
      {phase === 'done' && <Btn class="block" onClick={() => pick(plan)}>Again</Btn>}
      <p class="muted tiny center">Timer minutes count towards time studying only. It pauses when you leave the app.</p>
    </div>
  );
}
