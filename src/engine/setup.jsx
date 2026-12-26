// Set-up in two screens (ledger 83 and 84), then the walkthrough opens on the first question.
// 1 level, school year and age range, 2 subjects, next exam and a username (required, one free suggestion filled in).
// School and flag moved into the walkthrough; the target grade is in Settings.
import { useEffect, useRef, useState } from 'preact/hooks';
import { LEVEL_NAME, SUBJECT_META, deviceTimeZone } from '../api.js';
import { Btn, Nib, SubjectTile } from '../ui.jsx';
import { logEvent, nextSeries } from '../api/engine.js';
import { checkUsername, setAgeRange, setUsername } from '../api/social.js';
import { tourQuiz } from '../api/tips.js';
import { openTour } from '../tour/open.js';
import { AgeChips, UsernameField, youngAge } from '../screens/social/UsernameField.jsx';
import './engine.css';

const YEARS = [[9, 'Year 9'], [10, 'Year 10'], [11, 'Year 11'], [12, 'Year 12'], [13, 'Year 13'], [0, 'Other']];
// Main CAIE countries, suggested from the phone's time zone (no location prompt).
export const COUNTRIES = [['PK', 'Pakistan', 'Asia/Karachi'], ['AE', 'United Arab Emirates', 'Asia/Dubai'], ['SA', 'Saudi Arabia', 'Asia/Riyadh'],
  ['QA', 'Qatar', 'Asia/Qatar'], ['OM', 'Oman', 'Asia/Muscat'], ['KW', 'Kuwait', 'Asia/Kuwait'], ['BH', 'Bahrain', 'Asia/Bahrain'],
  ['EG', 'Egypt', 'Africa/Cairo'], ['MY', 'Malaysia', 'Asia/Kuala_Lumpur'], ['LK', 'Sri Lanka', 'Asia/Colombo'], ['BD', 'Bangladesh', 'Asia/Dhaka'],
  ['IN', 'India', 'Asia/Kolkata'], ['GB', 'United Kingdom', 'Europe/London'], ['NG', 'Nigeria', 'Africa/Lagos'], ['KE', 'Kenya', 'Africa/Nairobi']];
export const suggestCountry = (tz = deviceTimeZone()) => (COUNTRIES.find((c) => c[2] === tz) || [null])[0];
// Same rule as pp_profiles.under16: only Years 12 and 13, with an age range of 16 or over, are 16+ (the stricter wins).
export const isUnder16 = (year, level = null, age = '16_17') => year == null || ![12, 13].includes(year) || level === 'O' || level === 'both' || youngAge(age);

export function Setup({ profile, user = null, onDone, saving = false }) {
  const [step, setStep] = useState(0);
  const [level, setLevel] = useState(profile?.level || null);
  const [year, setYear] = useState(profile?.school_year ?? null);
  const [age, setAge] = useState(profile?.age_range ?? null);
  const [uname, setUname] = useState('');
  const [unameOk, setUnameOk] = useState(false);
  const [saveErr, setSaveErr] = useState(null);
  const [subjects, setSubjects] = useState(profile?.subjects || []);
  const [exam, setExam] = useState(profile?.exam_series ? { series: profile.exam_series, year: profile.exam_year } : null);
  const [examUnsure, setExamUnsure] = useState(false);
  const [starting, setStarting] = useState(false);
  const prefetch = useRef({ key: '', p: null });
  const root = useRef(null);
  const levels = level === 'both' ? ['O', 'A'] : level ? [level] : [];
  const series = nextSeries();
  useEffect(() => { logEvent('onb_step', String(step + 1)); }, [step]);
  // A free username is waiting when screen 2 opens; the student can change it. Asked for as soon as an age is picked, so
  // it is there in time; if it isn't, the field shows its own suggestions.
  const stepNow = useRef(step); stepNow.current = step;
  useEffect(() => {
    if (age && !uname) checkUsername('').then((r) => { if (stepNow.current === 0) setUname((v) => v || r?.suggestions?.[0] || ''); }).catch(() => {});
  }, [!!age]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = subjects.length > 0 && (!!exam || examUnsure) && unameOk;
  const quiz = () => {
    const key = subjects.join();
    if (prefetch.current.key !== key) prefetch.current = { key, p: tourQuiz(subjects).catch(() => null) };
    return prefetch.current.p;
  };
  // The first questions are fetched as soon as this screen is complete, so the first one shows at once.
  useEffect(() => {
    if (step !== 1 || !ready) return undefined;
    const t = setTimeout(quiz, 500);
    return () => clearTimeout(t);
  }, [step, ready, subjects.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const canNext = [!!level && year !== null && !!age, ready][step];

  async function finish() {
    // The username is required (ledger 63); a name taken at the last second keeps them here with the reason.
    setSaveErr(null);
    try { await setUsername(uname); if (age) await setAgeRange(age); } catch (e) { setSaveErr(e.message || 'That username could not be saved.'); setUnameOk(false); return; }
    const patch = { level, subjects, school_year: year, onboarded_at: new Date().toISOString(), exam_series: exam?.series || null, exam_year: exam?.year || null };
    logEvent('onb_done', 'setup', { fields_filled: exam ? 1 : 0 });
    setStarting(true);
    const first = quiz();
    await onDone(patch, null);
    // Saved: this screen is gone and the walkthrough opens over the app. Still here means the save failed, and says so above.
    await new Promise((ok) => setTimeout(ok, 60));
    if (root.current) { setStarting(false); return; }
    openTour({ uid: profile?.user_id || user?.id, profile: { ...profile, ...patch, username: uname, age_range: age, under16: isUnder16(year, level, age) }, subject: subjects[0], quiz: first });
  }

  return (
    <div class="onb" ref={root}>
      <div class="onb-top">
        {step > 0 ? <button class="x" onClick={() => setStep(step - 1)} aria-label="Back">←</button> : <span />}
        <div class="dots" aria-label={`Step ${step + 1} of 2`}>{[0, 1].map((i) => <span class={`dot ${i <= step ? 'on' : ''}`}>{i <= step ? '●' : '○'}</span>)}</div>
      </div>
      {step === 0 && (
        <>
          <Nib size={56} mood="happy" say="Hi, I'm Nib. Two quick screens and we start." />
          <h2>What are you studying?</h2>
          <div class="choice-grid">
            {[['O', 'O Level'], ['A', 'AS & A Level']].map(([id, label]) => (
              <button class={`choice ${level === id ? 'on' : ''}`} onClick={() => { setLevel(id); setSubjects(subjects.filter((c) => SUBJECT_META.find((m) => m.code === c)?.level === id)); }}><b>{label}</b></button>
            ))}
          </div>
          <button class={`link-btn ${level === 'both' ? 'on' : ''}`} onClick={() => setLevel('both')}>{level === 'both' ? 'Both picked' : 'Both'}</button>
          <p class="label">School year</p>
          <div class="eng-setup-chips">{YEARS.map(([v, l]) => <button class={`chip ${year === v ? 'on' : ''}`} onClick={() => setYear(v)}>{l}</button>)}</div>
          <p class="label">Age</p>
          <AgeChips value={age} onChange={setAge} />
          {(age === 'u13' || age === '13_15') && <p class="notice small">Under 16? Check with a parent, and don't use your real name.</p>}
        </>
      )}
      {step === 1 && (
        <>
          <h2>Pick your subjects</h2>
          {levels.map((lv) => (
            <div>
              {levels.length > 1 && <h3 class="label">{LEVEL_NAME[lv]}</h3>}
              <div class="choice-grid">
                {SUBJECT_META.filter((s) => s.level === lv).map((s) => (
                  <button class={`choice ${subjects.includes(s.code) ? 'on' : ''}`} style={{ '--accent': s.color }}
                    onClick={() => setSubjects(subjects.includes(s.code) ? subjects.filter((x) => x !== s.code) : [...subjects, s.code])}>
                    <SubjectTile subject={s} size={40} /><b>{s.name}</b><small class="muted">{s.code}</small>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <p class="label">Next exam</p>
          <div class="eng-setup-chips">
            {series.map((x) => <button class={`chip ${exam?.series === x.series && exam?.year === x.year ? 'on' : ''}`} onClick={() => { setExam(x); setExamUnsure(false); }}>{x.label}</button>)}
            <button class={`chip ${examUnsure ? 'on' : ''}`} onClick={() => { setExam(null); setExamUnsure(true); }}>Not sure yet</button>
          </div>
          <UsernameField value={uname} onChange={(v, ok) => { setUname(v); setUnameOk(ok); }} />
          {saveErr && <p class="small form-err" role="alert">{saveErr}</p>}
        </>
      )}
      <div class="footer">
        {step < 1
          ? <Btn class="block" disabled={!canNext} onClick={() => setStep(step + 1)}>Continue</Btn>
          : <Btn class="block" disabled={saving || starting || !canNext} onClick={finish}>{saving || starting ? 'Starting…' : 'Start my first quiz'}</Btn>}
      </div>
    </div>
  );
}
