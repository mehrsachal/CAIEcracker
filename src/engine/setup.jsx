// First five minutes (spec 08): three setup screens, then the first quiz starts straight away.
// 1 level and school year, 2 subjects and next exam, 3 "Almost done" (school, target grade, flag; all optional).
import { useEffect, useRef, useState } from 'preact/hooks';
import { LEVEL_NAME, SUBJECT_META, deviceTimeZone } from '../api.js';
import { Btn, Nib, Sheet } from '../ui.jsx';
import { loadFirstQuiz, logEvent, nextSeries, schoolAdd, schoolSearch, setFlag, setSchool } from '../api/engine.js';
import './engine.css';

const YEARS = [[9, 'Year 9'], [10, 'Year 10'], [11, 'Year 11'], [12, 'Year 12'], [13, 'Year 13'], [0, 'Other']];
const TARGETS = [['A*', 'A*'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['E', 'Just pass']];
// Main CAIE countries, suggested from the phone's time zone (no location prompt).
export const COUNTRIES = [['PK', 'Pakistan', 'Asia/Karachi'], ['AE', 'United Arab Emirates', 'Asia/Dubai'], ['SA', 'Saudi Arabia', 'Asia/Riyadh'],
  ['QA', 'Qatar', 'Asia/Qatar'], ['OM', 'Oman', 'Asia/Muscat'], ['KW', 'Kuwait', 'Asia/Kuwait'], ['BH', 'Bahrain', 'Asia/Bahrain'],
  ['EG', 'Egypt', 'Africa/Cairo'], ['MY', 'Malaysia', 'Asia/Kuala_Lumpur'], ['LK', 'Sri Lanka', 'Asia/Colombo'], ['BD', 'Bangladesh', 'Asia/Dhaka'],
  ['IN', 'India', 'Asia/Kolkata'], ['GB', 'United Kingdom', 'Europe/London'], ['NG', 'Nigeria', 'Africa/Lagos'], ['KE', 'Kenya', 'Africa/Nairobi']];
export const suggestCountry = (tz = deviceTimeZone()) => (COUNTRIES.find((c) => c[2] === tz) || [null])[0];
export const isUnder16 = (year) => year == null || ![12, 13].includes(year);

export function Setup({ profile, onDone, saving = false }) {
  const [step, setStep] = useState(0);
  const [level, setLevel] = useState(profile?.level || null);
  const [year, setYear] = useState(profile?.school_year ?? null);
  const [subjects, setSubjects] = useState(profile?.subjects || []);
  const [exam, setExam] = useState(profile?.exam_series ? { series: profile.exam_series, year: profile.exam_year } : null);
  const [examUnsure, setExamUnsure] = useState(false);
  const [target, setTarget] = useState(null);
  const [school, setSchoolPick] = useState(null);
  const [country, setCountry] = useState(suggestCountry());
  const [flagHidden, setFlagHidden] = useState(null);
  const prefetch = useRef(null);
  const levels = level === 'both' ? ['O', 'A'] : level ? [level] : [];
  const series = nextSeries();
  useEffect(() => { logEvent('onb_step', String(step + 1)); }, [step]);
  // The first quiz is fetched while screen 3 is open, so its first question shows at once.
  useEffect(() => {
    if (step === 2 && subjects.length && !prefetch.current) prefetch.current = loadFirstQuiz(subjects[0]).catch(() => []);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const hideFlag = flagHidden == null ? isUnder16(year) : flagHidden;
  const canNext = [!!level && year !== null, subjects.length > 0 && (!!exam || examUnsure), true][step];

  async function finish() {
    const patch = { level, subjects, school_year: year, onboarded_at: new Date().toISOString(),
      exam_series: exam?.series || null, exam_year: exam?.year || null,
      ...(target ? { target_grades: Object.fromEntries(subjects.map((c) => [c, target])) } : {}) };
    // Optional extras from the social helper; if those functions are missing nothing breaks.
    if (school?.id) setSchool(school.id);
    if (country) setFlag(country, hideFlag);
    const filled = [school, target, country && !hideFlag].filter(Boolean).length;
    logEvent('onb_done', 'setup', { fields_filled: filled });
    const questions = prefetch.current ? await prefetch.current : null;
    onDone(patch, { questions: questions || [], subject: subjects[0] });
  }

  return (
    <div class="onb">
      <div class="onb-top">
        {step > 0 ? <button class="x" onClick={() => setStep(step - 1)} aria-label="Back">←</button> : <span />}
        <div class="dots" aria-label={`Step ${step + 1} of 3`}>{[0, 1, 2].map((i) => <span class={`dot ${i <= step ? 'on' : ''}`}>{i <= step ? '●' : '○'}</span>)}</div>
      </div>
      {step === 0 && (
        <>
          <Nib size={56} mood="happy" say="Hi, I'm Nib. Three quick taps and we start." />
          <h2>What are you studying?</h2>
          <div class="choice-grid">
            {[['O', 'O Level'], ['A', 'AS & A Level']].map(([id, label]) => (
              <button class={`choice ${level === id ? 'on' : ''}`} onClick={() => { setLevel(id); setSubjects(subjects.filter((c) => SUBJECT_META.find((m) => m.code === c)?.level === id)); }}><b>{label}</b></button>
            ))}
          </div>
          <button class={`link-btn ${level === 'both' ? 'on' : ''}`} onClick={() => setLevel('both')}>{level === 'both' ? 'Both picked' : 'Both'}</button>
          <p class="label">School year</p>
          <div class="eng-setup-chips">{YEARS.map(([v, l]) => <button class={`chip ${year === v ? 'on' : ''}`} onClick={() => setYear(v)}>{l}</button>)}</div>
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
                    <span class="big">{s.emoji}</span><b>{s.name}</b><small class="muted">{s.code}</small>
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
          <SchoolRow school={school} setSchool={setSchoolPick} country={country} />
          <p class="label">Target grade (optional)</p>
          <div class="eng-setup-chips">{TARGETS.map(([v, l]) => <button class={`chip ${target === v ? 'on' : ''}`} onClick={() => setTarget(target === v ? null : v)}>{l}</button>)}</div>
          <FlagRow country={country} setCountry={setCountry} hidden={hideFlag} setHidden={setFlagHidden} />
        </>
      )}
      <div class="footer">
        {step < 2
          ? <Btn class="block" disabled={!canNext} onClick={() => setStep(step + 1)}>Continue</Btn>
          : <Btn class="block" disabled={saving} onClick={finish}>{saving ? 'Starting…' : 'Start my first quiz'}</Btn>}
      </div>
    </div>
  );
}

// Optional school: search (after 2 letters), add a missing one, or leave empty. Hidden if search isn't available.
function SchoolRow({ school, setSchool: pick, country }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [off, setOff] = useState(false);
  const [adding, setAdding] = useState(false);
  const [city, setCity] = useState('');
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return undefined; }
    const t = setTimeout(async () => { const r = await schoolSearch(q.trim(), country); if (r === null) setOff(true); else setRes(r); }, 250);
    return () => clearTimeout(t);
  }, [q, country]);
  if (off) return null;
  if (school) {
    return (<div><p class="label">Your school (optional)</p>
      <span class="chip on">{school.name}{school.city ? `, ${school.city}` : ''} <button class="link-btn" aria-label="Remove school" onClick={() => pick(null)}>×</button></span></div>);
  }
  return (
    <div>
      <label class="label">Your school (optional)
        <input value={q} placeholder="Find your school" onInput={(e) => setQ(e.target.value)} /></label>
      {res.length > 0 && <ul class="eng-list">{res.slice(0, 6).map((s) => <li><button class="eng-row" onClick={() => pick(s)}><span class="eng-row-text"><b>{s.name}</b><small class="muted">{[s.city, s.country].filter(Boolean).join(', ')}</small></span></button></li>)}</ul>}
      {q.trim().length >= 2 && <button class="link-btn" onClick={() => setAdding(true)}>Add “{q.trim()}”</button>}
      {q.trim().length < 2 && <p class="muted small">Add your school later in Me.</p>}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add your school">
        {err && <p class="form-err small">{err}</p>}
        <label>School name<input value={q} onInput={(e) => setQ(e.target.value)} /></label>
        <label>City<input value={city} onInput={(e) => setCity(e.target.value)} /></label>
        <Btn class="block" onClick={async () => {
          setErr(null);
          try { const r = await schoolAdd(q.trim(), city.trim(), country || 'PK'); pick({ id: r.id, name: q.trim(), city: city.trim() }); setAdding(false); } catch (e) { setErr(e.message); }
        }}>Add school</Btn>
      </Sheet>
    </div>
  );
}

function FlagRow({ country, setCountry, hidden, setHidden }) {
  const [open, setOpen] = useState(false);
  const name = (COUNTRIES.find((c) => c[0] === country) || [null, null])[1];
  return (
    <div class="eng-flag">
      <p class="small">Flag: {hidden || !name ? <span class="muted">{name ? `${name} (hidden)` : 'none'}</span> : <b>{name}</b>}
        {' · '}<button class="link-btn" onClick={() => setOpen(!open)}>Change</button>
        {' · '}<button class="link-btn" onClick={() => setHidden(!hidden)}>{hidden ? 'Show' : 'Hide'}</button></p>
      {open && (
        <select value={country || ''} onChange={(e) => { setCountry(e.target.value || null); setOpen(false); }} aria-label="Country">
          <option value="">No flag</option>
          {COUNTRIES.map(([c, n]) => <option value={c}>{n}</option>)}
        </select>
      )}
    </div>
  );
}
