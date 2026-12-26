// One tip at a time at the top of Learn (design spec 11 section 10). Which tip shows is decided by nudges.js (the
// tip engine replaces its rule); a dismissed tip is saved on the profile (tips_seen) and never comes back.
import { useEffect, useState } from 'preact/hooks';
import { sb } from '../api.js';
import { Nib } from '../kit.jsx';
import { mayShow, shown } from '../nudges.js';

// Starting set. Each: id, mood, bold line (6 words or fewer), plain line (12 or fewer), button, route.
export function startingTips({ streak = 0, examSet = false }) {
  return [
    streak >= 2 && { id: 'streak_keep', mood: 'worried', title: `Keep your ${streak}-day streak`, line: 'A five-minute set today keeps it going.', btn: 'Start 5 min', route: 'start' },
    { id: 'little_often', mood: 'happy', title: 'Little and often', line: 'Ten minutes a day beats one long night before the exam.' },
    !examSet && { id: 'exam_date', mood: 'thinking', title: 'Set your exam date', line: 'Get a countdown and a plan that fits it.', btn: 'Set it', route: 'me/study' },
    { id: 'wrong_counts', mood: 'keepgoing', title: 'Wrong answers count too', line: 'Every mistake goes to Mistakes, so you can fix it later.', btn: 'See Mistakes', route: 'practice/mistakes' },
  ].filter(Boolean);
}

export function Tip({ tips, seen = [], onAct }) {
  const [gone, setGone] = useState(seen);
  const [tip, setTip] = useState(null);
  useEffect(() => {
    const next = (tips || []).find((t) => !gone.includes(t.id));
    if (next && mayShow('tip')) { setTip(next); shown('tip'); }
  }, []);
  if (!tip) return null;
  const close = () => { setGone([...gone, tip.id]); setTip(null); sb.rpc('app_tip_seen', { p_tip: tip.id }).then(() => {}, () => {}); };
  return (
    <section class="card tip" role="note" aria-label="Tip">
      <Nib mood={tip.mood} size={50} />
      <div class="tip-text"><b>{tip.title}</b>{tip.line && <p>{tip.line}</p>}{tip.btn && <button type="button" class="link" onClick={() => { close(); onAct?.(tip); }}>{tip.btn}</button>}</div>
      <button type="button" class="tip-x" aria-label="Dismiss this tip" onClick={close}>×</button>
    </section>
  );
}
