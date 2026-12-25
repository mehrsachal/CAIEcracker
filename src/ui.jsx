import { useEffect, useRef } from 'preact/hooks';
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

// Plain components moved to kit.jsx (no markdown or maths code, so Home stays light). Re-exported here so
// older screens keep importing from ui.jsx.
export { Btn, Spinner, Bar, Ring, Sheet, ErrorBox, diffLabel, Nib, Toggle, getPrefs, setPrefs, Skeleton, ListRow, NudgeCard, SubjectTile, subjectMark } from './kit.jsx';
