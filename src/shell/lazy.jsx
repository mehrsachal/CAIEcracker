// Lazy screens: the code loads on first visit. While it loads the screen shows a skeleton in the shape of
// what is coming (never a blank page or a spinner); if it can't load, a plain error with Try again.
import { useState } from 'preact/hooks';
import { ErrorBox, Skeleton } from '../kit.jsx';

const RELOAD_FLAG = 'cc.chunk-reload';

export function SkeletonFor({ shape = 'list' }) {
  if (shape === 'none') return null;
  if (shape === 'home') return <div class="screen"><Skeleton ring lines={2} button /><Skeleton lines={3} class="plain" /></div>;
  if (shape === 'grid') return <div class="screen"><Skeleton lines={2} class="plain" /><div class="skel plain"><div class="cells">{Array.from({ length: 24 }, () => <i class="cell skel-cell" />)}</div></div></div>;
  return <div class="screen"><Skeleton lines={3} class="plain" /><Skeleton lines={2} class="plain" /><Skeleton lines={2} class="plain" /></div>;
}

// loader: () => import('./x.jsx'); name: the export to use; shape: which skeleton to show while loading.
export function lazyScreen(loader, name, shape = 'list') {
  let Comp = null;
  let failed = null;
  let p = null;
  const load = () => {
    if (!p) {
      p = loader().then((m) => {
        Comp = m[name];
        if (!Comp) throw new Error(`Missing screen ${name}`);
        try { sessionStorage.removeItem(RELOAD_FLAG); } catch (_) { /* ignore */ }
      }).catch((e) => {
        // After a new version is published, an open tab can ask for a file that no longer exists. Reload once.
        let tried = false;
        try { tried = sessionStorage.getItem(RELOAD_FLAG) === '1'; sessionStorage.setItem(RELOAD_FLAG, '1'); } catch (_) { tried = true; }
        if (!tried && typeof location !== 'undefined' && /Failed to fetch|dynamically imported|Importing a module/i.test(String(e?.message || e))) { location.reload(); return new Promise(() => {}); }
        failed = e;
        p = null; // allow Try again
      });
    }
    return p;
  };
  function LazyScreen(props) {
    const [, force] = useState(0);
    if (Comp) return <Comp {...props} />;
    if (failed) {
      return (
        <div class="screen lazy-err">
          <ErrorBox error={new Error('This page could not load.')} still="The rest of the app still works."
            onRetry={() => { failed = null; try { sessionStorage.removeItem(RELOAD_FLAG); } catch (_) { /* ignore */ } load().then(() => force((n) => n + 1)); force((n) => n + 1); }} />
        </div>
      );
    }
    load().then(() => force((n) => n + 1));
    return <SkeletonFor shape={props.skeleton || shape} />;
  }
  LazyScreen.preload = () => load();
  return LazyScreen;
}

// Warm a few screens once the browser is idle after the first paint.
export function whenIdle(fn, timeout = 2500) {
  if (typeof window === 'undefined') return;
  if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 1200);
}
