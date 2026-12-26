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

// One marketing item a day per device, across popup, top bar and home card (UX review batch 3).
// Today's item stays put (top bar, home card) without counting again. No popups on the sign-in page
// or on a student's first day; home cards only on Home; a closed item stays closed for its campaign.
export const closeKey = (b) => (b.campaign_id ? `c${b.campaign_id}` : `b${b.id}`);
export function pickToday(banners, seen, opts = {}) {
  const { now = Date.now(), dailyCap = 1, shownToday = 0, stickyId = null, appReady = false, page = 'home', firstDay = false, closed = {} } = opts;
  const live = (banners || []).filter((b) => (b.cta_kind !== 'app' || appReady) && !closed[closeKey(b)]
    && !(b.placement === 'home_card' && page !== 'home'));
  if (stickyId != null) {
    const s = live.find((b) => b.id === stickyId && b.placement !== 'popup');
    if (s) return { pick: s, fresh: false };
  }
  if (shownToday >= dailyCap) return { pick: null, fresh: false };
  const pick = live.find((b) => canShow(b, seen, now) && !(b.placement === 'popup' && (page === 'landing' || firstDay)));
  return { pick: pick || null, fresh: !!pick };
}

// Where the Android button points: our APK now, Google Play once the setting says so.
export function androidTarget(m, base = './') {
  if (m?.android_app_source === 'play' && m?.android_play_url) return { kind: 'play', href: m.android_play_url };
  return { kind: 'apk', href: base + APK_PATH };
}

// ---- state kept on this device ----
const SEEN_KEY = 'cc.mk.seen';
const DAY_KEY = 'cc.mk.day';
const CLOSED_KEY = 'cc.mk.closed';
const ATTR_KEY = 'cc.mk.attr';
function read(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (_) { return d; } }
function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } }
export function seenLog() { return read(SEEN_KEY, {}); }
// Today on this device: how many items were shown, and which one stays up.
export function today() { const d = read(DAY_KEY, {}); return d.day === new Date().toDateString() ? d : { day: new Date().toDateString(), n: 0, sticky: null }; }
export function markShown(b) {
  const s = seenLog(); s[b.id] = [...(s[b.id] || []).slice(-9), Date.now()]; write(SEEN_KEY, s);
  const t = today(); write(DAY_KEY, { day: t.day, n: t.n + 1, sticky: b.placement === 'popup' ? t.sticky : b.id });
}
export function closedLog() { return read(CLOSED_KEY, {}); }
export function markClosed(b) { const c = closedLog(); c[closeKey(b)] = Date.now(); write(CLOSED_KEY, c); }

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


// A student's first day: no popups (nudges also start on day 2).
export async function isFirstDay() {
  try {
    const { data } = await sb.auth.getSession();
    const c = data?.session?.user?.created_at;
    return c ? Date.now() - new Date(c).getTime() < 86400000 : false;
  } catch (_) { return false; }
}
