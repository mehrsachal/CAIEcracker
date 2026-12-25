import { useState } from 'preact/hooks';
import { SUBJECTS, subjectMeta } from '../api.js';
import { Bar, Btn } from '../ui.jsx';
import { CountdownTile, FocusNext, NextBadgeTile, NudgeCard, TodayCard, focusCfg, useHomeEngine } from '../engine/home.jsx';
import { StudyPlanSheet } from '../engine/lazy.jsx';
import { QuizSheet, countReady } from './Learn.jsx';
import { weakSpots } from './Progress.jsx';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

// Engine handlers (all optional): onToday(minutes) starts Today's practice, onSetup reopens setup,
// go(route) for nudge, badge and countdown taps.
export function Dashboard({ me, profile, stats, ready, topics, onStart, openSubject, setSubject, uid = null, onToday = null, onSetup = null, go = null, busy = false }) {
  const [quizFor, setQuizFor] = useState(null);
  const [allSubjects, setAllSubjects] = useState(false);
  const [plan, setPlan] = useState(false);
  const home = useHomeEngine(uid || profile?.user_id);
  const nudgeGo = (n) => {
    if (n.action === 'today') onToday?.(5);
    else if (n.action === 'focus' && n.props?.topic_id) onStart({ mode: 'weak', subject: n.props.subject_code, topicId: n.props.topic_id, unitId: n.props.unit_id ?? null, dmin: 1, dmax: 5, limit: 5, title: n.props.topic });
    else if (n.action === 'plan') setPlan(true);
    else if (n.action === 'badges') go?.('profile');
    else if (n.action === 'friends') go?.('friends');
    else if (n.action === 'drill') go?.('warmup');
  };
  const bySubject = new Map((stats?.by_subject || []).map((r) => [r.subject_code, r]));
  const weak = SUBJECTS.flatMap((s) => weakSpots(stats, s.code)).sort((a, b) => a.score - b.score).slice(0, 3);
  const last = (stats?.recent || [])[0];
  const name = (profile?.display_name || '').split(' ')[0];
  const twoLevels = new Set(SUBJECTS.map((x) => x.level)).size > 1;
  const sorted = [...SUBJECTS].sort((a, b) => Number(!!bySubject.get(b.code)) - Number(!!bySubject.get(a.code)));
  const shownSubjects = allSubjects || sorted.length <= 4 ? sorted : sorted.slice(0, 4);

  return (
    <div class="screen dashboard">
      <section class="hello">
        <div>
          <p class="muted small">{greeting()}{name ? ',' : ''}</p>
          <h1>{name || 'Welcome'} 👋</h1>
        </div>
      </section>

      <TodayCard home={home} busy={busy} onToday={onToday || (() => setQuizFor(SUBJECTS[0]?.code))} onMore={() => onToday ? onToday(10) : setQuizFor(SUBJECTS[0]?.code)}
        onSetup={onSetup} onChoose={go ? () => go('learn') : null} />
      <NudgeCard home={home} uid={uid || profile?.user_id} onAction={nudgeGo} />

      <div class="stat-row">
        <div class="stat-tile"><span>🔥</span><b>{profile?.streak || 0}</b><small>day streak</small></div>
        <a class="stat-tile link-tile" href="#/store"><span>💎</span><b>{me?.credits ?? 0}</b><small>credits</small></a>
      </div>

      {last && (
        <section class="card continue" onClick={() => setQuizFor(last.subject_code)}>
          <div>
            <small class="muted">Pick up where you left off</small>
            <b>{subjectMeta(last.subject_code).name} · {Number(last.marks_awarded)}/{Number(last.marks_max)} marks last time</b>
          </div>
          <span class="go">›</span>
        </section>
      )}

      <h3 class="section-title">Your subjects</h3>
      <div class="subject-cards">
        {shownSubjects.map((s) => {
          const r = bySubject.get(s.code);
          const n = countReady(ready, { subject: s.code });
          const acc = r ? Number(r.accuracy) : null;
          return (
            <section class="subject-card" style={{ '--accent': s.color }}>
              <button class="subject-card-top" onClick={() => openSubject(s.code)}>
                <span class="subject-icon">{s.emoji}</span>
                <span class="sc-text">
                  <b>{twoLevels ? `${s.level === 'O' ? 'O' : 'A'} Level ` : ''}{s.name}</b>
                  <small class="muted">{r ? `${r.questions} done · ${acc}% of marks` : `${n.toLocaleString()} questions to try`}</small>
                </span>
                <span class="go">›</span>
              </button>
              <Bar value={acc ?? 0} color="var(--accent)" />
              <div class="sc-actions">
                <Btn kind="soft" onClick={() => setQuizFor(s.code)}>Quick quiz</Btn>
                <Btn kind="ghost" onClick={() => openSubject(s.code)}>Topics</Btn>
              </div>
            </section>
          );
        })}
      </div>
      {sorted.length > 4 && (
        <button class="link-btn" onClick={() => setAllSubjects(!allSubjects)}>
          {allSubjects ? 'Show fewer subjects' : `Show all ${sorted.length} subjects`}
        </button>
      )}

      <div class="eng-tiles">
        <CountdownTile home={home} onTap={(cd) => (cd && cd.status === 'ok' ? setPlan(true) : go?.('profile'))} />
        <NextBadgeTile home={home} onTap={() => go?.('profile')} />
      </div>
      {plan && <StudyPlanSheet open onClose={() => setPlan(false)} />}

      {home?.focus_next?.length ? <FocusNext home={home} onPick={(r) => onStart(focusCfg(r))} /> : <h3 class="section-title">Focus next</h3>}
      {home?.focus_next?.length ? null : weak.length ? (
        <ul class="focus-grid">
          {weak.map((t) => {
            const meta = subjectMeta(t.subject_code);
            const pct = t.max ? Math.round((Number(t.marks) / Number(t.max)) * 100) : 0;
            const tone = pct >= 70 ? 'good' : pct >= 40 ? 'mid' : 'low';
            return (
              <li class="focus-card">
                <div class="focus-top">
                  <span class="subject-icon" style={{ '--c': meta.color }}>{meta.emoji}</span>
                  <div class="focus-info">
                    <b>{t.topic_title}</b>
                    <small class="muted">{meta.short}{Number(t.open_mistakes) ? ` · ${t.open_mistakes} to fix` : ''}</small>
                  </div>
                  <span class={`focus-score ${tone}`}>{t.marks}/{t.max}</span>
                </div>
                <div class={`focus-bar ${tone}`} role="img" aria-label={`${pct}% of marks`}><i style={{ width: `${Math.max(4, pct)}%` }} /></div>
                <Btn kind="soft" class="block" onClick={() => onStart({ mode: 'weak', subject: t.subject_code, topicId: t.topic_id, unitId: t.unit_id, dmin: 1, dmax: 5, limit: 6, title: t.topic_title, qmode: Number(t.open_mistakes) ? 'mistakes' : 'new' })}>
                  {Number(t.open_mistakes) ? 'Fix mistakes' : 'Practise'}
                </Btn>
              </li>
            );
          })}
        </ul>
      ) : (
        <div class="card empty">
          <p><b>Start with a quick quiz.</b></p>
          <p class="muted small">After a few questions, your weakest topics show up here so you know what to practise next.</p>
          <Btn class="block" onClick={() => setQuizFor(SUBJECTS[0].code)}>Start a quiz</Btn>
        </div>
      )}

      <QuizSheet open={!!quizFor} subject={quizFor || SUBJECTS[0].code} ready={ready} topics={topics} setSubject={setSubject}
        onClose={() => setQuizFor(null)} onStart={(c) => { setQuizFor(null); onStart(c); }} />
    </div>
  );
}
