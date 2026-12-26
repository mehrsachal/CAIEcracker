// First five minutes (spec 08): three setup screens, then the first quiz starts straight away.
// 1 level, school year and age range, 2 subjects and next exam, 3 "Almost done" (username, required; school, target grade, flag optional).
import { useEffect, useRef, useState } from 'preact/hooks';
import { LEVEL_NAME, SUBJECT_META, deviceTimeZone } from '../api.js';
import { Btn, Nib, SubjectTile } from '../ui.jsx';
import { loadFirstQuiz, logEvent, nextSeries } from '../api/engine.js';
import { saveSetupSocial, setAgeRange, setUsername } from '../api/social.js';
import { AgeChips, UsernameField, youngAge } from '../screens/social/UsernameField.jsx';
import { FlagRow, SchoolPicker } from '../screens/social/pickers.jsx';
import './engine.css';

const YEARS = [[9, 'Year 9'], [10, 'Year 10'], [11, 'Year 11'], [12, 'Year 12'], [13, 'Year 13'], [0, 'Other']];
const TARGETS = [['A*', 'A*'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['E', 'Just pass']];
// Main CAIE countries, suggested from the phone's time zone (no location prompt).
export const COUNTRIES = [['PK', 'Pakistan', 'Asia/Karachi'], ['AE', 'United Arab Emirates', 'Asia/Dubai'], ['SA', 'Saudi Arabia', 'Asia/Riyadh'],
  ['QA', 'Qatar', 'Asia/Qatar'], ['OM', 'Oman', 'Asia/Muscat'], ['KW', 'Kuwait', 'Asia/Kuwait'], ['BH', 'Bahrain', 'Asia/Bahrain'],
  ['EG', 'Egypt', 'Africa/Cairo'], ['MY', 'Malaysia', 'Asia/Kuala_Lumpur'], ['LK', 'Sri Lanka', 'Asia/Colombo'], ['BD', 'Bangladesh', 'Asia/Dhaka'],
  ['IN', 'India', 'Asia/Kolkata'], ['GB', 'United Kingdom', 'Europe/London'], ['NG', 'Nigeria', 'Africa/Lagos'], ['KE', 'Kenya', 'Africa/Nairobi']];
export const suggestCountry = (tz = deviceTimeZone()) => (COUNTRIES.find((c) => c[2] === tz) || [null])[0];
// Same rule as pp_profiles.under16: only Years 12 and 13, with an age range of 16 or over, are 16+ (the stricter wins).
export const isUnder16 = (year, level = null, age = '16_17') => year == null || ![12, 13].includes(year) || level === 'O' || level === 'both' || youngAge(age);

export function Setup({ profile, onDone, saving = false }) {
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
  const [target, setTarget] = useState(null);
  const [school, setSchoolPick] = useState(null);
  const [flag, setFlagChoice] = useState(null); // {country, hidden} once the student touches the row
  const [schoolOpen, setSchoolOpen] = useState(false);
  const prefetch = useRef(null);
  const levels = level === 'both' ? ['O', 'A'] : level ? [level] : [];
  const series = nextSeries();
  useEffect(() => { logEvent('onb_step', String(step + 1)); }, [step]);
  // The first quiz is fetched while screen 3 is open, so its first question shows at once.
  useEffect(() => {
    if (step === 2 && subjects.length && !prefetch.current) prefetch.current = loadFirstQuiz(subjects[0]).catch(() => []);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const minor = isUnder16(year, level, age);
  const flagNow = flag || { country: suggestCountry(), hidden: minor };
  const canNext = [!!level && year !== null && !!age, subjects.length > 0 && (!!exam || examUnsure), unameOk][step];

  async function finish() {
    // The username is required (ledger 63); a name taken at the last second keeps them here with the reason.
    setSaveErr(null);
    try { await setUsername(uname); if (age) await setAgeRange(age); } catch (e) { setSaveErr(e.message || 'That username could not be saved.'); setUnameOk(false); return; }
    const patch = { level, subjects, school_year: year, onboarded_at: new Date().toISOString(),
      exam_series: exam?.series || null, exam_year: exam?.year || null,
      ...(target ? { target_grades: Object.fromEntries(subjects.map((c) => [c, target])) } : {}) };
    const filled = [school, target, flagNow.country && !flagNow.hidden].filter(Boolean).length;
    logEvent('onb_done', 'setup', { fields_filled: filled });
    const questions = prefetch.current ? await prefetch.current : null;
    await onDone(patch, { questions: questions || [], subject: subjects[0] });
    // Flag and school are saved once the profile (with the school year) is saved; a failure here never blocks the quiz.
    saveSetupSocial({ flag: flagNow.country ? flagNow : null, schoolId: school?.id || null }).catch(() => {});
  }

  return (
    <div class="onb">
      <div class="onb-top">
        {step > 0 ? <button class="x" onClick={() => setStep(step - 1)} aria-label="Back">←</button> : <span />}
        <div class="dots" aria-label={`Step ${step + 1} of 3`}>{[0, 1, 2].map((i) => <span class={`dot ${i <= step ? 'on' : ''}`}>{i <= step ? '●' : '○'}</span>)}</div>
      </div>
      {step === 0 && (
        <>
          <Nib size={56} mood="happy" say="Hi, I'm Nib. Three quick screens and we start." />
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
          {(age === 'u13' || age === '13_15') && <p class="notice small">Under 16? Check with a parent before you sign up, and don't share your real name or school.</p>}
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
        </>
      )}
      {step === 2 && (
        <>
          <h2>Almost done</h2>
          <UsernameField value={uname} onChange={(v, ok) => { setUname(v); setUnameOk(ok); }} />
          {saveErr && <p class="small form-err" role="alert">{saveErr}</p>}
          <div class="setup-school">
            <p class="label">Your school (optional)</p>
            {school
              ? <span class="chip on">{school.name}{school.city ? `, ${school.city}` : ''} <button class="link-btn" aria-label="Remove school" onClick={() => setSchoolPick(null)}>×</button></span>
              : <><Btn kind="secondary" onClick={() => setSchoolOpen(true)}>Find your school</Btn><p class="muted small">Or add it later in Me.</p></>}
            <SchoolPicker open={schoolOpen} country={flagNow.country} onClose={() => setSchoolOpen(false)} onPick={(x) => { setSchoolPick(x); setSchoolOpen(false); }} />
          </div>
          <p class="label">Target grade (optional)</p>
          <div class="eng-setup-chips">{TARGETS.map(([v, l]) => <button class={`chip ${target === v ? 'on' : ''}`} onClick={() => setTarget(target === v ? null : v)}>{l}</button>)}</div>
          <FlagRow value={flagNow} minor={minor} onChange={setFlagChoice} />
        </>
      )}
      <div class="footer">
        {step < 2
          ? <Btn class="block" disabled={!canNext} onClick={() => setStep(step + 1)}>Continue</Btn>
          : <Btn class="block" disabled={saving || !unameOk} onClick={finish}>{saving ? 'Starting…' : 'Start my first quiz'}</Btn>}
      </div>
    </div>
  );
}
