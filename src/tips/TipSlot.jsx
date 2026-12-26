// The one tip on Learn › Today, under the Start card. Draws nothing until there is something to say, so the page
// doesn't jump: it opens below what the student is reading. Loaded when idle.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Btn, Nib } from '../kit.jsx';
import { Icon } from '../icons-more.jsx';
import { TARGET, ICON, tipDone, tipFor, tipSeen } from './tips.js';
import './tips.css';

// setDone: a set is finished today. onOpen(id, pick) may handle the button itself (plan, exam date, start); return true if so.
export function TipSlot({ uid, subject, subjectName, setDone, streak, examDays, go, onOpen }) {
  const [t, setT] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    let on = true;
    if (uid) tipFor({ uid, subject, subjectName, setDone, streak, examDays }).then((x) => { if (on) setT(x); }).catch(() => {});
    return () => { on = false; };
  }, [uid, setDone]); // eslint-disable-line react-hooks/exhaustive-deps
  // It counts as shown only after two seconds in view with the page in front.
  useEffect(() => {
    if (!t || !box.current) return undefined;
    let timer = null; let done = false;
    const start = () => { if (!done && !timer && document.visibilityState !== 'hidden') timer = setTimeout(() => { done = true; tipSeen(uid, t); }, 2000); };
    const stop = () => { clearTimeout(timer); timer = null; };
    if (typeof IntersectionObserver !== 'function') { start(); return stop; }
    const io = new IntersectionObserver((e) => (e[0].isIntersecting ? start() : stop()), { threshold: 0.6 });
    io.observe(box.current);
    return () => { io.disconnect(); stop(); };
  }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t) return null;
  const act = () => { tipDone(uid, t, 'o'); setT(null); if (!onOpen?.(t.pick.id, t.pick)) go(TARGET[t.pick.id] || 'home'); };
  const close = () => { tipDone(uid, t, 'x'); setT(null); };
  return (
    <section class="tip-card" ref={box} aria-label="Tip">
      <span class="tip-ic"><Icon name={ICON[t.pick.id] || 'target'} size={24} /></span>
      <div class="tip-text"><b>{t.words.bold}</b><p>{t.words.line}</p></div>
      <Nib size={44} mood="happy" class="tip-nib" />
      <Btn class="tip-go" onClick={act}>{t.words.button}</Btn>
      <button type="button" class="tip-x" aria-label="Close this tip and don't show it again" onClick={close}><Icon name="close" size={20} /></button>
    </section>
  );
}
