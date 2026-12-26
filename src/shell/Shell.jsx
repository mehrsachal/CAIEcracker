// App frame: top ribbon (logo, streak, credits), four tabs (Home, Practice, Friends, Me), and the
// desktop sidebar where the ribbon items sit at the foot.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';

export const TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'practice', label: 'Practice', icon: 'practice' },
  { id: 'friends', label: 'Friends', icon: 'friends' },
  { id: 'me', label: 'Me', icon: 'me' },
];

function Stats({ streak, credits }) {
  const s = Number(streak || 0);
  return (
    <>
      <span class="rib-stat" title="Day streak" aria-label={`${s} day streak`}>
        <Icon name="flame" size={20} class={`flame ${s > 0 ? 'lit' : ''}`} /><span class="num">{s}</span>
      </span>
      <a class="rib-stat credits" href="#/store" aria-label={`${credits ?? 0} credits. Open the Store`}>
        <Icon name="coin" size={20} /><span class="num">{credits ?? 0}</span>
      </a>
    </>
  );
}

export function Ribbon({ streak, credits }) {
  return (
    <header class="cc-ribbon">
      <a class="logo" href="#/home" aria-label="CAIE Cracker home"><img src="./icon.svg" alt="" width="28" height="28" /></a>
      <div class="rib-stats"><Stats streak={streak} credits={credits} /></div>
    </header>
  );
}

export function TabBar({ tab, go, isAdmin, streak, credits, dot = null }) {
  // dot: { me, admin }: new support replies for the student, unseen urgent cases for an admin.
  const n = { me: (dot?.me || 0) + (dot?.admin || 0), admin: dot?.admin || 0 };
  return (
    <nav class="tabs" aria-label="Main">
      <div class="side-brand"><img src="./icon.svg" alt="" width="34" height="34" /><b>CAIE Cracker</b></div>
      {TABS.map((t) => (
        <button class={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => go(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
          <span class={`tab-icon ${n[t.id] ? 'has-dot' : ''}`}><Icon name={t.icon} /></span><span>{t.label}{n[t.id] ? <span class="sr-only">, something new</span> : null}</span>
        </button>
      ))}
      {isAdmin && <button class={`tab side-only ${tab === 'admin' ? 'on' : ''}`} onClick={() => go('admin')}><span class={`tab-icon ${n.admin ? 'has-dot' : ''}`}><Icon name="admin" /></span><span>Admin</span></button>}
      <div class="side-foot"><Stats streak={streak} credits={credits} /></div>
    </nav>
  );
}

export function OfflineBar() {
  const [off, setOff] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOff(false); const offf = () => setOff(true);
    window.addEventListener('online', on); window.addEventListener('offline', offf);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', offf); };
  }, []);
  return off ? <div class="offline-bar" role="status">You're offline. Questions you opened recently still work.</div> : null;
}

// Hash routes: #/tab or #/tab/sub. Old routes from the five-tab app redirect to their new home.
// Feature screens' own routes land inside the four tabs (a query such as ?code= or ?subject= is kept).
export const REDIRECTS = {
  learn: 'practice', papers: 'practice/papers', progress: 'me/progress', profile: 'me', dashboard: 'home',
  settings: 'me/settings', classes: 'me/classes', teacher: 'me/teacher', drills: 'practice/drills',
  compete: 'friends/compete', school: 'friends/school', u: 'friends/u',
};
const EXTRA = ['store', 'earn', 'admin', 'arena', 'duel', 'duelplay', 'warmup', 'terms', 'privacy', 'refunds', 'contact', 'help'];
export function parseRoute(hash) {
  const full = String(hash || '').replace(/^#\/?/, '');
  const query = full.includes('?') ? full.slice(full.indexOf('?')) : '';
  const raw = full.split('?')[0] || 'home';
  const [first, ...rest] = raw.split('/');
  if (REDIRECTS[first]) return { redirect: REDIRECTS[first] + (rest.length ? `/${rest.join('/')}` : '') + query };
  const known = TABS.some((t) => t.id === first) || EXTRA.includes(first);
  if (!known) return { tab: 'home', sub: '', route: 'home' };
  return { tab: first, sub: rest.join('/'), route: raw };
}

export function useRoute() {
  const read = () => {
    const r = parseRoute(window.location.hash);
    if (r.redirect) { try { history.replaceState(history.state, '', `#/${r.redirect}`); } catch (_) { /* ignore */ } return parseRoute(`#/${r.redirect}`); }
    return r;
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const f = () => setRoute(read());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const go = (r) => { if (window.location.hash !== `#/${r}`) window.location.hash = `/${r}`; window.scrollTo(0, 0); };
  return [route, go];
}
