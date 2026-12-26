// Banners and the Android app button. Small on purpose: the server call waits until the page is idle.
import { useEffect, useState } from 'preact/hooks';
import { Sheet } from '../kit.jsx';
import { addIcons, Icon } from '../icons.jsx';
import {
  androidTarget, apkAvailable, captureSourceFromUrl, closedLog, deviceKind, inAndroidApp, isFirstDay, loadMarketing,
  markClosed, markShown, pickToday, rememberTouch, seenLog, sendAttribution, today, track,
} from '../api/marketing.js';

addIcons({
  phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
});

// One shared state so the home card, the top bar and the Android buttons agree.
let state = { page: null, data: null, appReady: false, pick: null, fresh: false };
const subs = new Set();
function set(p) { state = { ...state, ...p }; subs.forEach((f) => f(state)); }
function useMk() {
  const [s, setS] = useState(state);
  useEffect(() => { subs.add(setS); return () => subs.delete(setS); }, []);
  return s;
}

const TIMER_KEY = 'cc.mk.timer';
export function examTimerOn() {
  if (state.data) return state.data.exam_timer_enabled !== false;
  try { return localStorage.getItem(TIMER_KEY) !== 'off'; } catch (_) { return true; }
}

const idle = (f) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 1500));

// Counts today's item the first time it is really on screen (a blocked home card never counts).
function shown(b, page) {
  if (!b || state.pick?.id !== b.id || !state.fresh) return;
  markShown(b); track('impression', page, { banner_id: b.id }); state = { ...state, fresh: false };
}
function close(b, page) { track('dismiss', page, { banner_id: b.id }); markClosed(b); set({ pick: null, fresh: false }); }

export function MarketingHost({ page, signedIn }) {
  const s = useMk();
  useEffect(() => { captureSourceFromUrl(); }, []);
  useEffect(() => { if (signedIn) idle(() => sendAttribution().catch(() => {})); }, [signedIn]);
  useEffect(() => {
    if (!page) return undefined;
    let gone = false;
    idle(async () => {
      try {
        const data = await loadMarketing(page);
        try { localStorage.setItem(TIMER_KEY, data.exam_timer_enabled === false ? 'off' : 'on'); } catch (_) { /* private mode */ }
        const wantsApp = (data.banners || []).some((b) => b.cta_kind === 'app') || page === 'landing' || page === 'me';
        const appReady = wantsApp && deviceKind() === 'android' && !inAndroidApp()
          ? (data.android_app_source === 'play' && !!data.android_play_url) || await apkAvailable()
          : false;
        const firstDay = signedIn ? await isFirstDay() : false;
        if (gone) return;
        const t = today();
        const { pick, fresh } = pickToday(data.banners, seenLog(), {
          dailyCap: data.banner_daily_cap ?? 1, shownToday: t.n, stickyId: t.sticky, appReady, page, firstDay, closed: closedLog(),
        });
        set({ page, data, appReady, pick, fresh });
      } catch (_) { /* marketing never blocks the app */ }
    });
    return () => { gone = true; };
  }, [page]);
  const b = s.page === page ? s.pick : null;
  useEffect(() => { if (b && b.placement !== 'home_card') shown(b, page); }, [b?.id, page]);
  if (!b) return null;
  if (b.placement === 'top_bar') return <TopBar b={b} page={page} onClose={() => close(b, page)} />;
  if (b.placement === 'popup') {
    return (
      <Sheet open onClose={() => close(b, page)} title={b.title}>
        <BannerBody b={b} page={page} onDone={() => set({ pick: null, fresh: false })} />
      </Sheet>
    );
  }
  return null;
}

function TopBar({ b, page, onClose }) {
  return (
    <div class="mk-bar" role="note">
      <span class="mk-bar-text"><b>{b.title}</b>{b.body ? ` ${b.body}` : ''}</span>
      {b.cta_label && b.cta_kind !== 'none' && <CtaButton b={b} page={page} kind="link" />}
      <button class="mk-x" aria-label="Close" onClick={onClose}><Icon name="close" size={18} /></button>
    </div>
  );
}

// Sits in the daily-nudge slot on Home: shows only on days with no nudge (UX review batch 3).
export function MkHomeCard({ page = 'home', blocked = false }) {
  const s = useMk();
  const b = !blocked && s.page === page && s.pick?.placement === 'home_card' ? s.pick : null;
  useEffect(() => { if (b) shown(b, page); }, [b?.id]);
  if (!b) return null;
  return (
    <section class="card mk-card">
      <button class="mk-x" aria-label="Close" onClick={() => close(b, page)}><Icon name="close" size={18} /></button>
      <h3>{b.title}</h3>
      <BannerBody b={b} page={page} />
    </section>
  );
}

function BannerBody({ b, page, onDone }) {
  return (
    <div class="mk-body">
      {b.body && <p>{b.body}</p>}
      {b.cta_kind === 'app' ? <AndroidCta page={page} banner={b} />
        : b.cta_label && b.cta_kind !== 'none' && <CtaButton b={b} page={page} onDone={onDone} />}
      {b.cta_kind === 'app' && state.data?.android_app_source !== 'play' && <InstallSteps />}
    </div>
  );
}

function CtaButton({ b, page, onDone, kind = 'button' }) {
  const go = async () => {
    track('click', page, { banner_id: b.id });
    rememberTouch({ banner_id: b.id });
    if (b.cta_kind === 'store') location.hash = '#/store';
    else if (b.cta_kind === 'page' && b.cta_target) location.hash = b.cta_target;
    else if (b.cta_kind === 'voucher' && b.cta_target) {
      const { redeemVoucher } = await import('../api/schools.js');
      try { await redeemVoucher(b.cta_target); location.hash = '#/store'; } catch (_) { location.hash = '#/store'; }
    }
    onDone?.();
  };
  return <button class={kind === 'link' ? 'link-btn mk-bar-cta' : 'btn btn-primary'} onClick={go}>{b.cta_label}</button>;
}

// Whether this device should see an Android button: Android phones outside our app, once the APK is up or Play is on.
function useAndroidReady() {
  const s = useMk();
  const [ready, setReady] = useState(s.appReady);
  useEffect(() => {
    if (deviceKind() !== 'android' || inAndroidApp()) { setReady(false); return; }
    if (s.data?.android_app_source === 'play' && s.data?.android_play_url) { setReady(true); return; }
    apkAvailable().then(setReady);
  }, [s.data]);
  return [ready, s];
}

// "Download for Android" with our own icon while we serve the APK; the Google Play badge once the app is on Play.
export function AndroidCta({ page, banner = null, compact = false }) {
  const [ready, s] = useAndroidReady();
  const [noBadge, setNoBadge] = useState(false);
  if (!ready) return null;
  const t = androidTarget(s.data);
  const click = () => {
    track(t.kind === 'play' ? 'store_click' : 'apk_download', page, banner ? { banner_id: banner.id } : {});
    if (banner) rememberTouch({ banner_id: banner.id });
  };
  if (t.kind === 'play') {
    return (
      <a class={noBadge ? `btn btn-primary ${compact ? 'btn-sm' : ''}` : 'mk-play'} href={t.href} target="_blank" rel="noopener" onClick={click}>
        {noBadge ? 'Get it on Google Play'
          : <img src="./img/google-play-badge.png" alt="Get it on Google Play" height={compact ? 40 : 52} onError={() => setNoBadge(true)} />}
      </a>
    );
  }
  return (
    <a class={`btn btn-primary mk-apk ${compact ? 'btn-sm' : ''}`} href={t.href} download="caie-cracker.apk" onClick={click}>
      <Icon name="phone" size={20} /> Download for Android
    </a>
  );
}

// What the site serves: apk-info.json says whether it is the test build (throwaway key) or the final one.
let infoP = null;
function apkInfo() {
  if (!infoP) {
    infoP = fetch('./app/apk-info.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => (j && /^[0-9a-f]{64}$/.test(j.sha256 || '') ? { channel: j.channel === 'final' ? 'final' : 'test', sha256: j.sha256 } : null));
  }
  return infoP;
}

function InstallSteps() {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(null);
  useEffect(() => { if (open && !info) apkInfo().then(setInfo); }, [open]);
  return (
    <div class="mk-steps small">
      <button class="link-btn" onClick={() => setOpen(!open)}>{open ? 'Hide install steps' : 'How to install'}</button>
      {open && (
        <>
          <ol>
            <li>Tap <b>Download for Android</b> and open the file when it finishes.</li>
            <li>If Android asks, tap <b>Settings</b> and allow installs from this source (your browser).</li>
            <li>Tap <b>Install</b>, then open CAIE Cracker and sign in.</li>
          </ol>
          {info?.channel === 'test' && <p class="mk-note">This is a test version. When the full version arrives, uninstall this one first, then install the new one. Your progress is saved to your account, so nothing is lost.</p>}
          {info?.channel === 'final' && <p class="mk-note">If you installed the earlier test version and Android says "App not installed", uninstall the test version first, then install this one. Your progress is saved to your account.</p>}
          {info?.sha256 && <p class="muted mk-sum">Only install the file from this site. Its SHA-256 checksum is <code>{info.sha256}</code></p>}
        </>
      )}
    </div>
  );
}

// For the Me tab and the sign-in page: a quiet row that only shows on Android phones once there is something to get.
export function AndroidRow({ page }) {
  const [ready] = useAndroidReady();
  if (!ready) return null;
  return (
    <section class="card mk-row">
      <div><b>CAIE Cracker for Android</b><p class="small muted">Open it from your home screen, like any app.</p></div>
      <AndroidCta page={page} compact />
    </section>
  );
}
