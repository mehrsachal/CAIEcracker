// Me sections from the engine (spec 05): this week, predicted grades, 5-week grid, subject grids, badges,
// parent report and study settings. Lazy-loaded with the Me tab; paints from the cached me_v1 payload first.
import { TipSettings } from '../tips/TipSettings.jsx';
import { featureUsed } from '../nudges.js';
import { useEffect, useState } from 'preact/hooks';
import { SUBJECTS, saveProfile, subjectMeta } from '../api.js';
import { Btn, ErrorBox, Ring, Sheet, SubjectTile, Toggle } from '../ui.jsx';
import { BadgeIcon } from '../icons-more.jsx';
import { createParentLink, fmtDate, loadMeEngine, loadProgressGrid, loadStudyPlan, logEvent, nextSeries, parentLink,
  previewParentReport, readCache, revokeParentLink, seriesLabel } from '../api/engine.js';
import { badgeCaption, countdownCaption } from './home.jsx';
import './engine.css';

const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

export function WeekStats({ week }) {
  if (!week) return null;
  return (
    <div class="stat-row">
      <div class="stat-tile"><b>{fmtMin(week.minutes || 0)}</b><small>studied this week</small></div>
      <div class="stat-tile"><b>{week.streak || 0}</b><small>day streak</small></div>
      <div class="stat-tile"><b>{Number(week.marks || 0)}</b><small>marks earned</small></div>
    </div>
  );
}

export function PredictedGrades({ rows, onPaper }) {
  const list = rows || [];
  const any = list.some((r) => r.status === 'ok');
  useEffect(() => { if (any) featureUsed('done.grade'); }, [any]);
  return (
    <section class="card">
      <h3>Predicted grades</h3>
      {!any && (
        <>
          <p class="muted small">{list.some((r) => r.status === 'no_thresholds')
            ? 'Not enough data yet. Your grade shows once grade boundaries for your papers are added.'
            : 'Your predicted grade appears after your first timed paper.'}</p>
          {onPaper && <Btn kind="secondary" onClick={onPaper}>Try a paper</Btn>}
        </>
      )}
      {any && (
        <ul class="eng-list">
          {list.map((r) => {
            const m = subjectMeta(r.subject);
            const cur = r.current?.grade; const prev = r.previous?.grade;
            const order = ['U', 'G', 'F', 'E', 'D', 'C', 'B', 'A', 'A*'];
            const trend = cur && prev ? Math.sign(order.indexOf(cur) - order.indexOf(prev)) : 0;
            return (
              <li class="eng-row">
                <SubjectTile subject={m} size={36} />
                <span class="eng-row-text"><b>{m.name}</b>
                  <small class="muted">{r.status === 'ok' ? `from ${r.current.papers} paper${r.current.papers === 1 ? '' : 's'}${r.target ? ` · aiming for ${r.target}` : ''}`
                    : r.status === 'no_thresholds' ? 'not enough data yet' : 'no timed paper yet'}</small></span>
                <span class="eng-pill" aria-label={cur ? `Predicted ${cur}` : 'No grade yet'}>{cur || '–'}{trend > 0 ? ' ↑' : trend < 0 ? ' ↓' : ''}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// Last 5 weeks of study minutes, coloured against the daily goal.
export function ProgressGridCard({ grid: g0 }) {
  const [grid, setGrid] = useState(g0 || null);
  const [tip, setTip] = useState(null);
  useEffect(() => { if (g0) setGrid(g0); else loadProgressGrid(35).then(setGrid).catch(() => {}); }, [g0]);
  const days = grid?.days || [];
  const empty = !days.some((d) => d.minutes > 0 || d.parts > 0);
  return (
    <section class="card">
      <h3>Last 5 weeks</h3>
      <div class="eng-grid" role="img" aria-label="Study minutes for each of the last 35 days">
        {days.map((d) => <button class={`eng-cell l${d.level}`} title={`${fmtDate(d.day, { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.minutes} min`}
          onClick={() => setTip(d)} aria-label={`${fmtDate(d.day)}: ${d.minutes} minutes`} />)}
      </div>
      <p class="muted small">{tip ? `${fmtDate(tip.day, { weekday: 'short', day: 'numeric', month: 'short' })} · ${tip.minutes} min · ${tip.parts} parts`
        : empty ? 'Your grid fills in as you practise.' : `Goal: ${grid?.goal_min || 15} min a day`}</p>
    </section>
  );
}

export function SubjectGrids({ rows, onOpen }) {
  if (!rows?.length) return null;
  return (
    <section class="card">
      <h3>Subject grids</h3>
      <ul class="eng-list">
        {rows.map((r) => {
          const m = subjectMeta(r.subject);
          return (
            <li><button class="eng-row" onClick={() => onOpen?.(r.subject)}>
              <span class="eng-row-text"><b>{m.name}</b>
                <span class="eng-mini" aria-hidden="true">{(r.cells || []).map((c) => <i class={c} />)}</span>
                <small class="muted">{r.total ? `${r.green} of ${r.total} green` : 'Topics not tagged yet'}</small></span>
              <span class="go">›</span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
}

export function BadgesSection({ badges, earned, focusId = null }) {
  const [open, setOpen] = useState(null);
  const [all, setAll] = useState(false);
  const list = badges || [];
  useEffect(() => { if (focusId) setOpen(list.find((b) => b.id === focusId) || null); }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = all ? list : list.slice(0, 9);
  return (
    <section class="eng-badges-wrap">
      <h3 class="section-title">Badges · {earned || 0} earned</h3>
      <div class="eng-badges">
        {shown.map((b) => (
          <button class={`eng-badge ${b.state}`} onClick={() => { logEvent('badge_open', 'me', { id: b.id }); setOpen(b); }}>
            {b.state === 'progress'
              ? <Ring value={b.progress} size={48} stroke={5} color="var(--pencil, var(--orange))"><span aria-hidden="true"><BadgeIcon badge={b} size={22} /></span></Ring>
              : <span class="eng-badge-icon" aria-hidden="true"><BadgeIcon badge={b} size={26} /></span>}
            <small>{b.name}</small>
          </button>
        ))}
      </div>
      {list.length > 9 && <button class="link-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'See all'}</button>}
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open?.name}>
        {open && (
          <div class="center">
            <p class="eng-badge-icon" aria-hidden="true"><BadgeIcon badge={open} size={48} /></p>
            <p>{open.description}</p>
            <p class="muted small">{open.state === 'earned' ? `Earned ${fmtDate(open.earned_at, { day: 'numeric', month: 'long', year: 'numeric' })}` : badgeCaption(open)}</p>
            <Btn kind="secondary" onClick={() => setOpen(null)}>Close</Btn>
          </div>
        )}
      </Sheet>
    </section>
  );
}

export function ParentReportRow({ links, onChange }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [made, setMade] = useState(null);
  const [err, setErr] = useState(null);
  const show = async () => { setOpen(true); setErr(null); try { setPreview(await previewParentReport()); } catch (e) { setErr(e); } };
  const make = async () => {
    setErr(null);
    try { const r = await createParentLink(); setMade(parentLink(r.token)); logEvent('parent_report_create', 'me'); onChange?.(); } catch (e) { setErr(e); }
  };
  return (
    <section class="card menu">
      <button class="menu-row" onClick={show}><span>Share a weekly report with a parent</span><b>›</b></button>
      <Sheet open={open} onClose={() => { setOpen(false); setMade(null); }} title="Weekly report">
        <ErrorBox error={err} />
        <p class="muted small">This makes a read-only link you can send to a parent. It shows the last 7 days: study time, parts answered, what got better, new badges and predicted grades. It never shows your email, school, location or friends. You can turn a link off at any time.</p>
        {preview && <p class="small">This week: {preview.minutes} min studied, {preview.parts} parts, {preview.improved?.length || 0} topics better.</p>}
        {made ? (
          <div>
            <p class="small"><b>Your link</b> (copy it now, it is shown once):</p>
            <input readOnly value={made} onFocus={(e) => e.target.select()} />
            <Btn kind="secondary" onClick={() => navigator.clipboard?.writeText(made).catch(() => {})}>Copy link</Btn>
          </div>
        ) : <Btn class="block" onClick={make}>Make a link</Btn>}
        {(links || []).length > 0 && (
          <ul class="eng-list">
            {links.map((l) => (
              <li class="eng-row"><span class="eng-row-text"><b>Link made {fmtDate(l.created_at)}</b>
                <small class="muted">Opened {l.views} time{l.views === 1 ? '' : 's'} · works until {fmtDate(l.expires_at)}</small></span>
                <button class="link-btn" onClick={async () => { await revokeParentLink(l.id).catch(() => {}); onChange?.(); }}>Turn off</button></li>
            ))}
          </ul>
        )}
      </Sheet>
    </section>
  );
}

const GOALS = [10, 15, 20, 30, 45];
const YEARS = [[9, 'Year 9'], [10, 'Year 10'], [11, 'Year 11'], [12, 'Year 12'], [13, 'Year 13'], [0, 'Other']];
const TARGETS = [['A*', 'A*'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['E', 'Just pass']];

export function StudySettings({ user, settings, onSaved }) {
  const [s, setS] = useState(settings || {});
  const [msg, setMsg] = useState(null);
  useEffect(() => setS(settings || {}), [settings]);
  const series = nextSeries();
  const save = async (patch) => {
    const next = { ...s, ...patch }; setS(next); setMsg(null);
    try {
      await saveProfile(user, patch);
      logEvent('setting_change', 'me', { key: Object.keys(patch)[0] });
      setMsg('Saved'); onSaved?.();
    } catch (e) { setMsg(e.message); }
  };
  const target = Object.values(s.target_grades || {})[0] || null;
  return (
    <section class="card">
      <h3>Study</h3>
      <p class="label">Daily goal</p>
      <div class="eng-setup-chips">{GOALS.map((g) => <button class={`chip ${s.daily_goal_min === g ? 'on' : ''}`} onClick={() => { save({ daily_goal_min: g }); featureUsed('done.goal'); }}>{g} min</button>)}</div>
      <p class="label">Next exam</p>
      <div class="eng-setup-chips">
        {series.map((x) => <button class={`chip ${s.exam_series === x.series && s.exam_year === x.year ? 'on' : ''}`} onClick={() => save({ exam_series: x.series, exam_year: x.year })}>{x.label}</button>)}
        {s.exam_series && !series.some((x) => x.series === s.exam_series && x.year === s.exam_year) && <button class="chip on">{seriesLabel(s.exam_series)} {s.exam_year}</button>}
        <button class={`chip ${!s.exam_series ? 'on' : ''}`} onClick={() => save({ exam_series: null, exam_year: null })}>Not sure yet</button>
      </div>
      <p class="label">School year</p>
      <div class="eng-setup-chips">{YEARS.map(([v, l]) => <button class={`chip ${s.school_year === v ? 'on' : ''}`} onClick={() => save({ school_year: v })}>{l}</button>)}</div>
      <p class="label">Target grade</p>
      <div class="eng-setup-chips">{TARGETS.map(([v, l]) => <button class={`chip ${target === v ? 'on' : ''}`}
        onClick={() => save({ target_grades: Object.fromEntries(SUBJECTS.map((x) => [x.code, v])) })}>{l}</button>)}</div>
      <TipSettings uid={user?.id} off={!!s.nudges_off} onToggle={(v) => save({ nudges_off: v })} />
      {msg && <p class="form-ok small">{msg}</p>}
    </section>
  );
}

// Countdown plus the auto study plan (C7), opened from Home's countdown tile. The shell's sheet holds
// StudyPlanBody; StudyPlanSheet wraps it in its own sheet for screens outside the shell.
export function StudyPlanBody({ onClose }) {
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { loadStudyPlan().then(setPlan).catch(setErr); }, []);
  const cd = plan?.countdown;
  return (
    <div class="eng-plan">
      <ErrorBox error={err} />
      {!plan && !err && <div class="eng-placeholder" style={{ minHeight: '160px' }} aria-busy="true" />}
      {cd && cd.status !== 'ok' && <p class="muted">Set your next exam in Me to get a plan.</p>}
      {cd?.status === 'ok' && (
        <>
          <p><b>{cd.days}</b> {countdownCaption(cd)}</p>
          <p class="muted small">{plan.topics_to_cover} topics to work on over {plan.weeks_left} week{plan.weeks_left === 1 ? '' : 's'}, about {plan.daily_goal_min} min a day.</p>
          <ol class="eng-list">
            {(plan.weeks || []).map((w) => (
              <li class="eng-row"><span class="eng-row-text"><b>Week {w.week} · from {fmtDate(w.starts)}</b>
                <small class="muted">{w.crash ? 'Timed papers and fixing mistakes' : (w.focus || []).map((f) => f.title).join(', ') || 'Mixed practice'}</small></span></li>
            ))}
          </ol>
        </>
      )}
      {onClose && <Btn kind="secondary" class="block" onClick={onClose}>Close</Btn>}
    </div>
  );
}

export function StudyPlanSheet({ open, onClose }) {
  return (
    <Sheet open={open} onClose={onClose} title="Your study plan">
      {open && <StudyPlanBody onClose={onClose} />}
    </Sheet>
  );
}

// part (Me sub-tabs, spec 11 section 11): 'stats', 'badges' or 'study'; null shows every card.
export function MeEngine({ uid, user, go, onPaper, focusBadge = null, part = null }) {
  const [me, setMe] = useState(() => readCache('me_v1', uid));
  const [err, setErr] = useState(null);
  const refresh = () => loadMeEngine(uid).then((d) => { setMe(d); setErr(null); }).catch(setErr);
  useEffect(() => { logEvent('me_view', 'me'); refresh(); }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me) return err ? <ErrorBox error={err} onRetry={refresh} /> : <div class="eng-placeholder" style={{ minHeight: '400px' }} aria-busy="true" />;
  return (
    <div class="eng-me">
      {(!part || part === 'stats') && <>
        <div class="eng-left">
        <WeekStats week={me.week} />
        <PredictedGrades rows={me.predicted} onPaper={onPaper || (go ? () => go('papers') : null)} />
        </div>
        <div class="eng-right">
        <ProgressGridCard grid={me.grid} />
        <SubjectGrids rows={me.subject_grids} onOpen={(c) => { try { localStorage.setItem('cc.subject', c); } catch (_) { /* ignore */ } go?.('learn'); }} />
        </div>
      </>}
      {(!part || part === 'badges') && <BadgesSection badges={me.badges} earned={me.badges_earned} focusId={focusBadge} />}
      {(!part || part === 'study') && <>
        <StudySettings user={user} settings={me.settings} onSaved={refresh} />
        <ParentReportRow links={me.parent_links} onChange={refresh} />
      </>}
    </div>
  );
}
