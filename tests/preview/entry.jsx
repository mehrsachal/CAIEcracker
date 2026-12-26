// Layout preview with made-up data (no Supabase), used to check phone, tablet and desktop layouts.
// Routes: #home #home-new #home-done #practice #practice/papers #friends #me #me/progress #store #admin #player #signin #help #help/new #help/c/c-1 #help/c/c-2
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import '../../src/styles.css';
import '../../src/shell.css';
import { Home } from '../../src/screens/Home.jsx';
import { Practice } from '../../src/screens/Practice.jsx';
import { Admin } from '../../src/screens/Admin.jsx';
import { Store } from '../../src/screens/Store.jsx';
import { Auth } from '../../src/screens/Auth.jsx';
import { Player, Results } from '../../src/screens/Player.jsx';
import { ArenaHome } from '../../src/screens/ArenaHome.jsx';
import { Focus } from '../../src/screens/Focus.jsx';
import { Ribbon, TabBar } from '../../src/shell/Shell.jsx';
import { FriendsScreen, MeScreen, ProgressScreen } from '../../src/shell/slots.jsx';
import { Q } from '../smoke/fixtures2.js';
import { Help } from '../../src/screens/Help.jsx';
import * as SF from '../smoke/support-fixtures.js';
import { rpcMocks, sb } from '../smoke/mock-api.js';

const duel = (o) => ({ id: 'd', subject_code: '9702', kind: 'link', max_players: 2, status: 'active', done: false, players: 2, opponent: { name: 'ayesha_k' }, ...o });
const tipCfg = JSON.parse(CFG); // eslint-disable-line no-undef
Object.assign(rpcMocks, { app_tip_sync: () => ({ ok: true }), app_tips: () => ({ on: true, v: 1, config: { ...tipCfg, limits: { ...tipCfg.limits, quiet_from: 24, quiet_to: 0 } }, weights: {}, state: {},
    facts: { uid: 'x', account_days: 5, sets: 5, study_days: 3, away: 0, friends: 0, school_set: false, exam_set: false, exam_days: null, set_done_today: true, last_set_pct: 80, busy: false, tips_off: false, slot_used_today: false, under16: false, exam_today: false, held: false, streak: 0 } }),
  app_quests: () => ({ reward: 2, claimed: false, quests: [{ label: 'Answer 10 questions', icon: 'target', progress: 10, target: 10, done: true }, { label: 'Practise for 15 minutes', icon: 'clock', progress: 12, target: 15 }, { label: 'Fix 3 mistakes', icon: 'review', progress: 1, target: 3 }] }),
  app_arena_counts: () => ({ enabled: true, counts: { 9702: { waiting: 3 } } }), app_my_duels: () => [duel({ id: 'a' }), duel({ id: 'b', done: true }), duel({ id: 'c', done: true, status: 'finished', result: 'win', score: 9, opponent: { name: 'zainr', score: 7 } })],
  app_duel_invites: () => [{ from: 'hamza', subject_code: '9702', n: 10, code: 'ABC23456', max_players: 2 }], app_boss: () => [{ subject_code: '9702', solved_pct: 18, tried: 240, reward: 5, mine: null }],
  app_challenges: () => [{ id: 1, title: '100 questions this month', description: 'Any subject', progress: 40, target: 100, state: 'running', days_left: 5, reward: 5 }],
 app_support_home: () => SF.home, app_support_get: ({ p_conv }) => (p_conv === 'c-2' ? SF.safe : SF.chat), app_support_person: () => SF.waiting, app_support_close: () => ({ ...SF.chat, status: 'closed' }), app_support_unread: () => 1,
  admin_support_counts: () => SF.counts, admin_support_inbox: () => SF.inbox, admin_support_open: () => SF.kase, admin_support_act: () => SF.kase, admin_support_config: () => SF.config, admin_support_save: () => SF.config, admin_support_log: () => SF.log, admin_support_verify: () => ({ ok: true, lines: 12 }) });
sb.functions = { ...sb.functions, invoke: async (n) => ({ data: n === 'support' ? { action: 'done', view: SF.chat } : { url: '#' }, error: null }) };

const SUBS = [{ code: '9702', name: 'Physics', short: 'Physics', level: 'A' }, { code: '9701', name: 'Chemistry', short: 'Chemistry', level: 'A' }];
const me = { is_admin: true, credits: 5, settings: { ai_enabled: true, ai_ready: true, ai_cost_small: 1, ai_cost_large: 2, ai_large_marks: 5, stripe_ready: true } };
const topics = [
  { id: 45, subject_code: '9702', code: '1', parent_id: null, title: 'Physical quantities and units', level: 'AS' },
  { id: 47, subject_code: '9702', code: '1.2', parent_id: 45, title: 'SI units', level: 'AS' },
  { id: 48, subject_code: '9702', code: '1.3', parent_id: 45, title: 'Errors and uncertainties', level: 'AS' },
  { id: 50, subject_code: '9702', code: '2', parent_id: null, title: 'Kinematics', level: 'AS' },
  { id: 51, subject_code: '9702', code: '2.1', parent_id: 50, title: 'Equations of motion', level: 'AS' },
  { id: 60, subject_code: '9702', code: '12', parent_id: null, title: 'Motion in a circle', level: 'A2' },
  { id: 61, subject_code: '9702', code: '12.1', parent_id: 60, title: 'Kinematics of uniform circular motion', level: 'A2' },
];
const ready = [{ subject_code: '9702', topic_id: 47, unit_id: 45, difficulty: 2, component: 2, is_mcq: false, n: 13 }, { subject_code: '9702', topic_id: 51, unit_id: 50, difficulty: 3, component: 1, is_mcq: true, n: 9 }];
const stats = { totals: {}, by_subject: [{ subject_code: '9702', questions: 24, accuracy: 55 }],
  by_topic: [
    { subject_code: '9702', unit_id: 45, topic_id: 47, topic_title: 'SI units', attempts: 12, marks: 11, max: 12, accuracy: 92, open_mistakes: 0 },
    { subject_code: '9702', unit_id: 45, topic_id: 48, topic_title: 'Errors and uncertainties', attempts: 6, marks: 3, max: 6, accuracy: 50, open_mistakes: 1 },
    { subject_code: '9702', unit_id: 50, topic_id: 51, topic_title: 'Equations of motion', attempts: 6, marks: 1, max: 9, accuracy: 11, open_mistakes: 3 },
  ], by_difficulty: [], by_type: [], daily: [], recent: [] };
const profile = { display_name: 'Sachal', streak: 6, daily_goal_min: 20, level: 'A', subjects: ['9702', '9701', '9709'], onboarded_at: '2026-12-01' };
const homeFull = { today_minutes: 12, goal_minutes: 20, set_preview: { minutes: 8, subjects: ['9702', '9701'] },
  nudge: { id: 'n', kind: 'exam', text: '30 days to Physics Paper 2.', action: 'See plan', route: 'home' },
  countdown: { days: 142, subject: 'Physics', paper: 2, date: '2027-05-12' }, next_badge: { id: 'week', name: 'Week warrior', progress: 5, target: 7, unit: 'days' },
  progress_days: Array.from({ length: 35 }, (_, i) => ({ day: new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10), minutes: (i * 7) % 26 })) };

function App() {
  const read = () => (location.hash || '#home').slice(1);
  const [route, setRoute] = useState(read);
  useEffect(() => { const f = () => setRoute(read()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const go = (r) => { location.hash = r; };
  const start = async () => { go('player'); return null; };
  if (route === 'player') return <Player cfg={{ mode: 'lesson', subject: '9702', title: 'SI units' }} questions={Q} me={me} onExit={() => go('home')} onFinished={() => go('home')} onCredits={() => {}} />;
  if (route === 'exam') return <Player cfg={{ mode: 'paper', subject: '9702', title: 'Paper 1', durationMin: 60 }} questions={Q} me={me} onExit={() => go('home')} onFinished={() => go('home')} onCredits={() => {}} />;
  if (route === 'result') return <Results me={me} onCredits={() => {}} onDone={() => go('home')} onRetry={() => {}} onNext={() => {}} data={{ cfg: { mode: 'lesson', subject: '9702', title: 'SI units' }, questions: Q, streakBefore: 5, extras: {},
    res: { marks_awarded: 6, marks_max: 8, sent: Q.length, saved: Q.length, profile: { streak: 6 }, lines: [{ kind: 'badge', text: 'Three in a row earned. Practised 3 days running' }] }, attempts: Q.map((q, k) => ({ past_question_id: q.past_question_id, marks_awarded: k % 2 ? 0 : q.marks || 1, time_ms: 21000, answer: { option: 'A' } })) }} />;
  if (route === 'focus') return <Focus subject="9702" onClose={() => go('home')} />;
  if (route === 'signin') return <Auth />;
  const [tab, ...rest] = route.split('/');
  const sub = rest.join('/');
  const t = tab.startsWith('home') ? 'home' : tab;
  const shared = { user: { email: 'student@example.com' }, me, profile, setProfile() {}, stats, topics, ready, subject: '9702', setSubject() {}, go, onStart: start, refreshMe() {} };
  return (
    <div class="app">
      <Ribbon streak={profile.streak} credits={me.credits} subject="9702" subjects={SUBS} setSubject={() => {}} go={go} />
      <main>
        {tab === 'home' && <Home uid="p1" me={me} profile={profile} stats={stats} subject="9702" home={homeFull} onStart={start} onResume={() => go('player')} go={go} />}
        {tab === 'home-new' && <Home me={me} profile={{ ...profile, onboarded_at: new Date().toISOString() }} stats={{ ...stats, by_topic: [] }} subject="9702" home={null} onStart={start} onResume={() => {}} go={go} />}
        {tab === 'home-done' && <Home me={me} profile={profile} stats={stats} subject="9702" home={{ ...homeFull, today_minutes: 24, nudge: null }} onStart={start} onResume={() => {}} go={go} />}
        {tab === 'practice' && <Practice subject="9702" setSubject={() => {}} onAddSubject={() => {}} topics={topics} ready={ready} stats={stats} profile={profile} me={me} view={sub || 'topics'}
          onStart={start} onStartPaper={() => go('player')} onResume={() => {}} go={go} wide={matchMedia('(min-width: 1024px)').matches} />}
        {tab === 'arena' && <ArenaHome subject="9702" go={go} subpage={sub} />}
        {tab === 'friends' && <FriendsScreen {...shared} subpage={sub} />}
        {tab === 'me' && sub === 'progress' && <div class="screen"><ProgressScreen subject="9702" stats={stats} topics={topics} ready={ready} profile={profile} onStart={start} /></div>}
        {tab === 'me' && sub !== 'progress' && <MeScreen {...shared} subpage={sub} />}
        {tab === 'store' && <Store me={me} refreshMe={() => {}} />}
        {tab === 'help' && <Help subpage={sub} go={go} uid="p1" profile={profile} subject="9702" />}
        {tab === 'admin' && <Admin me={me} />}
      </main>
      <TabBar who={{ name: 'Sachal' }} onSwitch={() => {}} onSignOut={() => {}} dot={{ me: 1, admin: 1 }} tab={t === 'store' || t === 'help' ? 'me' : t} go={go} isAdmin streak={profile.streak} credits={me.credits} />
    </div>
  );
}
render(<App />, document.getElementById('app'));
