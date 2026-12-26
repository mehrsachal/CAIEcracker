// Upgrade prompts (ledger 58). Sachal, 26 Dec: "Once a user tries to use an option that's locked or you think it's a good
// time to pitch, show an upgrade banner pitching that exact feature." The words come from Admin › Marketing (banners
// with placement Upgrade), prices from the plans table. Shown, tapped, closed and bought are counted per banner.
// Never on a timed paper or a support screen (callers pass where they are), never selling to under-16s (the server
// sends no plans for them), at most one "good moment" a day, and always one tap to close.
import './upgrade.css';
import { useEffect, useState } from 'preact/hooks';
import { Btn, Sheet } from '../kit.jsx';
import { money, sb } from '../api.js';
import { track, flush } from '../api/marketing.js';
import { closeUpgrade } from './pitch.js';
export { setPitchBlocked, showUpgrade } from './pitch.js';

const PITCH_KEY = 'cc.pitch.last';

/** After a checkout that started from a prompt, count it as bought once (Store calls this on ?paid=1). */
export function upgradeBought() {
  try {
    const last = JSON.parse(sessionStorage.getItem(PITCH_KEY) || 'null');
    if (last?.banner_id) { track('purchase', 'store', { banner_id: last.banner_id }); flush(); }
    sessionStorage.removeItem(PITCH_KEY);
  } catch (_) { /* ignore */ }
}

const SHORT = {
  photo_answers: 'Picture answers aren\'t on the free plan. You can still type your answer and have it marked.',
  ai_checks: 'You have no credits left for AI marking right now.',
  daily_limit: 'You\'ve used today\'s free questions. More open tomorrow.',
};

export function UpgradeSheet({ o }) {
  const [p, setP] = useState(null);
  useEffect(() => {
    setP(null);
    if (!o) return;
    let live = true;
    sb.rpc('app_upgrade_pitch', { p_feature: o.feature }).then(({ data }) => {
      if (!live) return;
      if (!data || (o.moment && data.minor)) { closeUpgrade(); return; }
      setP(data);
      if (data.banner_id) track('impression', o.page, { banner_id: data.banner_id });
    }, () => { if (live) closeUpgrade(); });
    return () => { live = false; };
  }, [o]);
  if (!o || !p) return null;
  const close = () => { if (p.banner_id) track('dismiss', o.page, { banner_id: p.banner_id }); closeUpgrade(); };
  const go = () => {
    track('click', o.page, { banner_id: p.banner_id });
    try { sessionStorage.setItem(PITCH_KEY, JSON.stringify({ banner_id: p.banner_id, feature: o.feature })); } catch (_) { /* ignore */ }
    closeUpgrade(); flush();
    location.hash = '#/store';
  };
  if (p.minor) {
    return (
      <Sheet open onClose={close} title={o.feature === 'daily_limit' ? "Today's questions are used" : 'Not on the free plan'}>
        <p>{SHORT[o.feature] || 'This isn\'t on the free plan.'}</p>
        <Btn kind="secondary" class="block" onClick={close}>OK</Btn>
      </Sheet>
    );
  }
  const plans = (p.plans || []).slice(0, 3);
  return (
    <Sheet open onClose={close} title={p.title}>
      {p.body && <p>{p.body}</p>}
      {plans.length > 0 && (
        <ul class="up-plans">
          {plans.map((pl) => (
            <li><b>{pl.name}</b> · {[pl.price_pkr ? money(pl.price_pkr, 'pkr') : null, pl.price_cents ? money(pl.price_cents, pl.currency || 'usd') : null].filter(Boolean).join(' or ')}{pl.kind === 'subscription' ? ' a month' : ''}
              <small class="muted"> · {pl.credits} credits{pl.photo_answers ? ` · ${pl.photo_answers} picture answers${pl.kind === 'subscription' ? ' a month' : ''}` : ''}</small></li>
          ))}
        </ul>
      )}
      {p.perks?.show && (
        <p class="small muted">{p.perks.preview ? 'Preview: ' : ''}Every package also gives {p.perks.paid_limit} questions a day (free: {p.perks.free_limit}){p.perks.aids ? ', plus keyword bingo and hints' : ''}.</p>
      )}
      <Btn class="block" onClick={go}>{p.cta_label || 'See plans'}</Btn>
      <Btn kind="quiet" class="block" onClick={close}>Not now</Btn>
    </Sheet>
  );
}

// Inline card for result-screen moments: sits among the result lines, closes with one tap, no plan list.
export function UpgradeCard({ feature, page = 'practice' }) {
  const [p, setP] = useState(null);
  const [shut, setShut] = useState(false);
  useEffect(() => {
    let live = true;
    sb.rpc('app_upgrade_pitch', { p_feature: feature }).then(({ data }) => {
      if (!live || !data || data.minor) return;
      setP(data);
      if (data.banner_id) track('impression', page, { banner_id: data.banner_id });
    }, () => {});
    return () => { live = false; };
  }, [feature]);
  if (!p || shut) return null;
  const close = () => { if (p.banner_id) track('dismiss', page, { banner_id: p.banner_id }); setShut(true); };
  const go = () => {
    track('click', page, { banner_id: p.banner_id });
    try { sessionStorage.setItem(PITCH_KEY, JSON.stringify({ banner_id: p.banner_id, feature })); } catch (_) { /* ignore */ }
    flush(); location.hash = '#/store';
  };
  return (
    <div class="card line up-card" role="note">
      <button type="button" class="up-card-close" aria-label="Close" onClick={close}>×</button>
      <p><b>{p.title}</b>{p.body ? ` ${p.body}` : ''}</p>
      <button type="button" class="link-btn line-link" onClick={go}>{p.cta_label || 'See plans'}</button>
    </div>
  );
}

// ---------- picture answers left ----------
let photo = null;
let photoReq = null;
const photoSubs = new Set();
export function loadPhotoStatus(force = false) {
  if (photoReq && !force) return photoReq;
  photoReq = sb.rpc('app_photo_status').then(({ data }) => { photo = data || null; photoSubs.forEach((f) => f(photo)); return photo; }, () => null);
  return photoReq;
}
/** { exempt, left } or null while loading. Pictures are locked when not exempt and nothing is left. */
export function usePhotoStatus() {
  const [s, setS] = useState(photo);
  useEffect(() => { photoSubs.add(setS); if (!photo) loadPhotoStatus(); return () => photoSubs.delete(setS); }, []);
  return s;
}
export const photoLocked = (s) => !!s && !s.exempt && Number(s.left) <= 0;
