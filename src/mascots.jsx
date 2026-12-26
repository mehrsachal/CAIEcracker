// Edge (Compete's host, a sharpener), Rubi (Help's eraser) and Blot (the boss question's ink blot): our own originals, drawn inline (design spec 11, section 10).
// Nib lives in kit.jsx. Mascots are decoration: the words beside them say the same thing, so they're aria-hidden.
const INK = '#1B2145';
const EDGE = `<rect x="10" y="14" width="60" height="8" rx="4" fill="#D4213D"/><path d="M66 16l10-6M66 20l12 0" stroke="#D4213D" stroke-width="4" stroke-linecap="round"/><rect x="14" y="22" width="52" height="50" rx="10" fill="#2F7CF6"/><rect x="14" y="22" width="52" height="10" fill="#C9D3E6"/><circle cx="58" cy="27" r="2.5" fill="#8A95B0"/><circle cx="32" cy="46" r="3.8" fill="#fff"/><circle cx="48" cy="46" r="3.8" fill="#fff"/><circle cx="33" cy="46.6" r="2.1" fill="${INK}"/><circle cx="49" cy="46.6" r="2.1" fill="${INK}"/><path d="M27 40l8 2M53 40l-8 2" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M31 56q9 7 18 0" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="40" cy="66" r="3" fill="#1B2145" opacity=".5"/><path d="M14 52 4 46M66 52l10-6" stroke="#F4A259" stroke-width="5" stroke-linecap="round"/><circle cx="4" cy="46" r="4" fill="#F4A259"/><circle cx="76" cy="46" r="4" fill="#F4A259"/>`;
const BLOT = `<path d="M45 8c10 0 12 10 20 10s14 8 10 16c-3 6 8 12 3 20-4 7-12 4-16 11-4 8-10 12-17 12s-13-4-17-12c-4-7-12-4-16-11-5-8 6-14 3-20-4-8 2-16 10-16S35 8 45 8Z" fill="#2B1F5C"/><circle cx="18" cy="74" r="5" fill="#2B1F5C"/><circle cx="76" cy="16" r="4" fill="#2B1F5C"/><path d="M30 34l10 5M60 34l-10 5" stroke="#FFC93C" stroke-width="3.4" stroke-linecap="round"/><circle cx="35" cy="45" r="5" fill="#FFC93C"/><circle cx="55" cy="45" r="5" fill="#FFC93C"/><circle cx="36" cy="46" r="2.2" fill="#1B2145"/><circle cx="56" cy="46" r="2.2" fill="#1B2145"/><path d="M34 60q11-7 22 0" stroke="#FFC93C" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M39 58l2 4 2-4M47 58l2 4 2-4" fill="#fff"/>`;
const RUBI = `<rect x="10" y="22" width="60" height="44" rx="12" fill="#FFB3C7"/><path d="M10 42h60v12a12 12 0 0 1-12 12H22a12 12 0 0 1-12-12Z" fill="#5B8DEF"/><circle cx="31" cy="33" r="3.6" fill="${INK}"/><circle cx="49" cy="33" r="3.6" fill="${INK}"/><circle cx="32.2" cy="31.8" r="1.2" fill="#fff"/><circle cx="50.2" cy="31.8" r="1.2" fill="#fff"/><path d="M34 48q6 6 12 0" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M62 10c-4-3-8 2-4 6l4 4 4-4c4-4 0-9-4-6Z" fill="#D4213D"/>`;

export function Edge({ size = 56, class: cls = '' }) {
  return <svg class={`mascot ${cls}`} viewBox="0 0 80 90" width={size} height={size} aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: EDGE }} />;
}
export function Blot({ size = 56, class: cls = '' }) {
  return <svg class={`mascot ${cls}`} viewBox="0 0 90 90" width={size} height={size} aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: BLOT }} />;
}
export function Rubi({ size = 56, class: cls = '' }) {
  return <svg class={`mascot ${cls}`} viewBox="0 0 80 80" width={size} height={size} aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: RUBI }} />;
}
