// Banners and the Android app button. Small on purpose: the server call waits until the page is idle.
import { useEffect, useState } from 'preact/hooks';
import { Sheet } from '../kit.jsx';
import { addIcons, Icon } from '../icons.jsx';
import {
  androidTarget, apkAvailable, captureSourceFromUrl, deviceKind, inAndroidApp, loadMarketing, markSeen,
  pickBanners, popupsToday, rememberTouch, seenLog, sendAttribution, track,
} from '../api/marketing.js';

addIcons({
  phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
});

// One shared state so the home card, the top bar and the Android buttons agree.
let state = { page: null, data: null, appReady: false, picks: {} };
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
        if (gone) return;
        const picks = pickBanners(data.banners, seenLog(), { dailyCap: data.banner_daily_cap ?? 1, popupsToday: popupsToday(), appReady });
        Object.values(picks).forEach((b) => { if (b) { track('impression', page, { banner_id: b.id }); markSeen(b.id, b.placement); } });
        set({ page, data, appReady, picks });
      } catch (_) { /* marketing never blocks the app */ }
    });
    return () => { gone = true; };
  }, [page]);
  const pop = s.page === page ? s.picks.popup : null;
  const bar = s.page === page ? s.picks.top_bar : null;
  const [closed, setClosed] = useState({});
  return (
    <>
      {bar && !closed[bar.id] && <TopBar b={bar} page={page} onClose={() => { track('dismiss', page, { banner_id: bar.id }); setClosed({ ...closed, [bar.id]: 1 }); }} />}
      {pop && !closed[pop.id] && (
        <Sheet open onClose={() => { track('dismiss', page, { banner_id: pop.id }); setClosed({ ...closed, [pop.id]: 1 }); }} title={pop.title}>
          <BannerBody b={pop} page={page} onDone={() => setClosed({ ...closed, [pop.id]: 1 })} />
        </Sheet>
      )}
    </>
  );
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

export function MkHomeCard({ page = 'home' }) {
  const s = useMk();
  const b = s.page === page ? s.picks.home_card : null;
  const [gone, setGone] = useState(false);
  if (!b || gone) return null;
  return (
    <section class="card mk-card">
      <button class="mk-x" aria-label="Close" onClick={() => { track('dismiss', page, { banner_id: b.id }); setGone(true); }}><Icon name="close" size={18} /></button>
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

function InstallSteps() {
  const [open, setOpen] = useState(false);
  return (
    <div class="mk-steps small">
      <button class="link-btn" onClick={() => setOpen(!open)}>{open ? 'Hide install steps' : 'How to install'}</button>
      {open && (
        <ol>
          <li>Tap <b>Download for Android</b> and open the file when it finishes.</li>
          <li>If Android asks, tap <b>Settings</b> and allow installs from this source (your browser).</li>
          <li>Tap <b>Install</b>, then open CAIE Cracker and sign in.</li>
        </ol>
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
