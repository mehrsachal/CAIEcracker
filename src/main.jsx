import { render } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import './styles.css';
import './shell.css';
import { SUPABASE_URL, applyMySubjects, claimInvite, deviceTimeZone, loadSubjects, setSubjects, loadMe, loadPaper, loadQuestions, loadReadyCounts, loadStats, loadTopics, saveProfile, sb, withTimeout, resetDevice } from './api.js';
import { ErrorBox } from './kit.jsx';
import { clearResume, loadResume } from './resume.js';
import { lazyScreen, SkeletonFor, whenIdle } from './shell/lazy.jsx';
import { OfflineBar, Ribbon, TabBar, useRoute } from './shell/Shell.jsx';
import { ArenaScreen, FriendsScreen, HOME_DATA, MeScreen, ProgressScreen } from './shell/slots.jsx';
import { Auth, NewPassword, setTyped } from './screens/Auth.jsx';
import { Home } from './screens/Home.jsx';

// Everything except the shell, Home and sign-in loads on first use, with a skeleton while it loads.
const Practice = lazyScreen(() => import('./screens/Practice.jsx'), 'Practice', 'grid');
const Player = lazyScreen(() => import('./screens/Player.jsx'), 'Player', 'list');
const Results = lazyScreen(() => import('./screens/Player.jsx'), 'Results', 'list');
const Onboarding = lazyScreen(() => import('./screens/Onboarding.jsx'), 'Onboarding', 'list');
const ComingSoon = lazyScreen(() => import('./screens/ComingSoon.jsx'), 'ComingSoon', 'list');
const Legal = lazyScreen(() => import('./screens/Legal.jsx'), 'Legal', 'list');
const Admin = lazyScreen(() => import('./screens/Admin.jsx'), 'Admin', 'list');
const Store = lazyScreen(() => import('./screens/Store.jsx'), 'Store', 'list');

try { document.documentElement.dataset.theme = localStorage.getItem('cc.theme') || 'light'; } catch (_) { /* private mode */ }

// supabase-js keeps the session under this key. Knowing at once whether there is one lets a new visitor
// see the sign-in form straight away and a returning student see Home's skeleton, never a spinner.
const TOKEN_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
function firstSession() {
  if (/access_token=|refresh_token=|type=recovery|error_description=/.test(location.hash || '')) return undefined; // a sign-in link is landing
  try { return localStorage.getItem(TOKEN_KEY) ? undefined : null; } catch (_) { return undefined; }
}

// An invite link (#/join/CODE) is remembered until the new account signs in, then claimed once.
(() => {
  const m = (location.hash || '').match(/^#\/join\/([A-Za-z0-9]{4,12})/);
  if (m) { try { localStorage.setItem('cc.invite', m[1].toUpperCase()); } catch (_) { /* private mode */ } location.hash = '#/home'; }
})();

function legalPage() {
  const m = (location.hash || '').match(/^#\/(terms|privacy|refunds|contact)\b/);
  return m ? m[1] : null;
}

function App() {
  const [session, setSession] = useState(firstSession);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    withTimeout(sb.auth.getSession(), 12000, 'Signing in')
      .then(({ data }) => setSession(data.session || null))
      .catch(() => setSession((s) => (s === null ? null : 'stuck')));
    const { data } = sb.auth.onAuthStateChange((evt, s) => {
      if (evt === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s || null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const [legal, setLegal] = useState(legalPage());
  useEffect(() => { const f = () => setLegal(legalPage()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  if (legal && !session) return <Legal page={legal} onBack={() => { location.hash = '#/home'; }} />;
  if (session === undefined) return <BootFrame />;
  if (session === 'stuck') return <Stuck />;
  if (recovery && session) return <NewPassword onDone={() => setRecovery(false)} />;
  if (!session) return <Auth />;
  return <Signed user={session.user} />;
}

// The app frame with Home's skeleton, shown while start-up finishes.
function BootFrame() {
  return (
    <div class="app">
      <Ribbon streak={0} credits={0} />
      <main><SkeletonFor shape="home" /></main>
    </div>
  );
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

// Engine's Home payload: cached per student, fetched once on idle after Home has painted.
function useHomePayload(uid, ctx) {
  const key = `cc.home.v1.${uid || ''}`;
  const [home, setHome] = useState(() => { if (!HOME_DATA) return null; try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; } });
  const refresh = useCallback(() => {
    if (!HOME_DATA) return;
    Promise.resolve().then(() => HOME_DATA(ctx())).then((h) => {
      if (!h) return;
      setHome(h);
      try { localStorage.setItem(key, JSON.stringify(h)); } catch (_) { /* full */ }
    }).catch(() => { /* keep cached */ });
  }, [key]);
  return [home, refresh];
}

function Signed({ user }) {
  const uid = user?.id;
  const [route, go] = useRoute();
  const [subject, setSubjectState] = useState(() => { try { return localStorage.getItem('cc.subject') || '9702'; } catch (_) { return '9702'; } });
  const [topics, setTopics] = useState(null);
  const [subjects, setSubjectList] = useState([]);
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
  const [home, refreshHome] = useHomePayload(uid, () => ({ user, profile, subject }));

  const setSubject = (c) => { try { localStorage.setItem('cc.subject', c); } catch (_) { /* ignore */ } setSubjectState(c); };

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
    refreshHome();
  }, [user]);

  // Start-up: one round of calls in parallel. The last result is kept on this device, so a return visit
  // shows Home at once and then refreshes it quietly.
  const bootKey = `cc.boot.${user?.id || ''}`;
  const applyBoot = (t, r, subs, m, s) => {
    const list = setSubjects(subs, m?.profile?.subjects);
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
  // After Home has painted: fetch the engine's Home payload and warm the code for the next likely screens.
  useEffect(() => {
    whenIdle(() => { refreshHome(); Practice.preload(); Player.preload(); });
  }, []);

  // Returns null when the set started, or the error so a screen can offer another way in.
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
      return null;
    } catch (e) {
      if (!cfg.daily) setError(e);
      return e;
    } finally { setLoadingPlay(false); }
  }

  async function finishOnboarding(patch) {
    setSavingOnb(true); setError(null);
    try {
      const pr = await saveProfile(user, patch);
      setProfile(pr); setMe((m0) => (m0 ? { ...m0, profile: pr } : m0));
      const list = applyMySubjects(pr.subjects);
      setSubjectList([...list]);
      if (list.length) setSubject(list[0].code);
    } catch (e) { setError(e); } finally { setSavingOnb(false); }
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

  const resume = (r) => { setResumable(null); setPlay({ cfg: r.cfg, questions: r.questions, resume: r }); };

  if (play) {
    return <Player cfg={play.cfg} questions={play.questions} resume={play.resume || null} me={me} onCredits={setCredits} onExit={() => { setPlay(null); setResumable(loadResume()); refreshMe(); }}
      onFinished={(d) => { setPlay(null); setResult(d); setProfile(d.res.profile); if (d.res.credits != null) setCredits(d.res.credits); refresh(); }} />;
  }
  if (result) {
    return <Results data={result} me={me} onCredits={setCredits} onDone={() => { setResult(null); window.scrollTo(0, 0); }} onRetry={() => { const c = result.cfg; setResult(null); start(c); }}
      onNext={(next) => { const c = next || result.cfg; setResult(null); start(c); }} />;
  }
  if (!topics) return error ? <Stuck error={error} onRetry={boot} /> : <BootFrame />;
  if (profile && !profile.onboarded_at) return <Onboarding profile={profile} saving={savingOnb} onDone={finishOnboarding} />;

  const { tab, sub } = route;
  const locked = subjects.length === 0;
  // Props every tab slot receives (see src/screens/SHELL.md).
  const shared = { user, me, profile, setProfile, stats, topics, ready, subject, setSubject, go, onStart: start, refreshMe };
  const tabFor = tab === 'store' ? 'me' : tab;
  return (
    <div class="app">
      <Ribbon streak={profile?.streak} credits={me?.credits ?? 0} />
      <OfflineBar />
      <main>
        {error && <ErrorBox error={error} onRetry={() => setError(null)} />}
        {loadingPlay && <div class="overlay" role="status" aria-label="Getting your questions"><SkeletonFor shape="list" /></div>}
        {locked && (tab === 'home' || tab === 'practice') && <ComingSoon me={me} profile={profile} go={go} />}
        {!locked && tab === 'home' && <Home me={me} profile={profile} stats={stats} subject={subject} resumable={resumable} home={home} onStart={start} onResume={resume} go={go} />}
        {!locked && tab === 'practice' && <Practice subject={subject} setSubject={setSubject} onAddSubject={addSubject} topics={topics} ready={ready} stats={stats} profile={profile} me={me}
          view={sub || 'topics'} resumable={resumable} onStart={start} onStartPaper={startPaper} onResume={resume} go={go} paperAccess={me?.papers_access !== false}
          wide={typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(min-width: 1024px)').matches} />}
        {tab === 'friends' && <FriendsScreen {...shared} subpage={sub} />}
        {tab === 'me' && sub === 'progress' && (
          <div class="screen">
            <button class="btn btn-quiet" onClick={() => go('me')}>Back to Me</button>
            <ProgressScreen subject={subject} stats={stats} topics={topics} ready={ready} profile={profile} onStart={start} />
          </div>
        )}
        {tab === 'me' && sub !== 'progress' && <MeScreen {...shared} subpage={sub} />}
        {tab === 'arena' && <ArenaScreen {...shared} subpage={sub} />}
        {tab === 'store' && <Store me={me} refreshMe={refreshMe} />}
        {tab === 'admin' && <Admin me={me} />}
        {['terms', 'privacy', 'refunds', 'contact'].includes(tab) && <Legal page={tab} onBack={() => go('me')} />}
      </main>
      <TabBar tab={tabFor} go={go} isAdmin={!!me?.is_admin} streak={profile?.streak} credits={me?.credits ?? 0} />
    </div>
  );
}

// The page arrives with a plain sign-in form already drawn (index.html), so a new visitor can start typing
// before this script runs. Keep anything they typed when the real form takes over.
const host = document.getElementById('app');
setTyped({ email: document.getElementById('s-email')?.value || '', password: document.getElementById('s-password')?.value || '' });
const focusId = document.activeElement && document.activeElement.id;
host.textContent = '';
render(<App />, host);
if (focusId) { const el = document.getElementById(focusId); if (el) el.focus(); }

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
