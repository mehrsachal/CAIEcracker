// Loads an engine component on first use, showing a fixed-height placeholder meanwhile (no layout jump).
import { useState } from 'preact/hooks';

export function lazyPart(loader, name, minHeight = 0) {
  let Comp = null;
  let p = null;
  let failed = false;
  return function LazyPart(props) {
    const [, force] = useState(0);
    if (Comp) return <Comp {...props} />;
    if (failed) return null;
    if (!p) p = loader().then((m) => { Comp = m[name]; }).catch(() => { failed = true; });
    p.then(() => force((n) => n + 1));
    return <div class="eng-placeholder" style={{ minHeight: `${minHeight}px` }} aria-busy="true" />;
  };
}

export const MeEngine = lazyPart(() => import('./me.jsx'), 'MeEngine', 400);
export const ProgressGridCard = lazyPart(() => import('./me.jsx'), 'ProgressGridCard', 160);
export const ResultLines = lazyPart(() => import('./result.jsx'), 'ResultLines', 120);
export const Setup = lazyPart(() => import('./setup.jsx'), 'Setup', 400);
export const Warmup = lazyPart(() => import('./warmup.jsx'), 'Warmup', 300);
export const ParentReportPage = lazyPart(() => import('./parent.jsx'), 'ParentReportPage', 300);
export const AdminEngine = lazyPart(() => import('./admin.jsx'), 'AdminEngine', 300);
export const StudyPlanSheet = lazyPart(() => import('./me.jsx'), 'StudyPlanSheet', 0);
