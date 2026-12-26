// New versions reach an open app by themselves: it checks version.json now and then, and reloads only when the student
// is on a tab with nothing in progress (never in a quiz, drill, duel or form). Closed apps get the new version on opening.
// Also keeps the Android app's own version, so a prompt shows only when an old APK really must be replaced.
const CHECK_EVERY = 20 * 60e3;
const mine = typeof __CC_VERSION__ === 'undefined' ? 'local' : __CC_VERSION__;
let waiting = null;
let last = 0;

// True on the four main tabs with no question, dialog or typing on screen.
export function safeToReload(doc = document, hash = location.hash) {
  const tab = String(hash || '').replace(/^#\/?/, '').split(/[/?]/)[0] || 'home';
  if (!['home', 'practice', 'friends', 'me'].includes(tab)) return false;
  if (!doc.querySelector('.app main') || doc.querySelector('.boot-skel')) return false;
  if (doc.querySelector('.player, .drill-player, .duel-q, .arena-top, .overlay, dialog[open], [role="dialog"]')) return false;
  const a = doc.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return false;
  return ![...doc.querySelectorAll('main input:not([type=checkbox]):not([type=radio]), main textarea')].some((x) => x.value);
}

function apply() {
  if (!waiting || !safeToReload()) return;
  // Once per version: if the reload still gives the old files, wait for the next version instead of looping.
  try { if (sessionStorage.getItem('cc.updated') === waiting) return; sessionStorage.setItem('cc.updated', waiting); } catch (_) { return; }
  location.reload();
}

async function check() {
  if (Date.now() - last < CHECK_EVERY / 2 || document.visibilityState !== 'visible') return;
  last = Date.now();
  try {
    const r = await fetch('./version.json', { cache: 'no-store' });
    const { v } = r.ok ? await r.json() : {};
    if (typeof v === 'string' && /^[0-9a-z]{4,40}$/i.test(v) && v !== mine) { waiting = v; apply(); }
  } catch (_) { /* offline: next time */ }
}

export function startUpdates() {
  if (mine === 'local') return;
  last = Date.now();
  setInterval(check, CHECK_EVERY);
  document.addEventListener('visibilitychange', () => { check(); });
  window.addEventListener('hashchange', () => setTimeout(apply, 400));
}

// The Android app opens the site with ?apk=<its version number>.
export function rememberApk(search = location.search) {
  const m = /[?&]apk=(\d{1,9})\b/.exec(search || '');
  try { if (m) sessionStorage.setItem('cc.apk', m[1]); return Number(sessionStorage.getItem('cc.apk')) || 0; } catch (_) { return m ? Number(m[1]) : 0; }
}

// apk-info.json's min_version is raised only when an older app would stop working.
export const apkTooOld = (have, info) => have > 0 && Number.isInteger(info?.min_version) && have < info.min_version;

export async function apkNotice() {
  const have = rememberApk();
  if (!have) return;
  try {
    const r = await fetch('./app/apk-info.json', { cache: 'no-store' });
    const info = r.ok ? await r.json() : null;
    if (!apkTooOld(have, info) || document.getElementById('apk-old')) return;
    const p = document.createElement('p');
    p.id = 'apk-old'; p.className = 'apk-old'; p.setAttribute('role', 'status');
    const a = document.createElement('a');
    a.href = './app/caie-cracker.apk'; a.download = 'caie-cracker.apk'; a.textContent = 'Update the app';
    p.append('This version of the app is out of date. ', a);
    document.body.prepend(p);
  } catch (_) { /* offline */ }
}
