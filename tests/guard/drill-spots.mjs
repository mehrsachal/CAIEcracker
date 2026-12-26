// Drill spots must never cover what they ask about (26 Dec, the titration table): for every drill picture in the
// seed packs, the number badge of each spot may not touch any text in the drawing.
import { readFileSync, readdirSync } from 'node:fs';
import { spotGeom, svgTextBoxes } from '../../src/api/drillGeom.js';

const dir = new URL('../../supabase/migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
let checked = 0; const bad = [];
const hits = (c, rad, b) => {
  const nx = Math.max(b.x0, Math.min(c.x, b.x1)); const ny = Math.max(b.y0, Math.min(c.y, b.y1));
  return Math.hypot(c.x - nx, c.y - ny) < rad;
};
for (const f of files) {
  const sql = readFileSync(new URL(f, dir), 'utf8');
  // Each drill row: ... $d$<svg ...</svg>$d$, $d${"spots"|"pins": ...}$d$ (or '...'::jsonb)
  const re = /\$d\$(<svg[\s\S]*?<\/svg>)\$d\$\s*,\s*(?:\$d\$|')(\{[\s\S]*?\})(?:\$d\$|')/g;
  let m;
  while ((m = re.exec(sql))) {
    const svg = m[1]; let spec;
    try { spec = JSON.parse(m[2]); } catch (_) { continue; }
    const list = spec.spots && spec.options ? spec.spots : spec.pins || null;
    const format = spec.pins ? 'label' : spec.options ? 'audit' : null;
    if (!list || !format) continue;
    const vb = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg);
    const ratio = vb ? Number(vb[2]) / Number(vb[1]) : 0.75;
    const texts = svgTextBoxes(svg);
    for (const p of list) {
      const g = spotGeom(p, format, ratio, texts);
      checked++;
      const t = texts.find((b) => hits(g.badge, g.badge.d / 2, b));
      if (t) bad.push(`${f}: spot "${p.id}" badge (${g.corner}) covers "${t.text}"`);
    }
  }
}
if (!checked) { console.error('FAIL no drill spots found to check'); process.exit(1); }
if (bad.length) { console.error(`FAIL drill spot badges cover text:\n${bad.join('\n')}`); process.exit(1); }
console.log(`ok ${checked} drill spot badges clear of the text they sit beside`);
