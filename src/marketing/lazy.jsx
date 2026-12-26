// Thin stand-ins so the banner code loads after the page is idle and stays out of the first download.
import { useEffect, useState } from 'preact/hooks';

let mod = null; let loading = null;
function load() {
  if (!loading) {
    loading = new Promise((res) => {
      const go = () => import('./banners.jsx').then((m) => { mod = m; res(m); }).catch(() => res(null));
      if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 1500);
    });
  }
  return loading;
}
function lazy(name) {
  return function Lazy(props) {
    const [, force] = useState(0);
    useEffect(() => { if (!mod) load().then(() => force((n) => n + 1)); }, []);
    const C = mod && mod[name];
    return C ? <C {...props} /> : null;
  };
}
export const MarketingHost = lazy('MarketingHost');
export const MkHomeCard = lazy('MkHomeCard');
export const AndroidRow = lazy('AndroidRow');

// Read before the banner code arrives: the last answer is kept on this device.
export function examTimerOn() {
  if (mod) return mod.examTimerOn();
  try { return localStorage.getItem('cc.mk.timer') !== 'off'; } catch (_) { return true; }
}

const PAGES = ['landing', 'home', 'practice', 'friends', 'me', 'store'];
export function pageFor(hash, signedIn) {
  if (!signedIn) return 'landing';
  const tab = String(hash || '').replace(/^#\/?/, '').split(/[/?]/)[0] || 'home';
  return PAGES.includes(tab) ? tab : null;
}
