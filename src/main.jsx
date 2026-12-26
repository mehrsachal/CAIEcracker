import { render } from 'preact';
import { MarketingHost, pageFor } from './marketing/lazy.jsx';
import { UpgradeHost } from './marketing/upgradeHost.jsx';
import { closeUpgrade, showUpgrade } from './marketing/pitch.js';
import { useCallback, useEffect, useState } from 'preact/hooks';
import './styles.css';
import './shell.css';
import { setTimeSubject, startTimeLog } from './timeLog.js';
import { featureUsed, setNudgeUser, watchFeatures } from './nudges.js';
import { idleWatch, rememberStudent, signOutClean } from './shell/device.js';
import { SUPABASE_URL, applyMySubjects, isDailyLimit, setMinorNow, claimInvite, friendByInvite, deviceTimeZone, loadSubjects, setSubjects, loadMe, loadPaper, loadQuestions, loadReadyCounts, loadStats, loadTopics, saveProfile, sb, withTimeout, resetDevice } from './api.js';
import { ErrorBox, setHelpLink } from './kit.jsx';
import { clearResume, loadResume } from './resume.js';
import { lazyScreen, SkeletonFor, whenIdle } from './shell/lazy.jsx';
import { OfflineBar, Ribbon, TabBar, useRoute } from './shell/Shell.jsx';
import { ArenaHomeScreen, ArenaScreen, DuelScreen, FriendsScreen, HOME_DATA, MeScreen, ProgressScreen, WarmupScreen } from './shell/slots.jsx';
import { patchHomeFromResult } from './shell/homePatch.js';
// The engine's RPC module loads on first use (setup, first quiz, result), not with Home.
const logEvent = (...a) => { import('./api/engine.js').then((m) => m.logEvent(...a)).catch(() => {}); };
import { Auth, NewPassword, setTyped } from './screens/Auth.jsx';
import { Home } from './screens/Home.jsx';
import { apkNotice, rememberApk, startUpdates } from './update.js';

rememberApk(); // before anything tidies the address

// Everything except the shell, Home and sign-in loads on first use, with a skeleton while it loads.
const Practice = lazyScreen(() => import('./screens/Practice.jsx'), 'Practice', 'grid');
const Player = lazyScreen(() => import('./screens/Player.jsx'), 'Player', 'list');
const Results = lazyScreen(() => import('./screens/Player.jsx'), 'Results', 'list');
// Setup (spec 08): three screens, then the first quiz starts straight away.
const Setup = lazyScreen(() => import('./engine/setup.jsx'), 'Setup', 'list');
const Basics = lazyScreen(() => import('./screens/social/Basics.jsx'), 'default', 'list');
// Pages that open without signing in: a parent's weekly report link and a public student profile.
const ParentReportPage = lazyScreen(() => import('./engine/parent.jsx'), 'ParentReportPage', 'list');
const PublicProfile = lazyScreen(() => import('./screens/social/Me.jsx'), 'PublicProfile', 'list');
// Renewal reminder (schools helper): loads only for students with a plan.
const RenewalNotice = lazyScreen(() => import('./screens/Billing.jsx'), 'RenewalNotice', 'none');
const ComingSoon = lazyScreen(() => import('./screens/ComingSoon.jsx'), 'ComingSoon', 'list');
const Legal = lazyScreen(() => import('./screens/Legal.jsx'), 'Legal', 'list');
const Admin = lazyScreen(() => import('./screens/Admin.jsx'), 'Admin', 'list');
const Help = lazyScreen(() => import('./screens/Help.jsx'), 'Help', 'list');
const Store = lazyScreen(() => import('./screens/Store.jsx'), 'Store', 'list');
const Earn = lazyScreen(() => import('./screens/Earn.jsx'), 'Earn', 'list');
const FocusScreen = lazyScreen(() => import('./screens/Focus.jsx'), 'Focus', 'list');
const SwitchSheet = lazyScreen(() => import('./shell/Switcher.jsx'), 'Switcher', 'list');

try { document.documentElement.dataset.theme = localStorage.getItem('cc.theme') || 'light'; } catch (_) { /* private mode */ }
try { if (localStorage.getItem('cc.motion') === '0') document.documentElement.dataset.motion = 'off'; } catch (_) { /* private mode */ }
try { window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__ccInstall = e; }); window.addEventListener('appinstalled', () => { window.__ccInstall = null; }); } catch (_) { /* tests */ }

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

// A parent's weekly report link (#/report/TOKEN) opens without signing in.
function reportToken() {
  const m = (location.hash || '').match(/^#\/report\/([A-Za-z0-9_-]{32})/);
  return m ? m[1] : null;
}
// A shared profile link (#/u/username) opens without signing in, as far as the student allows.
function publicUsername() {
  const m = (location.hash || '').match(/^#\/u\/([a-z0-9_.]{3,20})$/);
  return m ? m[1] : null;
}

// A scanned friend code (#/f/TOKEN): signed out it shows the code page; signed in it opens under Friends.
function friendCodeToken() {
  const m = (location.hash || '').match(/^#\/f\/([0-9A-Za-z]{12,32}|[0-9A-Za-z]{4}-?[0-9A-Za-z]{4})$/);
  return m ? m[1] : null;
}
const FriendCodePage = lazyScreen(() => import('./screens/social/MyCode.jsx'), 'FriendCodePage', 'list');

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
  const report = reportToken();
  if (report) return <ParentReportPage token={report} />;
  const pub = session === null && publicUsername();
  if (pub) return <PublicProfile username={pub} />;
  const fcode = session === null && friendCodeToken();
  if (fcode) return <FriendCodePage token={fcode} signedIn={false} />;
  if (session === undefined) return <BootFrame />;
  if (session === 'stuck') return <Stuck />;
  if (recovery && session) return <NewPassword onDone={() => setRecovery(false)} />;
  if (!session) return <><Auth /><MarketingHost page="landing" signedIn={false} /></>;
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
  // Patch the cached payload in place (after a set the result already knows today's minutes).
  const patch = useCallback((p) => {
    if (!p) return;
    setHome((h) => {
      const next = { ...(h || {}), ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch (_) { /* full */ }
      return next;
    });
  }, [key]);
  return [home, refresh, patch];
}

function Signed({ user }) {
  const uid = user?.id;
  const [route, go] = useRoute();
  // An error belongs to the page it happened on; moving to another tab clears it (tester N4).
  useEffect(() => { setError(null); }, [route.tab]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // Students who joined before usernames and age ranges were asked at set-up answer them once (ledger 63).
  const [basics, setBasics] = useState(null);
  useEffect(() => { setMinorNow(profile ? profile.under16 !== false : true); }, [profile?.under16]); // eslint-disable-line react-hooks/exhaustive-deps
  const [play, setPlay] = useState(null); // {cfg, questions}
  // Time studying (spec 11 section 13): counted while signed in; a set in progress counts for its subject.
  useEffect(() => { if (uid) startTimeLog((name, args) => sb.rpc(name, args)); }, [uid]);
  useEffect(watchFeatures, []);
  // Tips belong to the student, not the browser. A walkthrough left half-way in the last 30 minutes carries on.
  useEffect(() => {
    if (!uid || !profile?.onboarded_at) return;
    setNudgeUser(uid, profile.created_at);
    whenIdle(() => import('./tour/open.js').then((m) => m.resumeTour({ uid, profile, subject })).catch(() => {}));
  }, [uid, !!profile?.onboarded_at]); // eslint-disable-line react-hooks/exhaustive-deps
  // Shared family computers (spec 11 section 16): who studied here (first name only), switching, idle sign-out.
  const [switcher, setSwitcher] = useState(false);
  useEffect(() => { if (uid && profile) rememberStudent({ id: uid, name: profile.display_name || 'Student' }); }, [uid, profile?.display_name]);
  useEffect(() => idleWatch(() => signOutClean(sb)), [uid]);
  useEffect(() => { setTimeSubject(play ? (play.cfg?.subject || subject) : null); }, [play, subject]);
  const [loadingPlay, setLoadingPlay] = useState(false);
  const [result, setResult] = useState(null);
  const [home, refreshHome, patchHome] = useHomePayload(uid, () => ({ user, profile, subject }));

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
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(bootKey) || 'null'); } catch (_) { /* no cache */ }
    try {
      // One slow call must not block the app (tester P14): each loads on its own, a failed one is tried again once,
      // and the app opens with what did load, falling back to the copy kept on this device.
      const calls = [loadTopics, loadReadyCounts, loadSubjects, loadMe, () => loadStats(null)];
      const keys = ['t', 'r', 'subs', 'm', 's'];
      const once = (i) => withTimeout(calls[i](), 15000, 'Loading your course');
      let got = await Promise.allSettled(calls.map((_, i) => once(i)));
      if (got.some((g) => g.status === 'rejected')) {
        await new Promise((ok) => setTimeout(ok, 1500));
        got = await Promise.all(got.map((g, i) => (g.status === 'fulfilled' ? g : once(i).then((value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason })))));
      }
      const vals = got.map((g, i) => (g.status === 'fulfilled' ? g.value : cached?.[keys[i]]));
      const missing = got.findIndex((g, i) => g.status === 'rejected' && vals[i] === undefined);
      if (missing >= 0 && missing < 4) throw got[missing].reason;
      const [t, r, subs, m, s] = vals;
      applyBoot(t, r, subs, m, s);
      if (got.some((g) => g.status === 'rejected')) return;
      try { localStorage.setItem(bootKey, JSON.stringify({ v: 1, at: Date.now(), t, r, subs, m, s })); } catch (_) { /* storage full */ }
      const tz = deviceTimeZone();
      if (tz && m?.profile && m.profile.timezone !== tz) saveProfile(user, { timezone: tz }).then(setProfile).catch(() => {});
    } catch (e) { setError(e); }
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { const f = () => { refresh(); refreshHome?.(); }; window.addEventListener('cc:refresh', f); return () => window.removeEventListener('cc:refresh', f); }, [refresh, refreshHome]); // the walkthrough closed
  useEffect(() => { boot(); }, [boot]);
  useEffect(() => {
    if (!uid || !profile?.onboarded_at) return;
    import('./api/social.js').then((m) => m.basicsNeeded()).then(setBasics).catch(() => {});
  }, [uid, !!profile?.onboarded_at]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let code = null;
    try { code = localStorage.getItem('cc.invite'); } catch (_) { /* none */ }
    const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) { /* private mode */ } return null; };
    // The link also asks its owner to be friends (the only way to reach an under-16 outside their school).
    // Kept until this account has a username, then sent once.
    const befriend = () => {
      const fc = ls('cc.friend_code');
      if (fc) sb.rpc('app_code_friend_request', { p_token: fc }).then(({ error }) => { if (!error || !/username/i.test(error.message || '')) ls('cc.friend_code', null); });
      const c = ls('cc.friend_invite');
      if (c) friendByInvite(c).then((r) => { if (r?.reason !== 'need_username') ls('cc.friend_invite', null); }).catch(() => {});
    };
    if (code) {
      ls('cc.friend_invite', code);
      claimInvite(code).catch(() => {}).finally(() => { ls('cc.invite', null); befriend(); });
    } else befriend();
  }, []);
  // After Home has painted: fetch the engine's Home payload and warm the code for the next likely screens.
  useEffect(() => {
    whenIdle(() => { refreshHome(); Practice.preload(); Player.preload(); });
  }, []);

  // A support reply waiting (or, for an admin, an unseen urgent case) puts a dot on Me. Checked when idle, and
  // only for students who have written to support.
  const [dot, setDot] = useState(null);
  const isAdmin = !!me?.is_admin;
  setHelpLink(!play && me?.settings?.support_enabled === true);
  const onHelp = route.tab === 'help' || route.tab === 'admin';
  useEffect(() => { whenIdle(() => { import('./api/support.js').then((m) => m.supportDot(isAdmin)).then((d) => setDot((o) => ({ ...(o || {}), ...(d || {}) }))).catch(() => {}); }); }, [isAdmin, onHelp]);
  // Friend requests waiting put a count on Friends; opening Friends clears it (design spec 11).
  const onFriends = route.tab === 'friends';
  useEffect(() => {
    if (onFriends) { setDot((o) => ({ ...(o || {}), friends: 0 })); return; }
    whenIdle(() => { import('./api/social.js').then((m) => m.friends()).then((f) => setDot((o) => ({ ...(o || {}), friends: (f?.incoming || []).length }))).catch(() => {}); });
  }, [onFriends]);

  // Returns null when the set started, or the error so a screen can offer another way in.
  async function start(cfg) {
    setLoadingPlay(true); setError(null);
    try {
      // The engine's today set arrives with its questions already picked (cfg.questions).
      const pre = Array.isArray(cfg.questions) ? cfg.questions : null;
      if (pre) { const { questions: _q, ...rest } = cfg; cfg = rest; }
      const qs = pre ? [...pre] : await loadQuestions({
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
      if (!cfg.daily) {
        setError(e);
        // The message sits at the top of the page, so bring it into view, and offer plans at the limit (tester N3).
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { /* old browser */ }
        if (isDailyLimit(e)) showUpgrade('daily_limit', { page: 'practice' });
      }
      return e;
    } finally { setLoadingPlay(false); }
  }

  // Setup's last screen: save the profile, then open the first quiz (fetched while screen 3 was open).
  async function finishOnboarding(patch, extra = null) {
    setSavingOnb(true); setError(null);
    try {
      const pr = await saveProfile(user, patch);
      setProfile(pr); setMe((m0) => (m0 ? { ...m0, profile: pr } : m0));
      const list = applyMySubjects(pr.subjects);
      setSubjectList([...list]);
      if (list.length) setSubject(list[0].code);
      const qs = (extra?.questions || []).filter((q) => q && Array.isArray(q.stem_blocks) && q.stem_blocks.length);
      if (qs.length) {
        logEvent('first_quiz_start', 'setup');
        clearResume();
        setPlay({ cfg: { mode: 'lesson', subject: extra.subject, title: 'First quiz', firstQuiz: true, limit: qs.length }, questions: qs });
      }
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
    } catch (e) { setError(e); try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { /* old browser */ } } finally { setLoadingPlay(false); }
  }

  const resume = (r) => { setResumable(null); setPlay({ cfg: r.cfg, questions: r.questions, resume: r }); };

  if (play) {
    // The upgrade prompt opens over the quiz and the result too (tester N1), and closes when they are left.
    return <><UpgradeHost /><Player cfg={play.cfg} questions={play.questions} resume={play.resume || null} me={me} onCredits={setCredits} onExit={() => { closeUpgrade(); setPlay(null); setResumable(loadResume()); refreshMe(); }}
      onFinished={(d) => {
        closeUpgrade(); setPlay(null); setResult({ ...d, streakBefore: profile?.streak ?? null }); if (d.res.profile) setProfile(d.res.profile); if (d.res.credits != null) setCredits(d.res.credits);
        patchHome(patchHomeFromResult(uid, d.res.engine));
        if (play.cfg.firstQuiz) logEvent('first_quiz_done', 'result');
        if (play.cfg.mode === 'lesson' && play.cfg.topicId) featureUsed('done.topic_set');
        refresh();
      }} /></>;
  }
  if (result) {
    const first = !!result.cfg.firstQuiz;
    const again = (c) => { if (first) logEvent('first_result_action', 'result', { action: 'more' }); setResult(null); start(c); };
    return <><UpgradeHost /><Results data={result} me={me} onCredits={setCredits}
      onDone={() => { if (first) logEvent('first_result_action', 'result', { action: 'home' }); closeUpgrade(); setResult(null); window.scrollTo(0, 0); }}
      onRetry={() => again({ ...result.cfg, firstQuiz: false })}
      onNext={(next) => again(next || { ...result.cfg, firstQuiz: false })}
      onShare={(input) => { import('./screens/social/shareLoader.js').then((m) => m.lazyShare()).then((open) => open(input)).catch(() => {}); }} /></>;
  }
  if (!topics) return error ? <Stuck error={error} onRetry={boot} /> : <BootFrame />;
  if (profile && !profile.onboarded_at) return <Setup profile={profile} saving={savingOnb} onDone={finishOnboarding} />;
  if (basics && (basics.username || basics.age_range)) return <Basics need={basics} onDone={() => setBasics(null)} />;

  const { tab, sub } = route;
  const locked = subjects.length === 0;
  // Props every tab slot receives (see src/screens/SHELL.md).
  const shared = { user, me, profile, setProfile, stats, topics, ready, subject, setSubject, go, onStart: start, refreshMe };
  const tabFor = { focus: 'home', store: 'me', earn: 'me', duel: 'arena', duelplay: 'arena', warmup: 'practice', help: 'me' }[tab] || tab;
  const sub0 = me?.subscription;
  const renewSoon = !!(sub0 && ['active', 'trialing', 'past_due'].includes(sub0.status) && !sub0.cancel_at_period_end && sub0.current_period_end);
  return (
    <div class="app">
      <Ribbon streak={profile?.streak} credits={me?.credits ?? 0} subject={subject} subjects={subjects} setSubject={setSubject} onAddSubject={addSubject} go={go} />
      <OfflineBar />
      <MarketingHost page={pageFor(`#/${tab}`, true)} signedIn />
      <UpgradeHost />
      <main>
        {error && <ErrorBox error={error} onRetry={() => setError(null)} />}
        {loadingPlay && <div class="overlay" role="status" aria-label="Getting your questions"><SkeletonFor shape="list" /></div>}
        {locked && (tab === 'home' || tab === 'practice') && <ComingSoon me={me} profile={profile} go={go} />}
        {!locked && tab === 'home' && renewSoon && <RenewalNotice me={me} />}
        {!locked && tab === 'home' && <Home uid={uid} me={me} profile={profile} stats={stats} subject={subject} resumable={resumable} home={home} onStart={start} onResume={resume} go={go} view={sub || null} refreshMe={refreshMe} />}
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
        {tab === 'arena' && (sub.startsWith('live') ? <ArenaScreen {...shared} subpage={sub} /> : <ArenaHomeScreen {...shared} subpage={sub} />)}
        {(tab === 'duel' || tab === 'duelplay') && <DuelScreen kind={tab === 'duelplay' ? 'play' : 'link'} id={sub} go={go} />}
        {tab === 'warmup' && <WarmupScreen subjects={subjects.map((x) => x.code)} onClose={() => go('practice/drills')} />}
        {tab === 'store' && <Store me={me} refreshMe={refreshMe} />}
        {tab === 'earn' && <Earn go={go} />}
        {tab === 'focus' && <FocusScreen subject={subject} onClose={() => (history.length > 1 ? history.back() : go('home'))} />}
        {tab === 'help' && <Help subpage={sub} go={go} uid={uid} profile={profile} subject={subject} />}
        {tab === 'admin' && <Admin me={me} />}
        {['terms', 'privacy', 'refunds', 'contact'].includes(tab) && <Legal page={tab} onBack={() => go('me')} />}
      </main>
      <TabBar tab={tabFor} go={go} isAdmin={!!me?.is_admin} streak={profile?.streak} credits={me?.credits ?? 0} dot={dot}
        who={profile ? { name: String(profile.display_name || 'Student').split(' ')[0] } : null} onSwitch={() => setSwitcher(true)} onSignOut={() => signOutClean(sb)} />
      {switcher && <SwitchSheet uid={uid} onClose={() => setSwitcher(false)} />}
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
startUpdates();
whenIdle(apkNotice, 6000);
