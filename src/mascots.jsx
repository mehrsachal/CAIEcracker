// Clip (the Arena's host) and Rubi (Help's eraser): our own originals, drawn inline (design spec 11, section 10).
// Nib lives in kit.jsx. Mascots are decoration: the words beside them say the same thing, so they're aria-hidden.
const INK = '#1B2145';
const CLIP = `<path d="M33 34v46a9 9 0 0 0 18 0V24a14 14 0 0 0-28 0v52" stroke="#9FC2FF" stroke-width="7" fill="none" stroke-linecap="round"/><rect x="18" y="16" width="38" height="7" rx="3.5" fill="#D4213D"/><circle cx="31" cy="32" r="3.6" fill="#fff"/><circle cx="45" cy="32" r="3.6" fill="#fff"/><circle cx="31.8" cy="32.6" r="2" fill="${INK}"/><circle cx="45.8" cy="32.6" r="2" fill="${INK}"/><path d="M33 41q5 4 10 0" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M58 50l8-8M62 56l10-4" stroke="#FFC93C" stroke-width="3" stroke-linecap="round"/>`;
const RUBI = `<rect x="10" y="22" width="60" height="44" rx="12" fill="#FFB3C7"/><path d="M10 42h60v12a12 12 0 0 1-12 12H22a12 12 0 0 1-12-12Z" fill="#5B8DEF"/><circle cx="31" cy="33" r="3.6" fill="${INK}"/><circle cx="49" cy="33" r="3.6" fill="${INK}"/><circle cx="32.2" cy="31.8" r="1.2" fill="#fff"/><circle cx="50.2" cy="31.8" r="1.2" fill="#fff"/><path d="M34 48q6 6 12 0" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M62 10c-4-3-8 2-4 6l4 4 4-4c4-4 0-9-4-6Z" fill="#D4213D"/>`;

export function Clip({ size = 56, class: cls = '' }) {
  return <svg class={`mascot ${cls}`} viewBox="0 0 80 100" width={Math.round(size * 0.8)} height={size} aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: CLIP }} />;
}
export function Rubi({ size = 56, class: cls = '' }) {
  return <svg class={`mascot ${cls}`} viewBox="0 0 80 80" width={size} height={size} aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: RUBI }} />;
}
