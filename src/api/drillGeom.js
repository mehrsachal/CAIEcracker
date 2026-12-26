// Numbered spots never cover what they ask about (Sachal's titration screenshot, 26 Dec): each spot is an outline
// around its target, and its number sits in a small badge just outside one corner of that outline, at the first
// corner (and the nearest distance) where the badge touches no text in the drawing and stays inside the picture.
// A drill can fix the corner with the spot's own "badge" (tl, tr, bl, br).
export const SPOT_R = { label: 0.045, audit: 0.07 };
export const BADGE = 0.07; // badge diameter as a share of the picture's width at its smallest (a 320 px phone picture)

const hits = (x, y, rad, b) => {
  const nx = Math.max(b.x0, Math.min(x, b.x1)); const ny = Math.max(b.y0, Math.min(y, b.y1));
  return Math.hypot(x - nx, y - ny) < rad;
};

export function spotGeom(p, format, ratio, texts = []) {
  const r = Number(p.r) > 0 ? Number(p.r) : (SPOT_R[format] || 0.05);
  const cx = Number(p.x); const cy = Number(p.y) * ratio; // both in picture-width units
  const corners = ['tl', 'tr', 'bl', 'br'].includes(p.badge) ? [p.badge] : ['tl', 'tr', 'bl', 'br'];
  const rad = BADGE / 2;
  let pick = null;
  for (const extra of [0.25, 0.6, 1.0]) {
    for (const corner of corners) {
      const d = (r + BADGE * extra) / Math.SQRT2 + rad * 0.3;
      const x = cx + (corner[1] === 'l' ? -d : d); const y = cy + (corner[0] === 't' ? -d : d);
      const inside = x - rad >= 0 && x + rad <= 1 && y - rad >= 0 && y + rad <= ratio;
      if (!inside) continue;
      if (!texts.some((b) => hits(x, y, rad, b))) { pick = { corner, x, y }; break; }
      if (!pick) pick = { corner, x, y, covers: true };
    }
    if (pick && !pick.covers) break;
  }
  if (!pick) pick = { corner: 'tl', x: cx - r, y: cy - r, covers: true };
  return { r, cx, cy, corner: pick.corner, covers: !!pick.covers, badge: { x: pick.x, y: pick.y, d: BADGE } };
}

// Text boxes in a drill picture, in picture-width units (a generous guess at each label's size).
export function svgTextBoxes(svg) {
  const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/i.exec(svg || '');
  const W = vb ? Number(vb[1]) : 400;
  const out = [];
  const re = /<text\b([^>]*)>([^<]*)<\/text>/g;
  let m;
  while ((m = re.exec(svg || ''))) {
    const a = m[1]; const t = m[2].replace(/&[a-z#0-9]+;/gi, 'x');
    const num = (k, d) => { const q = new RegExp(`\\b${k}="([-\\d.]+)"`).exec(a); return q ? Number(q[1]) : d; };
    const fs = num('font-size', 14); const x = num('x', 0); const y = num('y', 0);
    const w = 0.56 * fs * t.length; const anchor = (/text-anchor="(\w+)"/.exec(a) || [])[1] || 'start';
    const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    out.push({ text: t, x0: x0 / W, x1: (x0 + w) / W, y0: (y - 0.8 * fs) / W, y1: (y + 0.2 * fs) / W });
  }
  return out;
}
