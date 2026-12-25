import { useState } from 'preact/hooks';
import { LEVEL_NAME, SUBJECT_META } from '../api.js';
import { Btn, Nib } from '../ui.jsx';

const LEVELS = [
  { id: 'O', big: '📘', label: 'O Level', note: 'Grades 9 and 10' },
  { id: 'A', big: '🎓', label: 'AS & A Level', note: 'Grades 11 and 12' },
  { id: 'both', big: '📚', label: 'Both', note: 'I study a mix' },
];
const GOALS = [
  { id: 'top_grade', big: '🏆', label: 'Get an A or A*' },
  { id: 'pass', big: '✅', label: 'Pass with confidence' },
  { id: 'weak_topics', big: '🎯', label: 'Fix my weak topics' },
  { id: 'habit', big: '🔥', label: 'Practise a little every day' },
  { id: 'retake', big: '🔁', label: 'Prepare for a retake' },
];
const STRUGGLES = [
  'Running out of time', 'Long written answers', 'Calculations', 'Definitions and key terms',
  'Diagrams and graphs', 'Exam technique', 'Remembering content', 'Staying motivated', 'Knowing where to start',
];

// First-time setup: level, subjects, goal and what they find hard.
export function Onboarding({ profile, onDone, saving }) {
  const [step, setStep] = useState(0);
  const [level, setLevel] = useState(profile?.level || null);
  const [subjects, setSubjects] = useState(profile?.subjects || []);
  const [goal, setGoal] = useState(profile?.goal || null);
  const [struggles, setStruggles] = useState(profile?.struggles || []);
  const levels = level === 'both' ? ['O', 'A'] : level ? [level] : [];
  const toggle = (list, set, v, max = 20) => set(list.includes(v) ? list.filter((x) => x !== v) : list.length < max ? [...list, v] : list);
  const steps = 4;
  const canNext = [!!level, subjects.length > 0, !!goal, true][step];
  const finish = () => onDone({ level, subjects, goal, struggles, onboarded_at: new Date().toISOString() });

  return (
    <div class="onb">
      <div class="onb-top">
        {step > 0 ? <button class="x" onClick={() => setStep(step - 1)} aria-label="Back">←</button> : <span />}
        <div class="bar big"><div class="bar-fill" style={{ width: `${((step + 1) / steps) * 100}%` }} /></div>
      </div>
      {step === 0 && (
        <>
          <Nib size={84} mood="happy" say="Hi, I'm Nib! Let's set up your practice." />
          <h2>What are you studying?</h2>
          <div class="choice-grid">
            {LEVELS.map((l) => (
              <button class={`choice ${level === l.id ? 'on' : ''}`} onClick={() => { setLevel(l.id); setSubjects(subjects.filter((c) => (l.id === 'both' ? true : SUBJECT_META.find((m) => m.code === c)?.level === l.id))); }}>
                <span class="big">{l.big}</span><b>{l.label}</b><small class="muted">{l.note}</small>
              </button>
            ))}
          </div>
        </>
      )}
      {step === 1 && (
        <>
          <h2>Pick your subjects</h2>
          <p class="muted small">You can add more later from the subject menu.</p>
          {levels.map((lv) => (
            <div>
              {levels.length > 1 && <h3 class="label">{LEVEL_NAME[lv]}</h3>}
              <div class="choice-grid">
                {SUBJECT_META.filter((s) => s.level === lv).map((s) => (
                  <button class={`choice ${subjects.includes(s.code) ? 'on' : ''}`} style={{ '--accent': s.color }} onClick={() => toggle(subjects, setSubjects, s.code)}>
                    <span class="big">{s.emoji}</span><b>{s.name}</b><small class="muted">{s.code}</small>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      )}
      {step === 2 && (
        <>
          <h2>What's your main goal?</h2>
          <div class="choice-grid">
            {GOALS.map((g) => (
              <button class={`choice ${goal === g.id ? 'on' : ''}`} onClick={() => setGoal(g.id)}><span class="big">{g.big}</span><b>{g.label}</b></button>
            ))}
          </div>
        </>
      )}
      {step === 3 && (
        <>
          <h2>What do you find hard?</h2>
          <p class="muted small">Pick any that apply. This helps Nib suggest what to practise.</p>
          <div class="chips">
            {STRUGGLES.map((x) => <button class={`chip ${struggles.includes(x) ? 'on' : ''}`} onClick={() => toggle(struggles, setStruggles, x, 12)}>{x}</button>)}
          </div>
        </>
      )}
      <div class="footer">
        {step < steps - 1
          ? <Btn class="block" disabled={!canNext} onClick={() => setStep(step + 1)}>Continue</Btn>
          : <Btn class="block" disabled={saving} onClick={finish}>{saving ? 'Saving…' : "Let's go"}</Btn>}
      </div>
    </div>
  );
}
