// Home (screen spec 01): one decision, "Start today's practice". Paints from the boot cache; the
// engine's home payload (HOME_DATA slot) arrives after paint and updates numbers in place.
import { useEffect, useState } from 'preact/hooks';
import { MkHomeCard } from '../marketing/lazy.jsx';
import { SUBJECTS, isDailyLimit, localDate, subjectMeta } from '../api.js';
import { showUpgrade } from '../marketing/pitch.js';
import { Btn, ListRow, Nib, NudgeCard, Ring, Sheet, SubjectTile } from '../kit.jsx';
import { Icon } from '../icons.jsx';
import { track } from '../shell/events.js';
import { NUDGE_EVENT, StudyPlanBody, TODAY_SET } from '../shell/slots.jsx';
import { SubTabs, lastSub } from '../shell/SubTabs.jsx';
import { lazyScreen } from '../shell/lazy.jsx';
import { useLayout } from '../shell/useLayout.js';

// Learn sub-tabs (spec 11 section 11): Today and Quests; the learning path joins them in the next release.
const QuestsPane = lazyScreen(() => import('./Quests.jsx'), 'Quests', 'list');
const TipSlot = lazyScreen(() => import('./Tip.jsx'), 'Tip', 'none');
const loadTips = () => import('./Tip.jsx').then((m) => m.startingTips);
const LEARN_SUBS = ['today', 'quests'];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
const DAY = 86400e3;
const fmtDay = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const listNames = (names) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`);

// Topics where marks are being lost (shell fallback until the engine sends focus_next).
export function weakTopics(stats) {
  return (stats?.by_topic || [])
    .filter((t) => Number(t.max) >= 2 && (Number(t.accuracy) < 70 || Number(t.open_mistakes) > 0))
    .map((t) => ({ ...t, score: (Number(t.marks) + 1) / (Number(t.max) + 2) }))
    .sort((a, b) => a.score - b.score);
}
function normFocus(r) {
  const max = Number(r.max || 0), marks = Number(r.marks || 0);
  return {
    topic_id: r.topic_id ?? r.id ?? null, unit_id: r.unit_id ?? null, subject_code: r.subject_code,
    title: r.title || r.topic_title || 'Topic', open_mistakes: Number(r.open_mistakes || 0),
    marks_left: r.marks_left != null ? Number(r.marks_left) : (max ? Math.max(0, max - marks) : null), freq_label: r.freq_label || null,
    component: r.component ?? null,
  };
}
// Accepts the spec shape {date, subject, paper, days} and the engine's {status, days, date, ...}.
function normCountdown(c) {
  if (!c || c.status && c.status !== 'ok') return null;
  const days = c.days != null ? Number(c.days) : (c.date ? Math.ceil((new Date(c.date) - new Date(localDate())) / DAY) : null);
  if (days == null || Number.isNaN(days) || days < 0) return null;
  const subj = c.subject || (c.subject_code ? subjectMeta(c.subject_code).name : '');
  const what = c.label || [subj, c.paper ? (/^paper/i.test(String(c.paper)) ? c.paper : `Paper ${c.paper}`) : ''].filter(Boolean).join(' ') || 'your exam';
  return { days, what, date: c.date || null };
}
const restKey = 'cc.nudge.rest';
function nudgeResting(kind) {
  try { const r = JSON.parse(localStorage.getItem(restKey) || '{}'); return r[kind] && r[kind] > Date.now(); } catch (_) { return false; }
}
function restNudge(kind) {
  try { const r = JSON.parse(localStorage.getItem(restKey) || '{}'); r[kind] = Date.now() + 7 * DAY; localStorage.setItem(restKey, JSON.stringify(r)); } catch (_) { /* ignore */ }
}

// A 5-week grid of practice minutes (read-only on Home; Me owns the full one). days: [{day, minutes}].
export function ProgressGrid({ days = [], goal = 20 }) {
  const byDay = new Map(days.map((d) => [String(d.day).slice(0, 10), Number(d.minutes || 0)]));
  const today = new Date();
  const start = new Date(today.getTime() - 34 * DAY);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // Monday
  const cells = [];
  ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((l) => cells.push(<i class="wd">{l}</i>));
  for (let i = 0; i < 35; i++) {
    const d = new Date(start.getTime() + i * DAY);
    const key = localDate(d);
    const m = byDay.get(key) || 0;
    const lvl = d > today ? 0 : m <= 0 ? 0 : m < goal * 0.25 ? 1 : m < goal * 0.6 ? 2 : m < goal ? 3 : 4;
    cells.push(<i class={lvl ? `l${lvl}` : ''} title={`${fmtDay(d)} · ${m} min`} />);
  }
  return <div class="pgrid" role="img" aria-label="Practice minutes over the last 5 weeks">{cells}</div>;
}

export function Home({ me, profile, stats, subject, resumable, home, onStart, onResume, go, view: view0 = null, refreshMe }) {
  const [view, setView] = useState(() => (LEARN_SUBS.includes(view0) ? view0 : lastSub('learn', LEARN_SUBS, 'today')));
  const [qn, setQn] = useState(null); // quests done today, for the chest on the Today card
  useEffect(() => { import('./Quests.jsx').then((m) => m.loadQuests()).then((q) => setQn({ done: (q.quests || []).filter((x) => x.done).length, n: (q.quests || []).length, claimed: q.claimed })).catch(() => {}); }, [view]);
  const [planOpen, setPlanOpen] = useState(false);
  const wide = useLayout() === 'laptop';
  const [tips, setTips] = useState(null);
  useEffect(() => { if (home) loadTips().then((f) => setTips(f({ streak: profile?.streak || 0, examSet: !!home.countdown }))).catch(() => {}); }, [!!home]);
  const [setError, setSetError] = useState(null);
  const [nudgeGone, setNudgeGone] = useState(false);
  useEffect(() => { track('home_view'); }, []);

  const name = (profile?.display_name || '').split(' ')[0];
  const goal = Number(home?.goal_minutes ?? profile?.daily_goal_min ?? 20) || 20;
  const todayRow = (stats?.daily || []).find((d) => d.day === localDate());
  const todayMin = Math.max(0, Math.round(Number(home?.today_minutes ?? todayRow?.minutes ?? 0) || 0));
  const lastAt = (stats?.recent || [])[0]?.finished_at;
  const daysAway = lastAt ? Math.floor((Date.now() - new Date(lastAt).getTime()) / DAY) : 0;
  const quizResume = resumable && resumable.cfg?.mode !== 'paper' ? resumable : null;
  const paperResume = resumable && resumable.cfg?.mode === 'paper' ? resumable : null;
  const done = todayMin >= goal;
  const comeback = !done && !quizResume && todayMin === 0 && daysAway >= 3;
  const freshDays = (Date.now() - new Date(profile?.onboarded_at || profile?.created_at || Date.now()).getTime()) / DAY < 3;

  // What today's set is (the engine can describe it in set_preview; otherwise a simple set on the current subject).
  const prev = home?.set_preview || null;
  const subj = subjectMeta(subject || SUBJECTS[0]?.code);
  const setMinutes = prev?.minutes ?? Math.max(5, Math.min(10, goal - todayMin));
  const setSubjects = prev?.subjects?.length ? prev.subjects.map((c) => subjectMeta(c).short || c) : [subj.short || subj.name];
  const setTone = prev?.review_share >= 0.5 ? 'mostly reviews' : 'starts easy';
  const crash = home?.crash_mode ? (home.crash_label || 'Crash mode: timed paper questions') : null;
  const setLine = crash || `${setMinutes} min · ${listNames(setSubjects)} · ${setTone}`;

  async function startSet(kind) {
    track('today_start', { kind });
    setSetError(null);
    const base = { mode: 'lesson', subject: subj.code, dmin: 1, dmax: 3, qmode: 'new', title: "Today's practice", daily: true };
    let cfg = kind === 'short' ? { ...base, limit: 4, dmax: 2 } : kind === 'more' ? { ...base, limit: 4, dmax: 4 } : { ...base, limit: 8 };
    if (TODAY_SET) { try { cfg = (await TODAY_SET(home, { kind, subject: subj.code, profile })) || cfg; } catch (_) { /* fall back */ } }
    const err = await onStart(cfg);
    if (err) setSetError(err);
  }

  let card;
  if (quizResume) {
    const total = quizResume.questions?.length || 0;
    // Count by position, so skipped questions don't read as left (tester P32).
    const done = Math.max(Number(quizResume.i) || 0, Object.keys(quizResume.checked || {}).length, Object.keys(quizResume.answers || {}).length);
    const left = Math.max(1, total - done);
    card = { title: `${left} of ${total} left`, line: quizResume.cfg?.title || 'Your unfinished set', btn: "Continue today's practice", act: () => onResume(quizResume) };
  } else if (done) {
    card = { title: "Today's done", line: `${todayMin} min today`, btn: 'Do 5 more', kind: 'secondary', act: () => startSet('more'), nib: 'celebrate' };
  } else if (comeback) {
    card = { title: 'Welcome back', line: 'A short 5 minute set to warm up', btn: 'Start 5 min', act: () => startSet('short'), nib: 'sleepy' };
  } else {
    card = { title: "Today's practice", line: setLine, btn: "Start today's practice", act: () => startSet('today'), nib: freshDays ? 'happy' : null };
  }

  const answered = Number(home?.answers_total ?? (stats?.by_topic || []).reduce((a, t) => a + Number(t.attempts || 0), 0));
  const focus = (home?.focus_next?.length ? home.focus_next : weakTopics(stats)).slice(0, 3).map(normFocus);
  const showFocus = answered >= 20 && focus.length > 0;
  const cd = normCountdown(home?.countdown);
  const badge = home?.next_badge || null;
  const nudge = !nudgeGone && home?.nudge && !nudgeResting(home.nudge.kind) ? home.nudge : null;
  useEffect(() => { if (nudge) track('nudge_shown', { id: nudge.id, kind: nudge.kind }); }, [nudge?.id]);

  const countdownTile = (
    <button type="button" class="half-tile countdown" onClick={() => { track('countdown_tap'); if (cd) setPlanOpen(true); else go('me'); }}>
      {cd ? (
        cd.days === 0 ? <><Icon name="calendar" /><span class="cap">Today: {cd.what}. Good luck.</span></>
          : cd.days === 1 ? <><Icon name="calendar" /><span class="cap">Tomorrow: {cd.what}</span></>
            : <><span class="count-big num">{cd.days}</span><span class="cap">days to {cd.what}{cd.date ? ` · ${fmtDay(cd.date)}` : ''}</span></>
      ) : <><Icon name="calendar" /><b>Set your exam date</b><span class="cap">For a countdown and a study plan</span></>}
    </button>
  );
  const badgeTile = (
    <button type="button" class="half-tile badge-tile" onClick={() => { track('badge_tap', badge ? { id: badge.id } : null); go(badge ? `me/badges/${badge.id}` : 'me'); }}>
      <Ring value={badge ? Number(badge.progress) / Math.max(1, Number(badge.target)) : 0} size={64} color="var(--pencil)" class="r64"
        label={badge ? `${badge.progress} of ${badge.target}${badge.unit ? ` ${badge.unit}` : ''}` : 'No badge in progress'}>
        <Icon name="badge" />
      </Ring>
      <span class="cap">{badge ? `${badge.name} · ${badge.progress} of ${badge.target}${badge.unit ? ` ${badge.unit}` : ''}` : 'Badges · see what you can earn'}</span>
    </button>
  );

  const tabs = (
    <SubTabs tab="learn" label="Learn" value={view} onChange={setView} items={[
      { id: 'today', label: 'Today', icon: 'home' },
      { id: 'quests', label: 'Quests', icon: 'badge', count: qn && !qn.claimed && qn.done === qn.n && qn.n > 0 ? '!' : 0 },
    ]} />
  );
  if (view === 'quests' && !wide) return <div class="screen home-quests">{tabs}<QuestsPane refreshMe={refreshMe} /></div>;
  return (
    <div class={`screen home ${wide ? 'learn-wide' : ''}`}>
      {!wide && tabs}
      <div class="home-main">
        <p class="greet">{greeting()}{name ? `, ${name}` : ''}</p>
        {/* A tip or the day's nudge, never both. */}
        {tips && !home?.nudge && <TipSlot tips={tips} seen={profile?.tips_seen || []} onAct={(t) => (t.route === 'start' ? startSet('short') : go(t.route))} />}
        <section class="card today-card">
          <div class="today-top">
            <Ring value={todayMin / goal} size={120} stroke={10}
              num={todayMin > 0 ? todayMin : `${goal} min`} label={todayMin > 0 ? `of ${goal} min today` : "today's goal"} />
            <div class="today-text">
              <h2>{card.title}</h2>
              <p>{card.line}</p>
            </div>
            {card.nib && <Nib size={56} mood={card.nib} />}
          </div>
          <div class="start-row">
            <Btn kind={card.kind || 'primary'} class="grow" data-feature="learn.today" onClick={card.act}>{card.btn}</Btn>
            <Btn kind="secondary" class="icon-btn" aria-label="Focus timer" data-feature="learn.focus" onClick={() => go('focus')}><Icon name="clock" /></Btn>
          </div>
          {qn && qn.n > 0 && (
            <button type="button" class="chest-chip" data-feature="learn.quests" onClick={() => setView('quests')}>
              <Icon name="badge" size={18} /> Quests {qn.done}/{qn.n}{qn.claimed ? ' · chest opened' : ' · 2 credits for all three'}
            </button>
          )}
          <Btn kind="quiet" class="block" onClick={() => go('practice')}>Choose something else</Btn>
        </section>

        {paperResume && (
          <section class="card list-card list-rows paper-resume">
            <ListRow lead={<Icon name="clock" />} title={`Resume ${paperResume.cfg.title || 'your paper'}`}
              sub={`${Object.keys(paperResume.answers || {}).length} of ${paperResume.questions?.length || 0} answered`}
              trail={<span class="go-text">Resume</span>} onClick={() => onResume(paperResume)} />
          </section>
        )}

        {showFocus && (
          <div class="focus-block">
            <h2 class="sec-title">Focus next</h2>
            <section class="card list-card list-rows">
              {focus.map((t) => (
                <ListRow lead={<SubjectTile subject={subjectMeta(t.subject_code)} />} title={t.title}
                  sub={[t.marks_left != null ? `${t.marks_left} marks on the table` : null, t.open_mistakes ? `${t.open_mistakes} to fix` : null, t.freq_label].filter(Boolean).join(' · ')}
                  onClick={() => { track('focus_tap', { topic: t.topic_id }); onStart({ mode: 'weak', subject: t.subject_code, topicId: t.topic_id, unitId: t.unit_id, components: t.component != null ? [t.component] : null, dmin: 1, dmax: 5, limit: 5, title: t.title, qmode: t.open_mistakes ? 'mistakes' : 'new' }); }} />
              ))}
            </section>
          </div>
        )}
      </div>

      {wide && <div class="home-quests-col"><QuestsPane refreshMe={refreshMe} /></div>}
      <div class="home-side">
        {nudge && (
          <NudgeCard text={nudge.text} action={nudge.action} tone={nudge.tone || 'brand'}
            onAction={() => { track('nudge_tap', { id: nudge.id, kind: nudge.kind }); NUDGE_EVENT?.('tap', nudge); setNudgeGone(true); if (nudge.route === 'start') startSet('short'); else if (nudge.cfg) onStart(nudge.cfg); else if (nudge.route) go(nudge.route); }}
            onDismiss={() => { track('nudge_dismiss', { id: nudge.id, kind: nudge.kind }); NUDGE_EVENT?.('dismiss', nudge); restNudge(nudge.kind); setNudgeGone(true); }} />
        )}
        {/* The nudge or a marketing card on a given day, never both (UX review batch 3). */}
        <MkHomeCard page="home" blocked={!home || !!home.nudge} />
        <div class="half-tiles">{countdownTile}{badgeTile}</div>
        {home?.radar && <p class="muted small radar">{home.radar}</p>}
        {home?.progress_days && (
          <section class="card desk-only">
            <h2>Last 5 weeks</h2>
            <ProgressGrid days={home.progress_days} goal={goal} />
          </section>
        )}
      </div>

      <Sheet open={planOpen} onClose={() => setPlanOpen(false)} title="Your study plan">
        {planOpen && <StudyPlanBody home={home} go={go} onStart={onStart} onClose={() => setPlanOpen(false)} skeleton="list" />}
      </Sheet>
      {/* At the daily limit Practice is closed too, so say so and when it opens again (tester N2). */}
      <Sheet open={!!setError && isDailyLimit(setError)} onClose={() => setSetError(null)} title="You've reached today's questions">
        <p>{setError?.message}</p>
        <p class="muted">Your progress, past results and friends are still open.</p>
        <div class="sheet-actions">
          {!profile?.under16 && <Btn class="block" onClick={() => { setSetError(null); showUpgrade('daily_limit', { page: 'home' }); }}>See plans</Btn>}
          <Btn kind="secondary" class="block" onClick={() => setSetError(null)}>OK</Btn>
        </div>
      </Sheet>
      <Sheet open={!!setError && !isDailyLimit(setError)} onClose={() => setSetError(null)} title="Couldn't build today's set">
        <p class="muted">Try a topic from Practice instead.</p>
        <div class="sheet-actions">
          <Btn class="block" onClick={() => { setSetError(null); go('practice'); }}>Open Practice</Btn>
          <Btn kind="secondary" class="block" onClick={() => { setSetError(null); startSet('today'); }}>Try again</Btn>
        </div>
      </Sheet>
    </div>
  );
}
