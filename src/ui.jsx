import { useEffect, useRef } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { blocksHtml, md, splitBlocks, upgradeMath } from './render.js';
import { dropAsset, loadAsset } from './api.js';

function hydrate(el) {
  upgradeMath(el);
  el.querySelectorAll('figure[data-img]').forEach(async (fig) => {
    if (fig.dataset.loaded) return;
    fig.dataset.loaded = '1';
    let spec = {};
    try { spec = JSON.parse(fig.getAttribute('data-img') || '{}'); } catch (_) { /* ignore */ }
    const src = await loadAsset(spec);
    const ph = fig.querySelector('.img-ph');
    const alt = fig.querySelector('.img-alt');
    if (src && ph) {
      const img = document.createElement('img');
      img.alt = alt ? alt.textContent : 'Figure';
      img.decoding = 'async';
      img.addEventListener('load', () => ph.replaceWith(img));
      let retried = false;
      img.addEventListener('error', async () => {
        // An expired link: sign it again once before giving up.
        if (!retried) { retried = true; dropAsset(spec); const again = await loadAsset(spec); if (again && again !== img.src) { img.src = again; return; } }
        if (ph.isConnected) ph.remove(); if (alt) alt.hidden = false;
      });
      img.addEventListener('click', () => openViewer(img.src, img.alt, fig.classList.contains('scan') || fig.classList.contains('ms-scan') ? 2 : 1));
      img.src = src;
    } else {
      if (ph) ph.remove();
      if (alt) alt.hidden = false;
    }
  });
}

function BlocksHtml({ blocks, cls }) {
  const ref = useRef(null);
  const html = blocksHtml(blocks);
  useEffect(() => { if (ref.current) hydrate(ref.current); }, [html]);
  return <div ref={ref} class={`blocks ${cls}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

// Shows the original page where there is one, with converted text behind a toggle.
const INSERT_ROLES = ['insert', 'case_study', 'source', 'resource'];
export function Blocks({ blocks, class: cls = '' }) {
  const { shown: all, alt } = splitBlocks(blocks);
  const inserts = all.filter((b) => INSERT_ROLES.includes(b?.role));
  const shown = inserts.length ? all.filter((b) => !INSERT_ROLES.includes(b?.role)) : all;
  return (
    <>
      {inserts.length > 0 && (
        <details class="insert" open>
          <summary>📎 {inserts[0].label || inserts[0].caption || 'Insert'}{inserts.length > 1 ? ` · ${inserts.length} pages` : ''}</summary>
          <BlocksHtml blocks={inserts} cls={cls} />
        </details>
      )}
      <BlocksHtml blocks={shown} cls={cls} />
      {alt.length > 0 && (
        <details class="original">
          <summary>Show as text</summary>
          <BlocksHtml blocks={alt} cls={cls} />
        </details>
      )}
    </>
  );
}

// Full-screen picture viewer with pinch and double-tap zoom.
let viewerHost = null;
export function openViewer(src, alt, startScale = 1) {
  if (viewerHost) viewerHost.remove();
  viewerHost = document.createElement('div');
  viewerHost.className = 'viewer';
  viewerHost.setAttribute('role', 'dialog');
  viewerHost.innerHTML = '<div class="viewer-bar"><button class="viewer-btn" data-z="out" aria-label="Zoom out">−</button><button class="viewer-btn" data-z="in" aria-label="Zoom in">+</button><button class="viewer-btn" data-z="close" aria-label="Close">✕</button></div><div class="viewer-scroll"><img alt=""></div>';
  const img = viewerHost.querySelector('img');
  img.src = src; img.alt = alt || 'Figure';
  let scale = window.innerWidth < 700 ? startScale : 1;
  const apply = () => { img.style.width = `${Math.round(scale * 100)}%`; };
  const close = () => { viewerHost?.remove(); viewerHost = null; document.body.style.overflow = ''; };
  viewerHost.addEventListener('click', (e) => {
    const z = e.target?.dataset?.z;
    if (z === 'in') { scale = Math.min(4, scale + 0.5); apply(); }
    else if (z === 'out') { scale = Math.max(1, scale - 0.5); apply(); }
    else if (z === 'close' || e.target === viewerHost) close();
  });
  img.addEventListener('dblclick', () => { scale = scale > 1 ? 1 : 2; apply(); });
  let d0 = 0, s0 = 1;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  img.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { d0 = dist(e.touches); s0 = scale; } }, { passive: true });
  img.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && d0) { e.preventDefault(); scale = Math.max(1, Math.min(4, s0 * dist(e.touches) / d0)); apply(); }
  }, { passive: false });
  img.addEventListener('touchend', () => { d0 = 0; });
  document.body.style.overflow = 'hidden';
  document.body.appendChild(viewerHost);
  apply();
}

export function Md({ text, inline }) {
  const ref = useRef(null);
  const html = md(text, inline);
  useEffect(() => { upgradeMath(ref.current); }, [html]);
  return <span ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Btn({ kind = 'primary', children, class: cls = '', ...rest }) {
  return <button class={`btn btn-${kind} ${cls}`} {...rest}>{children}</button>;
}

export function Spinner({ label }) {
  return <div class="spinner-wrap"><div class="spinner" />{label && <p class="muted">{label}</p>}</div>;
}

export function Bar({ value, color }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return <div class="bar"><div class="bar-fill" style={{ width: `${v}%`, background: color }} /></div>;
}

export function Ring({ value, size = 56, stroke = 6, color = '#58cc02', children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value || 0));
  return (
    <div class="ring" style={{ width: `${size}px`, height: `${size}px` }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--line)" stroke-width={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} stroke-width={stroke} fill="none"
          stroke-dasharray={c} stroke-dashoffset={c * (1 - v)} stroke-linecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div class="ring-inner">{children}</div>
    </div>
  );
}

export function Sheet({ open, onClose, children, title }) {
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div class="sheet-backdrop" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div class="sheet-handle" />
        {title && <h2 class="sheet-title">{title}</h2>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div class="error-box">
      <p>{String(error.message || error)}</p>
      {onRetry && <Btn kind="secondary" onClick={onRetry}>Try again</Btn>}
    </div>
  );
}

export function diffLabel(d) {
  if (d == null) return '';
  return d <= 2 ? 'Easy' : d === 3 ? 'Medium' : 'Hard';
}

const NIB_MOODS = ['happy', 'thinking', 'celebrate', 'keepgoing'];
export function Nib({ mood = 'happy', size = 88, say, class: cls = '' }) {
  const m = NIB_MOODS.includes(mood) ? mood : 'happy';
  return (
    <div class={`nib ${cls}`}>
      <img src={`./mascot/nib-${m}.svg`} width={size} height={Math.round((size * 250) / 220)} alt="" />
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
