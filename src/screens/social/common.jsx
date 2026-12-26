import { useState } from 'preact/hooks';
import { AvatarArt } from '../../avatars.jsx';
import { REPORT_REASONS, blockUser, countryName, friendRemove, report } from '../../api/social.js';
import { Btn, Sheet } from '../../ui.jsx';
import { Icon } from '../../icons-more.jsx';
import './social.css';

// Small flag (spec 05): a 16 x 12 SVG picture for the ~40 countries where CAIE is common (public/flags, from the
// MIT licensed flag-icons set), loaded lazily by the browser and never part of the JS bundle. Other countries show
// the two-letter tag. Flag emoji are avoided on purpose (Windows and some Android phones don't draw them).
export const FLAG_PICS = new Set(('AE AF AR BD BH BN BR BW CA DE EG ES FR GB GH ID IN IR JO KE KW LB LK MU MV MY NA NG NP OM PK QA SA SG TR TZ UG US ZA ZM ZW').split(' '));
export function flagSrc(cc) {
  const c = String(cc || '').toUpperCase();
  return FLAG_PICS.has(c) ? `./flags/${c.toLowerCase()}.svg` : null;
}
export function Flag({ cc }) {
  if (!cc) return null;
  const src = flagSrc(cc);
  const name = countryName(cc);
  if (src) return <img class="flag-img" src={src} alt={name} title={name} width="16" height="12" loading="lazy" decoding="async" />;
  return <span class="flag" data-cc={cc} title={name} aria-label={name}>{cc}</span>;
}

export function Avatar({ who, big }) {
  const n = (who?.name || who?.username || '?').trim();
  if (!who?.bot && who?.avatar != null) return <AvatarArt k={who.avatar} name={n} size={big ? 72 : 40} />;
  return <span class={`avatar-c ${big ? 'big' : ''} ${who?.bot ? 'bot' : ''}`} aria-hidden="true">{who?.bot ? <Icon name="bot" size={big ? 28 : 18} /> : n.slice(0, 1).toUpperCase()}</span>;
}

// Name as students see it: hidden people are "A student"; bots always carry the Practice bot label.
export function Name({ who }) {
  if (!who) return null;
  return (
    <span>
      {who.named === false ? 'A student' : (who.name || who.username)}
      {who.named !== false && <Flag cc={who.flag} />}
      {who.bot && <span class="tag bot" style={{ marginLeft: '6px' }}>Practice bot</span>}
    </span>
  );
}

export function levelOf(min) { return !min ? 0 : min < 5 ? 1 : min < 15 ? 2 : min < 30 ? 3 : 4; }

// 5 weeks × 7 days, oldest first; minutes per day in.
export function Grid35({ days, mini, label = 'Last 5 weeks' }) {
  const d = Array.isArray(days) ? days.slice(-35) : [];
  while (d.length < 35) d.unshift(0);
  return (
    <div class={`grid35 ${mini ? 'mini' : ''}`} role="img" aria-label={`${label}: ${d.filter((x) => x > 0).length} days with practice`}>
      {d.map((m) => <i class={`l${levelOf(m)}`} />)}
    </div>
  );
}

export function minutesLabel(m) {
  if (m == null) return '';
  const h = Math.floor(m / 60); const r = Math.round(m % 60);
  return h ? `${h} h ${r} min` : `${r} min`;
}

export function Skeleton({ rows = 3 }) { return <div aria-busy="true">{Array.from({ length: rows }, () => <div class="skel" />)}</div>; }

// Fixed reasons only; nothing typed.
export function ReportSheet({ open, onClose, target, context = 'profile', onDone }) {
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState(null);
  const ids = target?.school ? ['rude_name', 'wrong_school', 'spam', 'other'] : ['rude_name', 'fake_profile', 'pretending', 'unsafe', 'spam', 'other'];
  const reasons = REPORT_REASONS.filter((r) => ids.includes(r.id));
  async function send(reason) {
    try { await report({ user: target?.user || null, school: target?.school || null, reason, context }); setSent(true); onDone && onDone(); } catch (e) { setErr(e); }
  }
  return (
    <Sheet open={open} onClose={() => { setSent(false); onClose(); }} title={sent ? 'Thanks for telling us' : 'What is wrong?'}>
      {sent ? <><p>We will look at it soon. You can also block them so they can't see you.</p><Btn class="block" onClick={() => { setSent(false); onClose(); }}>Done</Btn></>
        : <div class="soc">{reasons.map((r) => <button class="btn btn-secondary block" style={{ marginBottom: '8px' }} onClick={() => send(r.id)}>{r.label}</button>)}
          {err && <p class="form-err">{err.message}</p>}</div>}
    </Sheet>
  );
}

// "…" on a friend or a person: Remove, Block, Report.
export function PersonMenu({ open, onClose, who, isFriend, context, onChanged }) {
  const [reporting, setReporting] = useState(false);
  const [err, setErr] = useState(null);
  if (!who) return null;
  const act = async (fn) => { try { await fn(); onChanged && onChanged(); onClose(); } catch (e) { setErr(e); } };
  return (
    <>
      <Sheet open={open && !reporting} onClose={onClose} title={who.name || who.username}>
        <div class="soc">
          {isFriend && <button class="btn btn-secondary block" style={{ marginBottom: '8px' }} onClick={() => act(() => friendRemove(who.user_id))}>Remove friend</button>}
          <button class="btn btn-secondary block" style={{ marginBottom: '8px' }} onClick={() => act(() => blockUser(who.user_id, true))}>Block. They won't see you and you won't see them.</button>
          <button class="btn btn-secondary block" onClick={() => setReporting(true)}>Report</button>
          {err && <p class="form-err">{err.message}</p>}
        </div>
      </Sheet>
      <ReportSheet open={reporting} target={{ user: who.user_id }} context={context} onClose={() => { setReporting(false); onClose(); }} />
    </>
  );
}

// Native share with a link; falls back to copying.
export async function shareLink(url, text) {
  try {
    if (navigator.share) { await navigator.share({ url, text }); return 'shared'; }
  } catch (_) { return 'cancelled'; }
  try { await navigator.clipboard.writeText(url); return 'copied'; } catch (_) { return 'failed'; }
}

export function timeAgo(t) {
  const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}
