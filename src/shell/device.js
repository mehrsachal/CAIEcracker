// Shared family computers (design spec 11 section 16). Many students only have a family laptop, so:
// - "This is a shared computer" at sign-in keeps the sign-in in this tab only (sessionStorage) and signs out after
//   30 minutes idle.
// - Sign-out clears that student's saved data on this device and lands on sign-in with nothing personal left in the
//   page or the back history.
// - "Who's studying?" lists students who signed in here: first name and avatar only, never email. Switching always
//   means signing in again; there is no silent switch.
const SHARED = 'cc.device.shared';
const STUDENTS = 'cc.device.students';
const ls = () => { try { return window.localStorage; } catch (_) { return null; } };
const ss = () => { try { return window.sessionStorage; } catch (_) { return null; } };

export const isShared = () => ls()?.getItem(SHARED) === '1';
export function setShared(on) { try { if (on) ls().setItem(SHARED, '1'); else ls().removeItem(SHARED); } catch (_) { /* private mode */ } }

// Supabase keeps its sign-in here: in this tab only on a shared computer, otherwise across visits.
export const authStorage = {
  getItem: (k) => (isShared() ? ss() : ls())?.getItem(k) ?? null,
  setItem: (k, v) => { (isShared() ? ss() : ls())?.setItem(k, v); if (isShared()) ls()?.removeItem(k); },
  removeItem: (k) => { ls()?.removeItem(k); ss()?.removeItem(k); },
};

export function knownStudents() { try { return JSON.parse(ls()?.getItem(STUDENTS) || '[]'); } catch (_) { return []; } }
export function rememberStudent({ id, name, avatar }) {
  if (!id) return;
  const list = knownStudents().filter((s) => s.id !== id);
  list.unshift({ id, name: String(name || 'Student').split(' ')[0].slice(0, 24), avatar: avatar ?? null });
  try { ls()?.setItem(STUDENTS, JSON.stringify(list.slice(0, 6))); } catch (_) { /* full */ }
}
export function forgetStudent(id) { try { ls()?.setItem(STUDENTS, JSON.stringify(knownStudents().filter((s) => s.id !== id))); } catch (_) { /* full */ } }

// Device settings that stay after a sign-out; everything else under cc. is the student's.
const KEEP = ['cc.theme', 'cc.seen', 'cc.motion', 'cc.vibrate', SHARED, STUDENTS];
export function clearStudent() {
  try { Object.keys(ls()).filter((k) => k.startsWith('cc.') && !KEEP.includes(k)).forEach((k) => ls().removeItem(k)); } catch (_) { /* private mode */ }
  try { Object.keys(ss()).filter((k) => k.startsWith('cc.')).forEach((k) => ss().removeItem(k)); } catch (_) { /* private mode */ }
  try { if (window.indexedDB?.databases) window.indexedDB.databases().then((dbs) => dbs.forEach((d) => d.name && /^cc[-_.]/.test(d.name) && window.indexedDB.deleteDatabase(d.name))).catch(() => {}); } catch (_) { /* old browser */ }
}

export async function signOutClean(sb, { forget = false, uid = null } = {}) {
  if (forget && uid) forgetStudent(uid);
  clearStudent();
  try { await sb.auth.signOut(); } catch (_) { /* signed out locally anyway */ }
  authStorage.removeItem(Object.keys(ls() || {}).find((k) => /^sb-.*-auth-token$/.test(k)) || '');
  location.replace(`${location.pathname}#/home`);
}

// Signs out after 30 minutes with no tap, key or scroll on a shared computer.
export function idleWatch(onIdle, ms = 30 * 60000) {
  if (!isShared()) return () => {};
  let t = setTimeout(onIdle, ms);
  const poke = () => { clearTimeout(t); t = setTimeout(onIdle, ms); };
  const ev = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
  ev.forEach((e) => window.addEventListener(e, poke, { passive: true }));
  return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, poke)); };
}
