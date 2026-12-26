// Home pieces from the engine (spec 01). Small on purpose: no charts, no KaTeX, no images. The shell places
// them; each paints from the cached home_v1 payload first and updates in place when the fresh one lands.
import { useEffect, useState } from 'preact/hooks';
import { examTimerOn } from '../marketing/lazy.jsx';
import { subjectMeta } from '../api.js';
import { Btn, Nib, Ring, SubjectTile } from '../ui.jsx';
import { BadgeIcon } from '../icons-more.jsx';
import { fmtDate, loadHome, logEvent, nudgeAction, onHome, readCache, seriesLabel, setHome, wireEventFlush } from '../api/engine.js';
import './engine.css';

// Reads the cached Home payload at once, then refreshes after the first paint (never blocks Home).
export function useHomeEngine(uid) {
  const [home, setH] = useState(() => readCache('home_v1', uid));
  useEffect(() => {
    if (!uid) return undefined;
    wireEventFlush();
    setH(readCache('home_v1', uid));
    const off = onHome(setH);
    const run = () => loadHome(uid).catch(() => {});
    const idle = typeof window !== 'undefined' && window.requestIdleCallback;
    const h = idle ? idle(run, { timeout: 1500 }) : setTimeout(run, 50);
    return () => { off(); if (idle && window.cancelIdleCallback) window.cancelIdleCallback(h); else clearTimeout(h); };
  }, [uid]);
  return home;
}

export function examName(cd) {
  if (!cd || cd.status !== 'ok') return '';
  if (!cd.subject) return `your ${cd.series_label} ${cd.year} exams`;
  const m = subjectMeta(cd.subject);
  return `${m.name}${cd.component ? ` Paper ${cd.component}` : ''}`;
}

// The one ring on Home: minutes practised today against the daily goal, always labelled in words.
export function TodayRing({ home, size = 120 }) {
  const goal = home?.goal_minutes || 15;
  const mins = home?.today_minutes || 0;
  const empty = !home || mins === 0;
  return (
    <div class="eng-ring" role="img" aria-label={`${mins} of ${goal} minutes practised today`}>
      <Ring value={mins / goal} size={size} stroke={Math.max(6, Math.round(size / 12))} color="var(--brand, var(--green))">
        <span class="eng-ring-num">{empty ? `${goal} min` : mins}</span>
      </Ring>
      <small class="eng-ring-label">{empty ? "today's goal" : `of ${goal} min today`}</small>
    </div>
  );
}

function setLine(home) {
  const p = home?.set_preview || {};
  if (p.crash) {
    const name = p.crash_subject ? subjectMeta(p.crash_subject).short : '';
    return `Crash mode: ${name ? `${name} ` : ''}${p.crash_component ? `Paper ${p.crash_component} ` : ''}questions, timed`;
  }
  const subs = (p.subjects || []).map((c) => subjectMeta(c).short);
  const list = subs.length > 2 ? `${subs.slice(0, 2).join(' and ')} +${subs.length - 2}` : subs.join(' and ');
  return `${p.minutes || home?.goal_minutes || 15} min${list ? ` · ${list}` : ''} · starts easy`;
}

// Home's top card. Exactly one primary button in every state.
export function TodayCard({ home, onToday, onMore, onSetup, onChoose, busy = false }) {
  const state = home?.state || 'today';
  const done = state === 'done';
  const title = state === 'setup' ? 'Finish setting up' : done ? "Today's done" : state === 'comeback' ? 'Welcome back' : "Today's practice";
  const line = state === 'setup' ? '2 taps left: your subjects and exam date'
    : done ? `${home.today_minutes} min today. Nice work.`
    : state === 'comeback' ? 'A short 5 minute set to warm up' : setLine(home);
  const nib = home?.nib;
  return (
    <section class="card eng-today">
      <TodayRing home={home} />
      <div class="eng-today-body">
        <h2 class="eng-today-title">{title}</h2>
        <p class="muted small">{line}</p>
        {home?.first_paper_offer && state === 'today' && <p class="small eng-offer">Ready for your first timed paper? Answers come at the end.</p>}
        {state === 'setup' && <Btn class="block" onClick={onSetup}>Continue setup</Btn>}
        {state !== 'setup' && !done && (
          <Btn class="block" disabled={busy} onClick={() => { logEvent('today_start', 'home'); onToday?.(state === 'comeback' ? 5 : null); }}>
            {busy ? 'Getting your questions…' : state === 'comeback' ? 'Start 5 min' : "Start today's practice"}
          </Btn>
        )}
        {done && <Btn kind="secondary" class="block" disabled={busy} onClick={() => onMore?.()}>Do 5 more</Btn>}
        {onChoose && <button class="link-btn" onClick={onChoose}>Choose something else</button>}
      </div>
      {nib && (done || state === 'comeback' || nib.mood === 'happy') && <Nib size={56} mood={nib.mood} class="eng-today-nib" />}
    </section>
  );
}

// 0 or 1 tip a day, dismissible; a dismissed kind rests 7 days (server side).
export function NudgeCard({ home, uid, onAction }) {
  const [gone, setGone] = useState(false);
  const n = home?.nudge;
  useEffect(() => { if (n?.id) logEvent('nudge_shown', 'home', { id: n.id }); }, [n?.id]);
  if (!n || gone) return null;
  const hide = () => { setGone(true); if (uid && home) setHome(uid, { ...home, nudge: null }); };
  return (
    <section class="card eng-nudge" role="status">
      <p>{n.text}</p>
      <div class="row-btns">
        <Btn kind="soft" onClick={() => { logEvent('nudge_tap', 'home', { id: n.id }); nudgeAction('tap').catch(() => {}); hide(); onAction?.(n); }}>{n.action_label}</Btn>
        <button class="link-btn" aria-label="Dismiss tip" onClick={() => { logEvent('nudge_dismiss', 'home', { id: n.id }); nudgeAction('dismiss').catch(() => {}); hide(); }}>Not now</button>
      </div>
    </section>
  );
}

// Up to 3 rows ranked by marks left on the table; one tap starts a 5-part set. Hidden until 20 answers.
export function FocusNext({ home, onPick }) {
  const rows = home?.focus_next || [];
  if (!rows.length) return null;
  return (
    <section class="eng-focus">
      <h3 class="section-title">Focus next</h3>
      <ul class="eng-list">
        {rows.map((r) => {
          const m = subjectMeta(r.subject_code);
          return (
            <li>
              <button class="eng-row" onClick={() => { logEvent('focus_tap', 'home', { seg: r.seg }); onPick?.(r); }}>
                <SubjectTile subject={m} size={36} />
                <span class="eng-row-text"><b>{r.title}</b>
                  <small class="muted">{r.marks_left} mark{r.marks_left === 1 ? '' : 's'} on the table{r.freq_label ? ` · ${r.freq_label}` : ''}</small></span>
                <span class="go">›</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// The cfg a Focus next row starts (no builder sheet).
export function focusCfg(r) {
  return { mode: 'weak', subject: r.subject_code, topicId: r.topic_id ?? null, unitId: r.unit_id ?? null,
    components: r.component != null ? [r.component] : null, dmin: 1, dmax: 5, limit: 5, title: r.title,
    qmode: Number(r.open_mistakes) ? 'mistakes' : 'new' };
}

export function countdownCaption(cd) {
  if (!cd || cd.status === 'unset') return null;
  if (cd.status === 'done') return `${cd.series_label} ${cd.year} exams are over. Set your next series in Me.`;
  const name = examName(cd);
  if (cd.days === 0) return `Today: ${name}. Good luck.`;
  if (cd.days === 1) return `Tomorrow: ${name}`;
  return `days to ${name}${cd.approx ? ` · about ${fmtDate(cd.date)}` : ` · ${fmtDate(cd.date)}`}`;
}

export function CountdownTile({ home, onTap }) {
  const cd = home?.countdown;
  if (!examTimerOn()) return null;
  const unset = !cd || cd.status === 'unset';
  const big = cd?.status === 'ok' && cd.days > 1;
  return (
    <button class="card eng-tile" onClick={() => { logEvent('countdown_tap', 'home'); onTap?.(cd); }}>
      {unset ? <><span class="eng-tile-icon" aria-hidden="true">📅</span><small>Set your exam date</small></>
        : <>{big && <b class="eng-tile-num">{cd.days}</b>}<small>{countdownCaption(cd)}</small></>}
    </button>
  );
}

export function badgeCaption(b) {
  if (!b) return '';
  return `${b.name} · ${Number(b.value)} of ${Number(b.target)} ${b.unit}`;
}

export function NextBadgeTile({ home, onTap }) {
  const b = home?.next_badge;
  if (!b) return null;
  return (
    <button class="card eng-tile" onClick={() => { logEvent('badge_tap', 'home', { id: b.id }); onTap?.(b); }} aria-label={`Next badge: ${badgeCaption(b)}`}>
      <Ring value={b.progress} size={64} stroke={6} color="var(--pencil, var(--orange))"><span class="eng-badge-icon" aria-hidden="true"><BadgeIcon badge={b} size={28} /></span></Ring>
      <small>{badgeCaption(b)}</small>
    </button>
  );
}

// The cfg for the engine's next step ("Next: Moments · 5 questions" or "Do 5 more").
export function nextActionCfg(engine, fallbackSubject) {
  const a = engine?.next_action;
  if (!a) return null;
  if (a.kind === 'focus') {
    return { label: `Next: ${a.title} · 5 questions`, cfg: { mode: 'weak', subject: a.subject_code, topicId: a.topic_id ?? null, unitId: a.unit_id ?? null,
      components: a.component != null ? [a.component] : null, dmin: 1, dmax: 5, limit: 5, title: a.title } };
  }
  return { label: 'Do 5 more', cfg: { mode: 'lesson', subject: a.subject_code || fallbackSubject, dmin: 1, dmax: 5, limit: 5 } };
}

// Nib's line for the Home card (fixed templates from the server), or nothing.
export function homeNib(home) { return home?.nib || null; }
export { seriesLabel };
