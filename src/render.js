import { marked } from 'marked';
import katex from 'katex';
import 'katex/contrib/mhchem';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: false });

function tex(src, display) {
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
export function md(text, inline = false) {
  const store = [];
  let s = String(text ?? '');
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => { store.push([t, true]); return `KTXPH${store.length - 1}X`; });
  s = s.replace(/(^|[^\\])\$([^$\n]+?)\$/g, (_, pre, t) => { store.push([t, false]); return `${pre}KTXPH${store.length - 1}X`; });
  s = s.replace(/\\\$/g, '$');
  let html = inline ? marked.parseInline(s) : marked.parse(s);
  html = DOMPurify.sanitize(html);
  return html.replace(/KTXPH(\d+)X/g, (_, i) => tex(store[+i][0], store[+i][1]));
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
      const scan = b.role === 'scan' || b.role === 'ms_scan';
      const ratio = b.w && b.h ? ` style="aspect-ratio:${b.w}/${b.h}"` : '';
      // Scale scans by their width on the printed page so short lines aren't blown up.
      const page = b.role === 'ms_scan' ? 880 : 680;
      const width = scan && b.w ? ` style="--fw:${Math.min(100, Math.round((b.w / page) * 100))}%"` : '';
      return `<figure${width} class="b-img ${scan ? 'scan' : ''} ${b.role === 'ms_scan' ? 'ms-scan' : ''}" data-img="${escapeHtml(JSON.stringify({ bucket: b.bucket || null, path: b.path || null, asset: b.asset || null }))}"><div class="img-ph"${ratio}><span class="img-loading"></span></div><div class="img-alt" hidden>${escapeHtml(b.alt || 'Figure')}</div>${b.caption ? `<figcaption>${md(b.caption, true)}</figcaption>` : ''}</figure>`;
    }
    case 'ms_text':
      return '';
    case 'ms_point':
    case 'ms_alt':
      return `<div class="b-text">${md(b.md)}</div>`;
    default:
      if (b.md) return `<div class="b-text">${md(b.md)}</div>`;
      return '';
  }
}

export function blocksHtml(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks.map(blockHtml).join('');
}
