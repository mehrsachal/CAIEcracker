import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, '../smoke/mock-api.js');
const out = process.argv[2] || path.resolve(here, '../../dist/ui-preview');
fs.mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(here, 'entry.jsx')], bundle: true, format: 'esm', outdir: out, minify: true,
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.png': 'dataurl', '.woff': 'empty', '.woff2': 'empty', '.ttf': 'empty', '.json': 'json' }, logLevel: 'warning',
  external: ['*.svg'],
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /api\.js$/ }, (a) => a.importer.startsWith(src) ? { path: mock } : undefined);
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
    b.onResolve({ filter: /^katex/ }, () => ({ path: 'katex', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default { renderToString: (s) => s };', loader: 'js' }));
  } }],
});
fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Layout preview</title><link rel="stylesheet" href="entry.css"></head><body><div id="app"></div><script type="module" src="entry.js"></script></body></html>');
console.log('preview at', out);
