// Bundles the screens with a mocked API so the smoke tests run without Supabase.
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../src');
const mock = path.resolve(here, 'mock-api.js');
await esbuild.build({
  entryPoints: [path.join(here, 'entry.jsx')], bundle: true, format: 'esm', platform: 'node', outfile: path.join(here, 'out.mjs'),
  jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' }, logLevel: 'warning',
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /api\.js$/ }, (a) => a.importer.startsWith(src) ? { path: mock } : undefined);
    b.onResolve({ filter: /^@supabase/ }, () => ({ path: mock }));
  } }],
});
