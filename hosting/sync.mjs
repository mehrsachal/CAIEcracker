// Copies the web addresses from site.config.json into the server functions, and shared.ts next to each function.
// node hosting/sync.mjs          writes
// node hosting/sync.mjs --check  fails if anything is out of step (runs in npm run host:check)
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const cfg = JSON.parse(readFileSync(new URL('hosting/site.config.json', root), 'utf8'));
const check = process.argv.includes('--check');
const sites = {};
for (const t of [cfg.live, cfg.staging]) {
  const list = [t.address, ...t.oldAddresses];
  for (const a of list) if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(a)) throw new Error(`bad address ${a}`);
  sites[t.supabaseRef] = list.map((a) => `https://${a}`);
}
const block = `const SITES: Record<string, string[]> = ${JSON.stringify(sites, null, 2).replace(/"/g, "'")};\n`;
const src = new URL('supabase/functions/_shared/shared.ts', root);
const before = readFileSync(src, 'utf8');
const after = before.replace(/(\/\/ <addresses>[^\n]*\n)[\s\S]*?(\/\/ <\/addresses>)/, (_, a, b) => a + block + b);
let off = [];
const put = (url, text) => { if (!existsSync(url) || readFileSync(url, 'utf8') !== text) { if (check) off.push(url.pathname); else writeFileSync(url, text); } };
put(src, after);
for (const d of readdirSync(new URL('supabase/functions/', root), { withFileTypes: true })) {
  if (d.isDirectory() && d.name !== '_shared') put(new URL(`supabase/functions/${d.name}/shared.ts`, root), after);
}
if (off.length) { console.error('Out of step, run "node hosting/sync.mjs":\n' + off.join('\n')); process.exit(1); }
console.log(check ? 'Addresses in step' : 'Addresses written');
