// Screen size class (design spec 11 section 16): 'phone' under 700 px, 'tablet' 700 to 1023, 'laptop' 1024 and up.
// One codebase: screens use this only to show two panes side by side where the spec asks; the rest is CSS.
import { useEffect, useState } from 'preact/hooks';

const q = (w) => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(`(min-width: ${w}px)`) : null);
export function layoutNow() {
  const l = q(1024); const t = q(700);
  return l?.matches ? 'laptop' : t?.matches ? 'tablet' : 'phone';
}
export function useLayout() {
  const [v, setV] = useState(layoutNow);
  useEffect(() => {
    const ms = [q(1024), q(700)].filter(Boolean);
    const f = () => setV(layoutNow());
    ms.forEach((m) => (m.addEventListener ? m.addEventListener('change', f) : m.addListener(f)));
    return () => ms.forEach((m) => (m.removeEventListener ? m.removeEventListener('change', f) : m.removeListener(f)));
  }, []);
  return v;
}
