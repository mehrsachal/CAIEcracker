import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { sb } from './api.js';

// KaTeX (about 300 KB) loads only when a page first shows maths. Until then maths shows as plain text
// in a placeholder, which upgradeMath() swaps for typeset maths as soon as KaTeX arrives.
let katex = null;
let katexLoading = null;
function loadKatex() {
  if (!katexLoading) {
    katexLoading = Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      .then(async ([k]) => { await import('katex/contrib/mhchem'); katex = k.default || k; upgradeMath(document); })
      .catch(() => { katexLoading = null; });
  }
  return katexLoading;
}
// Performance report fix 4: the quiz setup screen calls this while the student picks, so maths is ready by question 1.
export function prefetchMath() { return loadKatex(); }

export function upgradeMath(root) {
  if (!katex || !root) return;
  root.querySelectorAll('span.tex-wait').forEach((el) => {
    const out = tex(el.getAttribute('data-tex') || '', el.getAttribute('data-d') === '1');
    const tpl = document.createElement('template');
    tpl.innerHTML = DOMPurify.sanitize(out);
    el.replaceWith(tpl.content);
  });
}

marked.setOptions({ gfm: true, breaks: false });

function tex(src, display) {
  if (!katex) {
    loadKatex();
    return `<span class="tex-wait" data-d="${display ? 1 : 0}" data-tex="${escapeHtml(src)}">${escapeHtml(src)}</span>`;
  }
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, strict: 'ignore' });
  } catch (_) {
    return `<code>${escapeHtml(src)}</code>`;
  }
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Markdown with $inline$ and $$display$$ maths (KaTeX).
// Performance report fix 3: the same text renders to the same HTML, so keep the last few hundred results
// (marked + DOMPurify were the biggest CPU cost on a question). Cached separately before and after KaTeX arrives.
const mdCache = new Map();
export function clearMdCache() { mdCache.clear(); }
// Security review batch 4: nothing rendered for one student stays in memory after they sign out.
try { sb?.auth?.onAuthStateChange?.((event) => { if (event === 'SIGNED_OUT') mdCache.clear(); }); } catch (_) { /* tests */ }
export function md(text, inline = false) {
  const key = `${katex ? 'k' : 'p'}${inline ? 'i' : 'b'}${text ?? ''}`;
  const hit = mdCache.get(key);
  if (hit !== undefined) return hit;
  const out = mdRender(text, inline);
  if (mdCache.size >= 400) mdCache.delete(mdCache.keys().next().value);
  mdCache.set(key, out);
  return out;
}
function mdRender(text, inline) {
  const store = [];
  let s = String(text ?? '');
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => { store.push([t, true]); return `KTXPH${store.length - 1}X`; });
  s = s.replace(/(^|[^\\])\$([^$\n]+?)\$/g, (_, pre, t) => { store.push([t, false]); return `${pre}KTXPH${store.length - 1}X`; });
  // bare chemistry outside $...$, e.g. \ce{H2O}
  s = s.replace(/\\ce\{((?:[^{}]|\{[^{}]*\})*)\}/g, (m, t) => { store.push([`\\ce{${t}}`, false]); return `KTXPH${store.length - 1}X`; });
  s = s.replace(/\\\$/g, '$');
  let html = inline ? marked.parseInline(s) : marked.parse(s);
  html = html.replace(/KTXPH(\d+)X/g, (_, i) => tex(store[+i][0], store[+i][1]));
  return DOMPurify.sanitize(html);
}

// One content block -> HTML. Image blocks become placeholders that <Blocks> fills in.
export function blockHtml(b) {
  if (!b || typeof b !== 'object') return '';
  switch (b.type) {
    case 'text':
      return `<div class="b-text">${md(b.md)}</div>`;
    case 'math':
      return `<div class="b-math">${tex(b.latex || '', b.display !== false)}</div>`;
    case 'chem':
      return `<div class="b-math">${tex(`\\ce{${b.ce || ''}}`, true)}</div>`;
    case 'table': {
      const head = (b.header || []).map((h) => `<th>${md(h, true)}</th>`).join('');
      const rows = (b.rows || []).map((r) => `<tr>${(r || []).map((c) => `<td>${md(c, true)}</td>`).join('')}</tr>`).join('');
      const cap = b.caption ? `<caption>${md(b.caption, true)}</caption>` : '';
      return `<div class="b-table"><table>${cap}${head ? `<thead><tr>${head}</tr></thead>` : ''}<tbody>${rows}</tbody></table></div>`;
    }
    case 'image': {
      const scan = ['scan', 'ms_scan', 'insert', 'case_study', 'source', 'resource'].includes(b.role);
      const ratio = b.w && b.h ? ` style="aspect-ratio:${b.w}/${b.h}"` : '';
      // Scale scans by their width on the printed page so short lines aren't blown up.
      const page = b.role === 'ms_scan' ? 880 : 600;
      const width = b.w ? ` style="--fw:${Math.min(100, Math.round((b.w / (scan ? page : 700)) * 100))}%"` : '';
      return `<figure${width} class="b-img ${scan ? 'scan' : 'figure'} ${b.role === 'ms_scan' ? 'ms-scan' : ''}" data-img="${escapeHtml(JSON.stringify({ bucket: b.bucket || null, path: b.path || null, asset: b.asset || null }))}"><div class="img-ph"${ratio}><span class="img-loading"></span></div><div class="img-alt" hidden>${escapeHtml(b.alt || 'Figure')}</div>${b.caption ? `<figcaption>${md(b.caption, true)}</figcaption>` : ''}</figure>`;
    }
    case 'ms_text':
      return '';
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      return `<${tag} class="b-list">${(b.items || []).map((x) => `<li>${md(x, true)}</li>`).join('')}</${tag}>`;
    }
    case 'answer':
      return `<div class="b-answer"><span>${md(b.prefix || '', true)}</span><span class="b-answer-line"></span><span>${md(b.suffix || '', true)}</span></div>`;
    case 'ms_point':
      return `<div class="b-ms-point"><span class="b-ms-md">${md(b.md, true)}</span>${b.mark ? `<span class="ms-code">${escapeHtml(b.mark)}</span>` : ''}</div>`;
    case 'ms_alt':
    case 'ms_note':
      return `<div class="b-ms-note">${md(b.md)}</div>`;
    case 'ms_table':
      return blockHtml({ ...b, type: 'table' });
    default:
      if (b.md) return `<div class="b-text">${md(b.md)}</div>`;
      return '';
  }
}

export function blocksHtml(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks.map(blockHtml).join('');
}

// Converted parts carry src:"extracted" text and keep their original page scans as fallback:true blocks.
// The original page is the main view (it always has every option, figure and table exactly as printed);
// the converted text sits behind a toggle.
export function splitBlocks(blocks) {
  const list = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
  const hasText = list.some((b) => b.src === 'extracted' && !b.fallback);
  const scans = list.filter((b) => b.fallback);
  if (!hasText) return { shown: list, alt: [] };
  if (!scans.length) return { shown: list.filter((b) => !b.fallback), alt: [] };
  return { shown: scans, alt: list.filter((b) => !b.fallback && b.type !== 'image') };
}
