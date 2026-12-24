import { render } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import 'katex/dist/katex.min.css';
import './styles.css';
import { loadPaper, loadProfile, loadQuestions, loadReadyCounts, loadStats, loadTopics, sb } from './api.js';
import { ErrorBox, Spinner } from './ui.jsx';
import { Auth, NewPassword } from './screens/Auth.jsx';
import { Learn, TopBar } from './screens/Learn.jsx';
import { Dashboard } from './screens/Dashboard.jsx';
import { Papers } from './screens/Papers.jsx';
import { Player, Results } from './screens/Player.jsx';
import { Profile } from './screens/Profile.jsx';
import { Progress } from './screens/Progress.jsx';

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
  return [TABS.some((t) => t.id === route) ? route : 'home', go];
}

function App() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data } = sb.auth.onAuthStateChange((evt, s) => {
      if (evt === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s || null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <Spinner label="Loading…" />;
  if (recovery && session) return <NewPassword onDone={() => setRecovery(false)} />;
  if (!session) return <Auth />;
  return <Home user={session.user} />;
}

function Home({ user }) {
  const [route, go] = useHashRoute();
  const [subject, setSubjectState] = useState(localStorage.getItem('cc.subject') || '9702');
  const [topics, setTopics] = useState(null);
  const [ready, setReady] = useState([]);
  const [profile, setProfile] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [play, setPlay] = useState(null); // {cfg, questions}
  const [loadingPlay, setLoadingPlay] = useState(false);
  const [result, setResult] = useState(null);

  const setSubject = (c) => { localStorage.setItem('cc.subject', c); setSubjectState(c); };

  const refresh = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([loadStats(null), loadProfile(user)]);
      setStats(s); setProfile(p);
    } catch (e) { setError(e); }
  }, [user]);

  const boot = useCallback(async () => {
    setError(null);
    try {
      const [t, r] = await Promise.all([loadTopics(), loadReadyCounts()]);
      setTopics(t); setReady(r || []);
      await refresh();
    } catch (e) { setError(e); }
  }, [refresh]);

  useEffect(() => { boot(); }, [boot]);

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
      setPlay({ cfg, questions: qs });
    } catch (e) { setError(e); } finally { setLoadingPlay(false); }
  }

  async function startPaper(p) {
    setLoadingPlay(true); setError(null);
    try {
      const qs = await loadPaper(p.paper_code);
      const okp = (qs || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
      if (!okp.length) throw new Error('This paper has no questions ready yet.');
      qs.splice(0, qs.length, ...okp);
      setPlay({ cfg: { mode: 'paper', subject, paperCode: p.paper_code, title: p.cie_code }, questions: qs });
    } catch (e) { setError(e); } finally { setLoadingPlay(false); }
  }

  if (play) {
    return <Player cfg={play.cfg} questions={play.questions} onExit={() => setPlay(null)}
      onFinished={(d) => { setPlay(null); setResult(d); setProfile(d.res.profile); refresh(); }} />;
  }
  if (result) {
    return <Results data={result} onDone={() => { setResult(null); window.scrollTo(0, 0); }} onRetry={() => { const c = result.cfg; setResult(null); start(c); }} />;
  }
  if (!topics) return error ? <div class="screen"><ErrorBox error={error} onRetry={boot} /></div> : <Spinner label="Loading your course…" />;

  return (
    <div class="app">
      {route !== 'home' && route !== 'profile' && <TopBar subject={subject} setSubject={setSubject} profile={profile} stats={stats} />}
      <main>
        {error && <ErrorBox error={error} />}
        {loadingPlay && <div class="overlay"><Spinner label="Getting your questions…" /></div>}
        {route === 'home' && <Dashboard profile={profile} stats={stats} ready={ready} topics={topics} onStart={start} setSubject={setSubject}
          openSubject={(c) => { setSubject(c); go('learn'); }} />}
        {route === 'learn' && <Learn subject={subject} topics={topics} ready={ready} stats={stats} profile={profile} onStart={start} go={go} />}
        {route === 'papers' && <Papers subject={subject} stats={stats} onStartPaper={startPaper} />}
        {route === 'progress' && <Progress subject={subject} stats={stats} topics={topics} ready={ready} profile={profile} onStart={start} />}
        {route === 'profile' && <Profile user={user} profile={profile} setProfile={setProfile} />}
      </main>
      <nav class="tabs">
        {TABS.map((t) => (
          <button class={`tab ${route === t.id ? 'on' : ''}`} onClick={() => go(t.id)} aria-current={route === t.id ? 'page' : undefined}>
            <span class="tab-icon">{t.icon}</span><span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

render(<App />, document.getElementById('app'));
