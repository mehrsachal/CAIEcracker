// App frame (design spec 11): a top bar with the subject switcher, streak, credits and Help on every screen outside a
// quiz; five icon tabs at the bottom with the Arena as a raised centre button; the desktop sidebar keeps the labels.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';
import { SubjectTile } from '../kit.jsx';
import { subjectMeta } from '../api.js';

// The two sheets load on first tap, so they add nothing to the first download.
let sheetsMod = null;
const loadSheets = () => (sheetsMod ? Promise.resolve(sheetsMod) : import('./TopSheets.jsx').then((m) => { sheetsMod = m; return m; }));

export const TABS = [
  { id: 'home', label: 'Learn', icon: 'home' },
  { id: 'practice', label: 'Practice', icon: 'practice' },
  { id: 'arena', label: 'Compete', icon: 'swords', centre: true },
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
      <a class="rib-stat credits" href="#/store" aria-label={`${credits ?? 0} credits. Open Credits`}>
        <Icon name="coin" size={20} /><span class="num">{credits ?? 0}</span>
      </a>
    </>
  );
}

export function Ribbon({ streak, credits, subject, subjects, setSubject, onAddSubject, go }) {
  const [sheet, setSheetState] = useState(null);
  const [mod, setMod] = useState(sheetsMod);
  const setSheet = (v) => { if (v && !mod) loadSheets().then((m) => { setMod(m); setSheetState(v); }).catch(() => {}); else setSheetState(v); };
  const meta = subject ? subjectMeta(subject) : null;
  // Keys (spec 11 section 16): ? opens the shortcuts; G then L, P, C, F or M goes to a tab. Ignored while typing.
  useEffect(() => {
    let g = 0;
    const onKey = (e) => {
      const t = e.target; if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === '?') { e.preventDefault(); setSheet('keys'); return; }
      const k = e.key.toLowerCase();
      if (k === 'g') { g = Date.now(); return; }
      if (g && Date.now() - g < 1200) {
        const to = { l: 'home', p: 'practice', c: 'arena', f: 'friends', m: 'me' }[k];
        g = 0; if (to) { e.preventDefault(); go(to); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <header class="cc-ribbon">
      <a class="logo desk-only" href="#/home" aria-label="CAIE Cracker home"><img src="./icon.svg" alt="" width="28" height="28" /></a>
      {meta && subjects?.length > 0 ? (
        <button class="subj-switch" data-feature="top.subject" onClick={() => setSheet('subj')} aria-label={`Subject: ${meta.name}. Change subject`}>
          <SubjectTile subject={meta} size={26} /><span class="subj-name">{meta.short}{meta.level === 'O' ? ' O' : ' A'}</span><Icon name="down" size={16} />
        </button>
      ) : <a class="logo mob-only" href="#/home" aria-label="CAIE Cracker home"><img src="./icon.svg" alt="" width="28" height="28" /></a>}
      <div class="rib-stats"><Stats streak={streak} credits={credits} />
        <button class="help-btn kbd-btn" onClick={() => setSheet('keys')} aria-label="Keyboard shortcuts"><Icon name="key" size={20} /></button>
        <button class="help-btn" data-feature="top.help" onClick={() => setSheet('help')} aria-label="Help"><Icon name="lifebuoy" size={20} /></button>
      </div>
      {mod && <mod.SubjectSheet open={sheet === 'subj'} onClose={() => setSheet(null)} subject={subject} subjects={subjects} setSubject={setSubject} onAddSubject={onAddSubject} />}
      {mod && <mod.HelpSheet open={sheet === 'help'} onClose={() => setSheet(null)} go={go} />}
      {mod && <mod.KeysSheet open={sheet === 'keys'} onClose={() => setSheet(null)} />}
    </header>
  );
}

export function TabBar({ tab, go, isAdmin, streak, credits, dot = null, who = null, onSwitch = null, onSignOut = null }) {
  // dot: { me, admin, friends }: new support replies, unseen urgent cases for an admin, friend requests waiting.
  const n = { me: (dot?.me || 0) + (dot?.admin || 0), admin: dot?.admin || 0, friends: dot?.friends || 0 };
  return (
    <nav class="tabs" aria-label="Main">
      <div class="side-brand"><img src="./icon.svg" alt="" width="34" height="34" /><b>CAIE Cracker</b></div>
      {TABS.map((t) => (
        <button class={`tab ${t.centre ? 'centre' : ''} ${tab === t.id ? 'on' : ''}`} onClick={() => go(t.id)} aria-current={tab === t.id ? 'page' : undefined}
          aria-label={`${t.label}${n[t.id] ? (t.id === 'friends' ? `, ${n[t.id]} new` : ', something new') : ''}`}>
          <span class="tab-icon"><Icon name={t.icon} />{t.id === 'friends' && n.friends > 0 ? <span class="dotn" aria-hidden="true">{n.friends > 9 ? '9+' : n.friends}</span> : n[t.id] ? <span class="dot1" aria-hidden="true" /> : null}</span>
          <span class="tab-label">{t.label}</span>
        </button>
      ))}
      {isAdmin && <button class={`tab side-only ${tab === 'admin' ? 'on' : ''}`} onClick={() => go('admin')} aria-label="Admin"><span class="tab-icon"><Icon name="admin" />{n.admin ? <span class="dot1" aria-hidden="true" /> : null}</span><span class="tab-label">Admin</span></button>}
      <div class="side-foot"><Stats streak={streak} credits={credits} /></div>
      {who && <div class="side-account">
        <span class="sa-av" aria-hidden="true">{(who.name || '?').slice(0, 1).toUpperCase()}</span>
        <div class="sa-text"><b>{who.name}</b><button type="button" class="link small" onClick={onSwitch}>Not you? Switch</button></div>
        <button type="button" class="sa-out" aria-label="Sign out" onClick={onSignOut}><Icon name="logout" size={20} /></button>
      </div>}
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
  compete: 'arena', school: 'friends/school', u: 'friends/u', f: 'friends/f',
};
const EXTRA = ['focus', 'store', 'earn', 'admin', 'duel', 'duelplay', 'warmup', 'terms', 'privacy', 'refunds', 'contact', 'help'];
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
