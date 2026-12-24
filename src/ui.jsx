import { useEffect, useRef } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { blocksHtml, md } from './render.js';
import { loadAsset } from './api.js';

export function Blocks({ blocks, class: cls = '' }) {
  const ref = useRef(null);
  const html = blocksHtml(blocks);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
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
        img.addEventListener('error', () => { ph.remove(); if (alt) alt.hidden = false; });
        img.addEventListener('click', () => img.classList.toggle('zoom'));
        img.src = src;
      } else {
        if (ph) ph.remove();
        if (alt) alt.hidden = false;
      }
    });
  }, [html]);
  return <div ref={ref} class={`blocks ${cls}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Md({ text, inline }) {
  return <span dangerouslySetInnerHTML={{ __html: md(text, inline) }} />;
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
