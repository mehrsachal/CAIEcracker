// Marketing: banners, the Android app button and in-house counters (no third-party trackers).
// Pure helpers at the top are shared with tests/marketing.test.mjs.
import { sb } from '../api.js';

export const PAGES = ['landing', 'home', 'practice', 'friends', 'me', 'store'];
export const APK_PATH = 'app/caie-cracker.apk';
const DAY = 86400000;

export function deviceKind(ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

// Inside our own Android app (TWA) there is nothing to download.
export function inAndroidApp() {
  if (typeof document === 'undefined') return false;
  return (document.referrer || '').startsWith('android-app://') || (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches && deviceKind() === 'android');
}

export function pageFor(hash, signedIn) {
  if (!signedIn) return 'landing';
  const tab = String(hash || '').replace(/^#\/?/, '').split(/[/?]/)[0] || 'home';
  return PAGES.includes(tab) ? tab : null;
}

// seen: { [bannerId]: [timestamps] }, shownToday: popups already shown today on this device.
export function canShow(b, seen, now = Date.now()) {
  const times = (seen && seen[b.id]) || [];
  const last = times.length ? Math.max(...times) : 0;
  if (b.frequency === 'always') return true;
  if (b.frequency === 'once') return times.length === 0;
  if (b.frequency === 'weekly') return now - last >= 7 * DAY;
  return new Date(last).toDateString() !== new Date(now).toDateString(); // daily
}

export function pickBanners(banners, seen, opts = {}) {
  const { now = Date.now(), dailyCap = 1, popupsToday = 0, appReady = false } = opts;
  const ok = (b) => canShow(b, seen, now) && (b.cta_kind !== 'app' || appReady);
  const list = (banners || []).filter(ok);
  return {
    popup: popupsToday < dailyCap ? list.find((b) => b.placement === 'popup') || null : null,
    top_bar: list.find((b) => b.placement === 'top_bar') || null,
    home_card: list.find((b) => b.placement === 'home_card') || null,
  };
}

// Where the Android button points: our APK now, Google Play once the setting says so.
export function androidTarget(m, base = './') {
  if (m?.android_app_source === 'play' && m?.android_play_url) return { kind: 'play', href: m.android_play_url };
  return { kind: 'apk', href: base + APK_PATH };
}

// ---- state kept on this device ----
const SEEN_KEY = 'cc.mk.seen';
const POP_KEY = 'cc.mk.pop';
const ATTR_KEY = 'cc.mk.attr';
function read(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (_) { return d; } }
function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } }
export function seenLog() { return read(SEEN_KEY, {}); }
export function markSeen(id, placement) {
  const s = seenLog(); s[id] = [...(s[id] || []).slice(-9), Date.now()]; write(SEEN_KEY, s);
  if (placement === 'popup') { const today = new Date().toDateString(); const p = read(POP_KEY, {}); write(POP_KEY, { day: today, n: (p.day === today ? p.n : 0) + 1 }); }
}
export function popupsToday() { const p = read(POP_KEY, {}); return p.day === new Date().toDateString() ? p.n : 0; }

// ---- server ----
let cache = null;
export async function loadMarketing(page, device = deviceKind()) {
  const key = `${page}|${device}`;
  if (cache && cache.key === key && Date.now() - cache.at < 5 * 60000) return cache.data;
  const { data, error } = await sb.rpc('app_marketing', { p_page: page, p_device: device });
  if (error) throw new Error(error.message);
  cache = { key, at: Date.now(), data };
  return data;
}

let apkReady = null;
export async function apkAvailable(base = './') {
  if (apkReady !== null) return apkReady;
  try { const r = await fetch(base + APK_PATH, { method: 'HEAD', cache: 'no-store' }); apkReady = r.ok; } catch (_) { apkReady = false; }
  return apkReady;
}

const queue = [];
let timer = null;
export function track(kind, page, extra = {}) {
  if (!PAGES.includes(page)) return;
  queue.push({ kind, page, device: deviceKind(), ...(extra.banner_id ? { banner_id: String(extra.banner_id) } : {}) });
  if (queue.length >= 20) flush(); else if (!timer) timer = setTimeout(flush, 4000);
}
export function flush() {
  clearTimeout(timer); timer = null;
  if (!queue.length) return;
  const batch = queue.splice(0, 20);
  sb.rpc('app_mk_track', { p_events: batch }).then(() => {}, () => {});
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', flush);

// First touch: a banner click, or ?src=code on the link someone shared. Saved on this device, sent once after sign-in.
export function rememberTouch(t) {
  if (read(ATTR_KEY, null)) return;
  const src = t.source && /^[a-z0-9_-]{1,30}$/.test(t.source) ? t.source : null;
  if (!t.banner_id && !src) return;
  write(ATTR_KEY, { banner_id: t.banner_id || null, source: src, at: Date.now() });
}
export function captureSourceFromUrl() {
  try { const s = new URL(location.href).searchParams.get('src'); if (s) rememberTouch({ source: s.toLowerCase() }); } catch (_) { /* old browser */ }
}
export async function sendAttribution() {
  const a = read(ATTR_KEY, null);
  if (!a || a.sent) return;
  const { error } = await sb.rpc('app_mk_attribute', { p_banner: a.banner_id, p_source: a.source });
  if (!error) write(ATTR_KEY, { ...a, sent: true });
}

