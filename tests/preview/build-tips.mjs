// node tests/preview/build-tips.mjs [folder]: a page of made-up data for looking at the walkthrough and tips.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src'); const mock = path.resolve(here, '../smoke/mock-api.js');
const mig = path.resolve(here, '../../supabase/migrations'); const out = process.argv[2] || '/tmp/cc-preview-tips';
const cfg = fs.readFileSync(path.join(mig, fs.readdirSync(mig).find((f) => /_y01_/.test(f))), 'utf8').split('$cfg$')[1];
fs.mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(here, 'tips-entry.jsx')], bundle: true, format: 'esm', outfile: path.join(out, 'entry.js'), define: { CFG: JSON.stringify(cfg) },
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.png': 'dataurl', '.woff2': 'dataurl', '.woff': 'empty', '.ttf': 'empty' }, external: ['*.svg'], logLevel: 'warning',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /(^|\/)api\.js$/ }, (a) => (a.importer.startsWith(src) ? { path: mock } : undefined));
    b.onLoad({ filter: /mock-api\.js$/ }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8').replace('profile: { streak: 3', 'profile: { streak: 1'), loader: 'js' }));
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + [600, 800, 900].map((w) => `@font-face{font-family:Nunito;font-weight:${w};src:url(fonts/nunito-${w}.woff2)}`).join('') + '</style><link rel="stylesheet" href="entry.css"></head><body><div id="app"></div><script type="module" src="entry.js"></script></body></html>');
fs.cpSync(path.resolve(here, '../../public/fonts'), path.join(out, 'fonts'), { recursive: true });
console.log('preview at', out);
