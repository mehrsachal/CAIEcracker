// Layout preview with made-up data (no Supabase), used to check phone, tablet and desktop layouts.
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import '../../src/styles.css';
import { Dashboard } from '../../src/screens/Dashboard.jsx';
import { Admin } from '../../src/screens/Admin.jsx';
import { Player } from '../../src/screens/Player.jsx';
import { TopBar, Learn } from '../../src/screens/Learn.jsx';
import { Q } from '../smoke/fixtures2.js';

const me = { is_admin: true, credits: 5, settings: { ai_enabled: true, ai_ready: true, ai_cost_small: 1, ai_cost_large: 2, ai_large_marks: 5 } };
const topics = [{ id: 45, subject_code: '9702', code: '1', parent_id: null, title: 'Units', level: 'AS' }, { id: 47, subject_code: '9702', code: '1.2', parent_id: 45, title: 'SI units', level: 'AS' }, { id: 50, subject_code: '9702', code: '2', parent_id: null, title: 'Kinematics', level: 'AS' }];
const ready = [{ subject_code: '9702', topic_id: 47, unit_id: 45, difficulty: 2, component: 2, is_mcq: false, n: 3 }];
const stats = { totals: {}, by_subject: [{ subject_code: '9702', questions: 4, accuracy: 33 }], by_topic: [{ subject_code: '9702', unit_id: 45, topic_id: 47, topic_code: '1.2', topic_title: 'SI units', unit_title: 'Units', attempts: 4, marks: 2, max: 6, accuracy: 33, open_mistakes: 2 }], by_difficulty: [], by_type: [], daily: [], recent: [] };
const profile = { display_name: 'Sachal', streak: 2, xp: 40, daily_goal_xp: 30, level: 'A', subjects: ['9702', '9701', '9709'] };
const TABS = [{ id: 'home', icon: '🏠', label: 'Home' }, { id: 'learn', icon: '📚', label: 'Learn' }, { id: 'papers', icon: '📄', label: 'Papers' }, { id: 'progress', icon: '📊', label: 'Progress' }, { id: 'profile', icon: '👤', label: 'Profile' }];

function App() {
  const first = new URLSearchParams(location.search).get('s') || (location.hash || '#home').slice(1);
  const [route, setRoute] = useState(first);
  useEffect(() => { const f = () => setRoute((location.hash || '#home').slice(1)); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const go = (r) => { location.hash = r; setRoute(r); };
  if (route === 'player') return <Player cfg={{ mode: 'lesson', subject: '9702', title: 'SI units' }} questions={Q} me={me} onExit={() => go('home')} onFinished={() => go('home')} onCredits={() => {}} />;
  return (
    <div class="app">
      {route === 'learn' && <TopBar subject="9702" setSubject={() => {}} profile={profile} stats={stats} onAddSubject={() => {}} />}
      <main>
        {route === 'home' && <Dashboard me={me} profile={profile} stats={stats} ready={ready} topics={topics} onStart={() => go('player')} setSubject={() => {}} openSubject={() => go('learn')} />}
        {route === 'learn' && <Learn subject="9702" topics={topics} ready={ready} stats={stats} profile={profile} onStart={() => go('player')} go={go} />}
        {route === 'admin' && <Admin me={me} />}
      </main>
      <nav class="tabs">
        <div class="side-brand"><img src="../icon.svg" alt="" width="34" height="34" /><b>CAIE Cracker</b></div>
        {TABS.map((t) => <button class={`tab ${route === t.id ? 'on' : ''}`} onClick={() => go(t.id)}><span class="tab-icon">{t.icon}</span><span>{t.label}</span></button>)}
        <button class={`tab side-only ${route === 'admin' ? 'on' : ''}`} onClick={() => go('admin')}><span class="tab-icon">🛠️</span><span>Admin</span></button>
      </nav>
    </div>
  );
}
render(<App />, document.getElementById('app'));
