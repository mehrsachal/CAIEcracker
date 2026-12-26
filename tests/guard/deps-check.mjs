// Tester report 26 Dec: a lazy screen failed because its chunk listed a file the build no longer published.
// Every file named in a chunk's preload list (and every asset the HTML points to) must exist in dist.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const dir = process.argv[2] || 'dist';
const missing = new Set();
for (const f of readdirSync(`${dir}/assets`).filter((x) => x.endsWith('.js'))) {
  const src = readFileSync(`${dir}/assets/${f}`, 'utf8');
  const m = src.match(/__vite__mapDeps=[^\[]*\[([^\]]*)\]/);
  if (m) for (const d of m[1].match(/"([^"]+)"/g) || []) { const p = d.slice(1, -1).replace(/^\.\//, ''); if (!existsSync(`${dir}/assets/${p}`)) missing.add(`${f} -> ${p}`); }
}
const html = readFileSync(`${dir}/index.html`, 'utf8');
for (const m of html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)) if (!existsSync(`${dir}/${m[1]}`)) missing.add(`index.html -> ${m[1]}`);
if (missing.size) { console.error(`DEPS CHECK FAILED:\n${[...missing].join('\n')}`); process.exit(1); }
console.log('Deps check ok: every preloaded file exists');
