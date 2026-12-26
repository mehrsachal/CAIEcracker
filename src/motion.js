// Small motion and haptics (ledger 85; Sachal: "Add slight animations/haptic feedback on things like feed reactions etc.
// These little things matter"). One helper for every screen: CSS transforms only, 150 to 300 ms, never in the way of a
// tap. Vibration uses navigator.vibrate where the browser has it (Android browsers and the Android app); iPhone Safari
// has no web vibration, so there it is motion alone. Switches: Settings › App (Animations, Vibration); the phone's
// reduced-motion setting turns motion off; no vibration while a paper, mock or focus timer runs.
const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v === '1'; } catch (_) { return d; } };
export const motionOn = () => get('cc.motion', true) && !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
export const vibrationOn = () => get('cc.vibrate', true);
export const canVibrate = () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
export function setMotion(on) { try { localStorage.setItem('cc.motion', on ? '1' : '0'); } catch (_) { /* private mode */ } document.documentElement.dataset.motion = on ? 'on' : 'off'; }
export function setVibration(on) { try { localStorage.setItem('cc.vibrate', on ? '1' : '0'); } catch (_) { /* private mode */ } }

let quiet = false; // set during papers, mocks and the focus timer
export function setQuiet(on) { quiet = !!on; }

const PATTERNS = { tap: 8, right: [12], wrong: [6, 40, 6], win: [12, 60, 18], done: [20, 80, 20] };
export function haptic(kind = 'tap') {
  if (quiet || !vibrationOn() || !canVibrate()) return;
  try { navigator.vibrate(PATTERNS[kind] || 8); } catch (_) { /* not allowed */ }
}

// Adds a one-shot animation class (pop, bounce, shake, shine, slide-up) and removes it when done.
export function animate(el, name = 'pop') {
  if (!el || !motionOn()) return;
  el.classList.remove(`mo-${name}`);
  void el.offsetWidth; // restart if it is already running
  el.classList.add(`mo-${name}`);
  setTimeout(() => el.classList.remove(`mo-${name}`), 420);
}

// Kudos: the button pops and a few small dots burst from it.
export function burst(el) {
  if (!el || !motionOn()) return;
  animate(el, 'pop');
  const host = document.createElement('span');
  host.className = 'mo-burst';
  host.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 6; i += 1) { const d = document.createElement('i'); d.style.setProperty('--a', `${i * 60}deg`); host.appendChild(d); }
  el.appendChild(host);
  setTimeout(() => host.remove(), 450);
}
