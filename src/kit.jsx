// Small building blocks from the design system (design-system.md section 6). No maths, markdown or
// network code here, so Home and the app shell stay light. ui.jsx re-exports these for older screens.
import './compat-lite.js';
import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { NIB_BODY, NIB_PARTS } from './nib-sprite.js';
import { Icon } from './icons.jsx';

// kind: primary | secondary | quiet | icon (older names soft, ghost, danger, ai still work).
export function Btn({ kind = 'primary', loading = false, children, class: cls = '', disabled, ...rest }) {
  return (
    <button class={`btn btn-${kind} ${loading ? 'is-loading' : ''} ${cls}`} disabled={disabled || loading} aria-busy={loading ? 'true' : undefined} {...rest}>
      {loading && <span class="btn-spin" aria-hidden="true" />}{children}
    </button>
  );
}

export function Spinner({ label }) {
  return <div class="spinner-wrap"><div class="spinner" />{label && <p class="muted">{label}</p>}</div>;
}

export function Bar({ value, color }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return <div class="bar"><div class="bar-fill" style={{ width: `${v}%`, background: color }} /></div>;
}

// Every ring says what it means: a number in the middle and a label in words under it.
// With children instead of num (an icon, say), label still names the ring for screen readers.
export function Ring({ value, size = 56, stroke, color = 'var(--brand)', track = 'var(--surface-2)', num, label, children, class: cls = '' }) {
  const sw = stroke || Math.max(4, Math.round(size / 12));
  const r = (size - sw) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, Number(value) || 0));
  const labelled = num != null;
  const named = num != null || label != null;
  return (
    <div class={`ring ${labelled ? 'ring-labelled' : ''} ${cls}`} style={{ width: `${size}px`, height: `${size}px` }}
      role={named ? 'img' : undefined} aria-label={named ? `${num ?? ''} ${label ?? ''}`.trim() : undefined}>
      <svg width={size} height={size} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} stroke={track} stroke-width={sw} fill="none" />
        {v > 0 && <circle class="ring-fill" cx={size / 2} cy={size / 2} r={r} stroke={color} stroke-width={sw} fill="none"
          stroke-dasharray={c} stroke-dashoffset={c * (1 - v)} stroke-linecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      <div class="ring-inner">
        {labelled ? <><b class={`ring-num ${String(num ?? '').length > 3 ? 'long' : ''}`}>{num}</b>{label && <small class="ring-label">{label}</small>}</> : children}
      </div>
    </div>
  );
}

// Bottom sheet (a centred dialog on desktop). The phone's back button closes the sheet first.
let ownBacks = 0; // history.back() calls made by sheets themselves; their popstate events are marked and ignored
let popWatch = false;
function watchPops() {
  if (popWatch) return;
  popWatch = true;
  // Capture phase, added when this module loads, so it marks the event before any screen's own popstate handler sees it.
  window.addEventListener('popstate', (e) => { if (ownBacks > 0) { ownBacks -= 1; e.ccOwn = true; } }, { capture: true });
}
if (typeof window !== 'undefined') watchPops();
// Renders its children into a <div> at the end of <body> (what preact/compat's createPortal did, without
// pulling the whole compat layer into the main bundle; the app uses no context, so a separate root is fine).
function BodyPortal({ children }) {
  const host = useRef(null);
  if (!host.current && typeof document !== 'undefined') host.current = document.createElement('div');
  useLayoutEffect(() => {
    const el = host.current;
    document.body.appendChild(el);
    return () => { render(null, el); el.remove(); };
  }, []);
  useLayoutEffect(() => { render(children, host.current); });
  return null;
}

export function Sheet({ open, onClose, children, title }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    watchPops();
    let pushed = false;
    try { history.pushState({ ccSheet: 1 }, ''); pushed = true; } catch (_) { /* ignore */ }
    const onPop = (e) => { if (e.ccOwn) return; pushed = false; closeRef.current && closeRef.current(); };
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current && closeRef.current(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      // Closed from inside the sheet: drop the history entry we added, unless the app has already moved on.
      try { if (pushed && history.state && history.state.ccSheet) { ownBacks += 1; history.back(); } } catch (_) { /* ignore */ }
    };
  }, [open]);
  if (!open) return null;
  return (
    <BodyPortal>
    <div class="sheet-backdrop" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div class="sheet-handle" />
        {title && <h2 class="sheet-title">{title}</h2>}
        {children}
      </div>
    </div>
    </BodyPortal>
  );
}

// "Get help" shows under errors while support is open to this student, and never during a quiz or paper.
let helpLink = false;
export function setHelpLink(on) { helpLink = !!on; }

// Server words a student can't act on become plain ones (tester P14).
function friendly(m) {
  if (/statement timeout|canceling statement|timed out|Failed to fetch|NetworkError|Load failed|fetch failed/i.test(m)) return 'The server is busy or your connection dropped. Try again in a moment.';
  return m;
}
export function ErrorBox({ error, onRetry, still }) {
  if (!error) return null;
  return (
    <div class="error-box" role="alert">
      <p>{friendly(String(error.message || error))}</p>
      {still && <p class="muted small">{still}</p>}
      {onRetry && <Btn kind="secondary" onClick={onRetry}>Try again</Btn>}
      {helpLink && !/^#\/help/.test(location.hash) && <a class="small err-help" href="#/help">Get help</a>}
    </div>
  );
}

export function diffLabel(d) {
  if (d == null) return '';
  return d <= 2 ? 'Easy' : d === 3 ? 'Medium' : 'Hard';
}

// Nib the pencil: one inline SVG sprite, added to the page once, used by reference.
export const NIB_MOODS = Object.keys(NIB_PARTS);
let spriteReady = false;
function ensureNibSprite() {
  if (spriteReady || typeof document === 'undefined' || !document.body) return;
  spriteReady = true;
  if (document.getElementById('nib-sprite')) return;
  const host = document.createElement('div');
  host.id = 'nib-sprite';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg"><defs>${NIB_MOODS.map((m) => `<symbol id="nib-${m}" viewBox="0 0 220 250">${NIB_PARTS[m][0]}${NIB_BODY}${NIB_PARTS[m][1]}</symbol>`).join('')}</defs></svg>`;
  document.body.insertBefore(host, document.body.firstChild);
}
export function Nib({ mood = 'happy', size = 88, say, class: cls = '' }) {
  ensureNibSprite();
  const m = NIB_PARTS[mood] ? mood : 'happy';
  return (
    <div class={`nib ${cls}`}>
      <svg class="nib-svg" width={size} height={Math.round((size * 250) / 220)} viewBox="0 0 220 250" aria-hidden="true" focusable="false"><use href={`#nib-${m}`} /></svg>
      {say && <div class="nib-say">{say}</div>}
    </div>
  );
}

// On/off switch row.
export function Toggle({ on, onChange, label, hint }) {
  return (
    <button type="button" class={`toggle-row ${on ? 'on' : ''}`} role="switch" aria-checked={on ? 'true' : 'false'} onClick={() => onChange(!on)}>
      <span class="toggle-text"><b>{label}</b>{hint && <small class="muted">{hint}</small>}</span>
      <span class="switch"><span class="knob" /></span>
    </button>
  );
}

// Practice preferences remembered on this device.
export function getPrefs() {
  try { return { instantQuiz: true, instantPaper: false, ai: true, ...JSON.parse(localStorage.getItem('cc.prefs') || '{}') }; } catch (_) { return { instantQuiz: true, instantPaper: false, ai: true }; }
}
export function setPrefs(patch) {
  const next = { ...getPrefs(), ...patch };
  try { localStorage.setItem('cc.prefs', JSON.stringify(next)); } catch (_) { /* ignore */ }
  return next;
}

// Grey blocks in the shape of the content that is coming. Shimmer stops after 2 s.
export function Skeleton({ lines = 3, ring = false, button = false, class: cls = '' }) {
  return (
    <div class={`skel ${cls}`} aria-hidden="true">
      {ring && <div class="skel-ring" />}
      <div class="skel-lines">
        {Array.from({ length: lines }, (_, i) => <div class="skel-bar" style={{ width: `${[72, 52, 86, 40][i % 4]}%` }} />)}
        {button && <div class="skel-btn" />}
      </div>
    </div>
  );
}

// Subject mark: two letters on a 12% tint of the subject colour, with an O or A corner tag.
const SUBJECT_TINTS = {
  Physics: ['Ph', '#2563EB'], Chemistry: ['Ch', '#9333EA'], Mathematics: ['Ma', '#EA580C'], Maths: ['Ma', '#EA580C'], Biology: ['Bi', '#16A34A'],
  Business: ['Bu', '#0E7490'], 'Computer Science': ['CS', '#0D9488'], Economics: ['Ec', '#BE185D'], 'Pakistan Studies': ['PS', '#15803D'], Islamiyat: ['Is', '#0F766E'],
};
export function subjectMark(s) {
  const t = SUBJECT_TINTS[s?.name] || SUBJECT_TINTS[s?.short];
  return t ? { code: t[0], color: t[1] } : { code: String(s?.short || s?.name || '?').slice(0, 2), color: '#5D6483' };
}
export function SubjectTile({ subject, size = 40, level = false }) {
  const m = subjectMark(subject);
  return (
    <span class="subj-tile" style={{ '--c': m.color, width: `${size}px`, height: `${size}px` }} aria-hidden="true">
      {m.code}{level && subject?.level && <i class="subj-lvl">{subject.level === 'O' ? 'O' : 'A'}</i>}
    </span>
  );
}

// One tappable row: leading tile, title and a secondary line, trailing value or chevron.
export function ListRow({ lead, title, sub, trail, onClick, class: cls = '' }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag class={`list-row ${cls}`} onClick={onClick} type={onClick ? 'button' : undefined}>
      {lead && <span class="lr-lead">{lead}</span>}
      <span class="lr-text"><b>{title}</b>{sub && <small class="muted">{sub}</small>}</span>
      <span class="lr-trail">{trail ?? (onClick ? <Icon name="chevron" size={20} /> : null)}</span>
    </Tag>
  );
}

// The one daily nudge: soft background, one line, one action, a close button.
export function NudgeCard({ text, action, onAction, onDismiss, tone = 'brand' }) {
  return (
    <section class={`nudge nudge-${tone}`}>
      <p>{text}</p>
      {action && <button type="button" class="nudge-act" onClick={onAction}>{action}</button>}
      <button type="button" class="nudge-x" aria-label="Dismiss" onClick={onDismiss}><Icon name="close" size={18} /></button>
    </section>
  );
}
