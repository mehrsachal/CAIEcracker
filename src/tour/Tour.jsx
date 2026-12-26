// The first walkthrough (ledger 83 and 84). One stop a screen: a title, one line, one main button, Skip always there.
// Works the same with a thumb, a mouse or a keyboard: A to D or 1 to 4 answer, Enter is the main button.
// Real wins only: the badge, the streak and the credits show when the server says so. Nothing here sells anything.
import { useEffect, useRef, useState } from 'preact/hooks';
import { setTimeSubject } from '../timeLog.js';
import { completeSession } from '../api.js';
import { loadTour, syncTips, tourQuiz } from '../api/tips.js';
import { logEvent } from '../api/engine.js';
import { dayNo } from '../nudges.js';
import { tourStop } from '../tips/engine.js';
import { readTipState, writeTipState } from '../tips/store.js';
import { Btn, Spinner } from '../ui.jsx';
import { readTour, rowsFor, stopsFor, writeTour } from './stops.js';
import { Avatar, Cards, Chest, Classmates, FirstQ, Group, Invite, Round, SetDone } from './parts.jsx';
import './tour.css';

export function Tour({ uid, profile, subject, quiz = null, resume = false, again = false, onClose }) {
  const [cfg, setCfg] = useState(null);       // app_tour's answer
  const [first, setFirst] = useState(null);   // the first questions
  const [id, setId] = useState(null);
  const [set, setSet] = useState(null);       // {res, attempts}
  const [err, setErr] = useState(null);
  const start = useRef(Date.now());
  const top = useRef(null);
  const under16 = profile?.under16 !== false;

  useEffect(() => {
    let on = true;
    const kept = resume || again ? readTour(uid) : null;
    if (kept?.start && !again) start.current = kept.start;
    Promise.all([loadTour(), resume || again ? null : Promise.resolve(quiz).then((q) => q || tourQuiz(profile?.subjects?.length ? profile.subjects : [subject])).catch(() => null)])
      .then(([c, q]) => {
        if (!on) return;
        if (!c?.on) { onClose(); return; }
        const list = stopsFor({ off: c.off, examDays: c.exam_days, soonDays: c.exam_soon_days });
        const noQuiz = !q || q.kind === 'none' || !(q.questions || []).length;
        setFirst(noQuiz ? null : q); setCfg({ ...c, list: noQuiz ? list.filter((s) => s.id !== 'first_q' && s.id !== 'set_done') : list });
        const at = kept?.id && list.some((s) => s.id === kept.id) && !kept.end ? kept.id : null;
        // Half-way through the first questions there is nothing saved to go back to, so carry on after them.
        setId(at && at !== 'first_q' && at !== 'set_done' ? at : noQuiz ? list.find((s) => s.id !== 'first_q' && s.id !== 'set_done').id : 'first_q');
      }).catch((e) => { if (on) setErr(e); });
    return () => { on = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const list = cfg?.list || [];
  const i = list.findIndex((s) => s.id === id);
  const stop = list[i];

  useEffect(() => {
    if (!stop) return;
    writeTour({ uid, id: stop.id, at: Date.now(), start: start.current });
    logEvent('tour_stop', 'tour', { stop: stop.id });
    if (stop.id === 'first_q') setTimeSubject(first?.subject || subject);
    top.current?.focus({ preventScroll: true });
    document.getElementById('cc-tour')?.scrollTo?.(0, 0);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const secs = () => Math.min(1800, Math.round((Date.now() - start.current) / 1000));
  function introduced(s) { writeTipState(uid, tourStop(readTipState(uid), { ...s, tips: s.tips || [], used: s.used || [], rows: s.rows ? rowsFor(s, under16) : undefined }, under16, dayNo())); }
  function finish(how) {
    setTimeSubject(null);
    writeTour({ uid, id: stop?.id || 'end', at: Date.now(), start: start.current, ...(how === 'end' ? { end: true } : { left: true }) });
    syncTips({ state: readTipState(uid), stage: 'day1', tour: { stop: how === 'end' ? 'end' : stop?.id || 'first_q', secs: secs() } }).catch(() => {});
    onClose();
  }
  // seen = the stop did its job, so the tip engine treats its features as introduced
  function next(seen = true) {
    if (seen && stop) introduced(stop);
    if (i + 1 >= list.length) finish('end'); else setId(list[i + 1].id);
  }
  // Android's back button and the browser's Back leave the walkthrough, never the app. Help offers it again.
  const leave = useRef(null);
  leave.current = () => finish('left');
  useEffect(() => {
    try { history.pushState({ ccTour: 1 }, ''); } catch (_) { /* ignore */ }
    const onPop = (e) => { if (e?.ccOwn || document.querySelector('.sheet-backdrop')) return; leave.current(); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Enter presses the main button, unless a field or another button has the focus.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Enter' || document.querySelector('.sheet-backdrop')) return;
      const t = e.target?.tagName;
      if (t === 'BUTTON' || t === 'A' || t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || t === 'SUMMARY') return;
      const b = document.querySelector('#cc-tour .tour-main:not(:disabled)');
      if (b) { e.preventDefault(); b.click(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function saveFirst(attempts, startedAt) {
    logEvent('first_quiz_done', 'tour');
    const res = await completeSession({ mode: 'lesson', subject: first.subject, attempts, startedAt });
    setSet({ res, attempts });
    next();
  }

  const P = { stop, next, cfg, setCfg, uid, profile, under16, subject: first?.subject || profile?.subjects?.[0] || subject };
  return (
    <div class={`tour ${stop?.id === 'first_q' || stop?.id === 'round' ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label="Quick tour">
      <header class="tour-top">
        <div class="tour-dots" role="progressbar" aria-valuemin={1} aria-valuemax={list.length || 1} aria-valuenow={i + 1} aria-label={`Stop ${i + 1} of ${list.length || 1}`}>
          {list.map((s, k) => <i class={k < i ? 'done' : k === i ? 'now' : ''} />)}
        </div>
        <button class="tour-skip" onClick={() => finish('left')}>Skip</button>
      </header>
      <div class="tour-body" key={id}>
        {!stop && !err && <Spinner label="Getting your first question" />}
        {err && <><p>That didn't load. You can take the tour later from Help.</p><Btn class="block tour-main" onClick={() => finish('left')}>Go to Learn</Btn></>}
        {stop && stop.id !== 'first_q' && <h1 ref={top} tabIndex={-1}>{titleFor(stop, set)}</h1>}
        {stop?.id === 'first_q' && <FirstQ {...P} first={first} titleRef={top} onDone={saveFirst} onSaved={(d) => { setSet({ res: d.res, attempts: d.attempts }); logEvent('first_quiz_done', 'tour'); next(); }} onLeave={() => finish('left')} />}
        {stop?.id === 'set_done' && <SetDone {...P} set={set} />}
        {stop?.id === 'classmates' && <Classmates {...P} />}
        {stop?.id === 'invite' && <Invite {...P} />}
        {stop?.id === 'avatar' && <Avatar {...P} />}
        {stop?.id === 'round' && <Round {...P} />}
        {stop?.id === 'chest' && <Chest {...P} />}
        {stop?.id === 'group' && <Group {...P} />}
        {stop?.kind === 'cards' && <Cards {...P} last={i === list.length - 1} rows={rowsFor(stop, under16)} />}
      </div>
    </div>
  );
}

// The badge is named only if it was really earned.
function titleFor(stop, set) {
  if (stop.id !== 'set_done') return stop.title;
  const got = (set?.attempts || []).filter((a) => a.marks_awarded > 0).length;
  if (!got) return 'Three done. Now you know what to practise.';
  return (set?.res?.engine?.badges_earned || []).length ? stop.title : 'First set done';
}
