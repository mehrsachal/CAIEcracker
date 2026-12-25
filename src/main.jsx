import { render } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import './styles.css';
import { applyMySubjects, claimInvite, deviceTimeZone, loadSubjects, setSubjects, loadMe, loadPaper, loadQuestions, loadReadyCounts, loadStats, loadTopics, saveProfile, sb, withTimeout, resetDevice } from './api.js';
import { ErrorBox, Spinner } from './ui.jsx';
import { Auth, NewPassword } from './screens/Auth.jsx';
import { Learn, Ribbon, TopBar } from './screens/Learn.jsx';
import { Dashboard } from './screens/Dashboard.jsx';
import { Papers } from './screens/Papers.jsx';
import { Player, Results, clearResume, loadResume } from './screens/Player.jsx';
import { ParentReportPage, Setup, Warmup } from './engine/lazy.jsx';
import { loadHome, loadTodaySet, logEvent, patchHome } from './api/engine.js';
import { Profile } from './screens/Profile.jsx';
import { Progress } from './screens/Progress.jsx';
import { ComingSoon } from './screens/ComingSoon.jsx';
import { LEGAL_PAGES, Legal } from './screens/Legal.jsx';

// Screens most students rarely open load on first visit, so the first page arrives sooner.
function lazyScreen(loader, name) {
  let Comp = null;
  let p = null;
  return function LazyScreen(props) {
    const [, force] = useState(0);
    if (Comp) return <Comp {...props} />;
    if (!p) {
      p = loader().then((m) => {
        Comp = m[name];
        try { sessionStorage.removeItem('cc.chunk-reload'); } catch (_) { /* ignore */ }
      }).catch(() => {
        // After a new version is published, an open tab can ask for a file that no longer exists. Reload once.
        let tried = false;
        try { tried = sessionStorage.getItem('cc.chunk-reload') === '1'; sessionStorage.setItem('cc.chunk-reload', '1'); } catch (_) { tried = true; }
        if (!tried) { location.reload(); return new Promise(() => {}); }
        Comp = () => <div class="screen"><ErrorBox error={new Error('This page could not load. Reload the app to get the latest version.')} onRetry={() => { try { sessionStorage.removeItem('cc.chunk-reload'); } catch (_) { /* ignore */ } location.reload(); }} /></div>;
      });
    }
    p.then(() => force((n) => n + 1));
    return <Spinner />;
  };
}
const Admin = lazyScreen(() => import('./screens/Admin.jsx'), 'Admin');
const Store = lazyScreen(() => import('./screens/Store.jsx'), 'Store');

document.documentElement.dataset.theme = localStorage.getItem('cc.theme') || 'light';

const TABS = [
  { id: 'home', label: 'Home', icon: '🏠' },
  { id: 'learn', label: 'Learn', icon: '📚' },
  { id: 'papers', label: 'Papers', icon: '📄' },
  { id: 'progress', label: 'Progress', icon: '📊' },
  { id: 'profile', label: 'Profile', icon: '👤' },
];

function useHashRoute() {
  const get = () => (window.location.hash.replace(/^#\/?/, '') || 'home').split('?')[0];
  const [route, setRoute] = useState(get());
  useEffect(() => {
    const f = () => setRoute(get());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const go = useCallback((r) => { window.location.hash = `/${r}`; }, []);
  const known = TABS.some((t) => t.id === route) || ['store', 'admin', 'terms', 'privacy', 'refunds', 'contact', 'warmup'].includes(route);
  return [known ? route : 'home', go];
}

// An invite link (#/join/CODE) is remembered until the new account signs in, then claimed once.
(() => {
  const m = (location.hash || '').match(/^#\/join\/([A-Za-z0-9]{4,12})/);
  if (m) { try { localStorage.setItem('cc.invite', m[1].toUpperCase()); } catch (_) { /* private mode */ } location.hash = '#/home'; }
})();

// A parent's weekly report link (#/report/TOKEN) opens without signing in.
function reportToken() {
  const m = (location.hash || '').match(/^#\/report\/([A-Za-z0-9_-]{32})/);
  return m ? m[1] : null;
}

function legalPage() {
  const m = (location.hash || '').match(/^#\/(terms|privacy|refunds|contact)\b/);
  return m ? m[1] : null;
}

function App() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    withTimeout(sb.auth.getSession(), 12000, 'Signing in')
      .then(({ data }) => setSession(data.session || null))
      .catch(() => setSession('stuck'));
    const { data } = sb.auth.onAuthStateChange((evt, s) => {
      if (evt === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s || null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const [legal, setLegal] = useState(legalPage());
  useEffect(() => { const f = () => setLegal(legalPage()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  if (legal && !session) return <Legal page={legal} onBack={() => { location.hash = '#/home'; }} />;
  const report = reportToken();
  if (report) return <ParentReportPage token={report} />;
  if (session === undefined) return <Spinner label="Loading…" />;
  if (session === 'stuck') return <Stuck />;
  if (recovery && session) return <NewPassword onDone={() => setRecovery(false)} />;
  if (!session) return <Auth />;
  return <Home user={session.user} />;
}

// Shown when start-up does not finish: try again first, then a reset that clears this device's saved data.
function Stuck({ error, onRetry }) {
  return (
    <div class="screen">
      <ErrorBox error={error || new Error('Signing in is taking too long. Check your connection and try again.')} onRetry={onRetry || (() => location.reload())} />
      <p class="muted small center">Still stuck? <a href="#" onClick={(e) => { e.preventDefault(); resetDevice(); }}>Reset the app on this device</a>. Your progress is kept; you just sign in again.</p>
    </div>
  );
}

function Home({ user }) {
  const uid = user?.id;
  const [route, go] = useHashRoute();
  const [subject, setSubjectState] = useState(localStorage.getItem('cc.subject') || '9702');
  const [topics, setTopics] = useState(null);
  const [subjects, setSubjectList] = useState([]);
  const [available, setAvailable] = useState([]);
  const [resumable, setResumable] = useState(loadResume());
  const [savingOnb, setSavingOnb] = useState(false);
  const [ready, setReady] = useState([]);
  const [profile, setProfile] = useState(null);
  const [me, setMe] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [play, setPlay] = useState(null); // {cfg, questions}
  const [loadingPlay, setLoadingPlay] = useState(false);
  const [result, setResult] = useState(null);

  const setSubject = (c) => { localStorage.setItem('cc.subject', c); setSubjectState(c); };

  const refreshMe = useCallback(async () => {
    try { const m = await loadMe(); setMe(m); setProfile(m.profile); } catch (_) { /* keep old */ }
  }, []);
  const setCredits = (n) => setMe((m) => (m ? { ...m, credits: n } : m));

  const refresh = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([loadStats(null), loadMe()]);
      setStats(s); setMe(m); setProfile(m.profile);
      const tz = deviceTimeZone();
      if (tz && m.profile && m.profile.timezone !== tz) saveProfile(user, { timezone: tz }).then(setProfile).catch(() => {});
    } catch (e) { setError(e); }
  }, [user]);

  // Start-up: one round of calls in parallel. The last result is kept on this device, so a return visit
  // shows the home screen at once and then refreshes it quietly.
  const bootKey = `cc.boot.${user?.id || ''}`;
  const applyBoot = (t, r, subs, m, s) => {
    const list = setSubjects(subs, m?.profile?.subjects);
    setAvailable(subs || []);
    setSubjectList([...list]);
    if (list.length && !list.some((x) => x.code === subject)) setSubject(list[0].code);
    setTopics(t); setReady(r || []);
    if (m) { setMe(m); setProfile(m.profile); }
    if (s) setStats(s);
  };
  const boot = useCallback(async () => {
    setError(null);
    try {
      const c = JSON.parse(localStorage.getItem(bootKey) || 'null');
      if (c && c.v === 1 && Date.now() - c.at < 7 * 86400e3) applyBoot(c.t, c.r, c.subs, c.m, c.s);
    } catch (_) { /* no cache */ }
    try {
      const [t, r, subs, m, s] = await withTimeout(Promise.all([loadTopics(), loadReadyCounts(), loadSubjects(), loadMe(), loadStats(null)]), 15000, 'Loading your course');
      applyBoot(t, r, subs, m, s);
      try { localStorage.setItem(bootKey, JSON.stringify({ v: 1, at: Date.now(), t, r, subs, m, s })); } catch (_) { /* storage full */ }
      const tz = deviceTimeZone();
      if (tz && m?.profile && m.profile.timezone !== tz) saveProfile(user, { timezone: tz }).then(setProfile).catch(() => {});
    } catch (e) { setError(e); }
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { boot(); }, [boot]);
  useEffect(() => {
    let code = null;
    try { code = localStorage.getItem('cc.invite'); } catch (_) { /* none */ }
    if (code) claimInvite(code).catch(() => {}).finally(() => { try { localStorage.removeItem('cc.invite'); } catch (_) { /* ignore */ } });
  }, []);

  async function start(cfg) {
    setLoadingPlay(true); setError(null);
    try {
      const qs = await loadQuestions({
        subject: cfg.subject, unitId: cfg.unitId ?? null, topicId: cfg.topicId ?? null,
        dmin: cfg.dmin ?? 1, dmax: cfg.dmax ?? 5, limit: cfg.limit ?? 6, mode: cfg.qmode || 'new',
        components: cfg.components || null, kind: cfg.kind || null,
      });
      const ok = (qs || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
      if (!ok.length) throw new Error('No questions are ready for that choice yet.');
      qs.splice(0, qs.length, ...ok);
      clearResume();
      setPlay({ cfg, questions: qs });
    } catch (e) { setError(e); } finally { setLoadingPlay(false); }
  }

  async function finishOnboarding(patch, extra = null) {
    setSavingOnb(true); setError(null);
    try {
      const pr = await saveProfile(user, patch);
      setProfile(pr); setMe((m0) => (m0 ? { ...m0, profile: pr } : m0));
      const list = applyMySubjects(pr.subjects);
      setSubjectList([...list]);
      if (list.length) setSubject(list[0].code);
      // The first quiz starts straight from setup (fetched while screen 3 was open), no Home first.
      const qs = (extra?.questions || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
      if (qs.length) {
        logEvent('first_quiz_start', 'setup');
        clearResume();
        setPlay({ cfg: { mode: 'lesson', subject: extra.subject, title: 'First quiz', firstQuiz: true, limit: qs.length }, questions: qs });
      }
    } catch (e) { setError(e); } finally { setSavingOnb(false); }
  }

  // Today's practice: the engine builds the set (crash mode in the last 14 days before a paper).
  async function startToday(minutes = null) {
    setLoadingPlay(true); setError(null);
    try {
      const r = await loadTodaySet(minutes);
      const qs = (r?.questions || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
      if (!qs.length) throw new Error("Couldn't build today's set. Try a topic from Learn instead.");
      clearResume();
      setPlay({ cfg: { mode: 'lesson', subject: r.subject || subject, title: r.crash ? 'Crash practice' : "Today's practice", today: true, crash: !!r.crash, durationMin: r.duration_min || null }, questions: qs });
    } catch (e) { setError(e); } finally { setLoadingPlay(false); }
  }

  async function addSubject(code) {
    const mine = [...new Set([...(profile?.subjects?.length ? profile.subjects : subjects.map((x) => x.code)), code])];
    try {
      const pr = await saveProfile(user, { subjects: mine });
      setProfile(pr);
      setSubjectList([...applyMySubjects(pr.subjects)]);
      setSubject(code);
    } catch (e) { setError(e); }
  }

  async function startPaper(p, opts = {}) {
    setLoadingPlay(true); setError(null);
    try {
      const qs = await loadPaper(p.paper_code);
      const okp = (qs || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
      if (!okp.length) throw new Error('This paper has no questions ready yet.');
      qs.splice(0, qs.length, ...okp);
      clearResume();
      setPlay({ cfg: { mode: 'paper', subject, paperCode: p.paper_code, title: p.cie_code, durationMin: p.duration_min || null, ...opts }, questions: qs });
    } catch (e) { setError(e); } finally { setLoadingPlay(false); }
  }

  if (play) {
    return <Player cfg={play.cfg} questions={play.questions} resume={play.resume || null} me={me} onCredits={setCredits} onExit={() => { setPlay(null); setResumable(loadResume()); refreshMe(); }}
      onFinished={(d) => {
        setPlay(null); setResult(d); setProfile(d.res.profile); if (d.res.credits != null) setCredits(d.res.credits); refresh();
        const eng = d.res.engine;
        if (eng) patchHome(uid, { today_minutes: eng.today_minutes, next_badge: eng.next_badge, state: eng.today_minutes >= eng.goal_minutes ? 'done' : 'today' });
        if (play.cfg.firstQuiz) logEvent('first_quiz_done', 'result');
        setTimeout(() => loadHome(uid).catch(() => {}), 1500);
      }} />;
  }
  if (result) {
    return <Results data={result} onDone={() => { if (result.cfg.firstQuiz) logEvent('first_result_action', 'result', { action: 'home' }); setResult(null); window.scrollTo(0, 0); }}
      onRetry={() => { const c = result.cfg; setResult(null); start(c); }}
      onStart={(c) => { if (result.cfg.firstQuiz) logEvent('first_result_action', 'result', { action: 'more' }); setResult(null); start(c); }} />;
  }
  if (!topics) return error ? <Stuck error={error} onRetry={boot} /> : <Spinner label="Loading your course…" />;
  if (profile && !profile.onboarded_at) return <Setup profile={profile} saving={savingOnb} onDone={finishOnboarding} />;

  const locked = subjects.length === 0;
  const practice = ['home', 'learn', 'papers', 'progress'].includes(route);
  return (
    <div class="app">
      {!locked && !['home', 'profile', 'store', 'admin'].includes(route)
        ? <TopBar subject={subject} setSubject={setSubject} profile={profile} stats={stats} onAddSubject={addSubject} credits={me?.credits ?? 0} />
        : <Ribbon profile={profile} credits={me?.credits ?? 0} />}
      <main>
        {error && <ErrorBox error={error} />}
        {loadingPlay && <div class="overlay"><Spinner label="Getting your questions…" /></div>}
        {locked && practice && <ComingSoon me={me} profile={profile} go={go} />}
        {!locked && route === 'home' && resumable && (
          <div class="screen" style={{ paddingBottom: 0 }}>
            <section class="card resume-card">
              <div><b>Resume {resumable.cfg.title || (resumable.cfg.mode === 'paper' ? resumable.cfg.paperCode : 'your quiz')}</b>
                <p class="muted small">{Object.keys(resumable.answers || {}).length} of {resumable.questions.length} answered</p></div>
              <div class="row-btns">
                <button class="link-btn" onClick={() => { clearResume(); setResumable(null); }}>Discard</button>
                <Btn onClick={() => { const r = resumable; setResumable(null); setPlay({ cfg: r.cfg, questions: r.questions, resume: r }); }}>Resume</Btn>
              </div>
            </section>
          </div>
        )}
        {!locked && route === 'home' && <Dashboard me={me} profile={profile} stats={stats} ready={ready} topics={topics} onStart={start} setSubject={setSubject}
          openSubject={(c) => { setSubject(c); go('learn'); }} uid={uid} onToday={startToday} go={go} busy={loadingPlay} />}
        {route === 'warmup' && <Warmup subjects={subjects.map((x) => x.code)} onClose={() => go('home')} />}
        {!locked && route === 'learn' && <Learn subject={subject} topics={topics} ready={ready} stats={stats} profile={profile} onStart={start} go={go} />}
        {!locked && route === 'papers' && <Papers subject={subject} stats={stats} onStartPaper={startPaper} />}
        {!locked && route === 'progress' && <Progress subject={subject} stats={stats} topics={topics} ready={ready} profile={profile} onStart={start} />}
        {route === 'profile' && <Profile user={user} profile={profile} setProfile={setProfile} me={me} go={go} />}
        {route === 'store' && <Store me={me} refreshMe={refreshMe} />}
        {route === 'admin' && <Admin me={me} />}
        {LEGAL_PAGES.some((p) => p.id === route) && <Legal page={route} onBack={() => go('profile')} />}
      </main>
      <nav class="tabs" aria-label="Main">
        <div class="side-brand"><img src="./icon.svg" alt="" width="34" height="34" /><b>CAIE Cracker</b></div>
        {TABS.map((t) => (
          <button class={`tab ${route === t.id || (t.id === 'profile' && (route === 'store' || route === 'admin')) ? 'on' : ''}`} onClick={() => go(t.id)} aria-current={route === t.id ? 'page' : undefined}>
            <span class="tab-icon">{t.icon}</span><span>{t.label}</span>
          </button>
        ))}
        {me?.is_admin && <button class={`tab side-only ${route === 'admin' ? 'on' : ''}`} onClick={() => go('admin')}><span class="tab-icon">🛠️</span><span>Admin</span></button>}
      </nav>
    </div>
  );
}

render(<App />, document.getElementById('app'));

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
