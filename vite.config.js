import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { forTarget, siteTarget } from './hosting/vite-target.mjs';

const sha = (t) => `sha256-${createHash('sha256').update(t, 'utf8').digest('base64')}`;

// Performance report fix 1: the main stylesheet goes inside index.html, so the first paint of the
// sign-in page no longer waits for a separate CSS download (lazy screens keep their own CSS files).
function inlineMainCss() {
  return {
    name: 'inline-main-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = Object.values(bundle).find((f) => f.type === 'asset' && f.fileName === 'index.html');
      if (!html) return;
      let src = String(html.source);
      src = src.replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/index-[^"]+\.css)"[^>]*>/, (tag, file) => {
        const css = bundle[file];
        if (!css || css.type !== 'asset') return tag;
        // The file stays published as well, and lazy chunks no longer list it (see modulePreload below).
        return `<style>${String(css.source).replace(/<\/style/gi, '<\\/style')}</style>`;
      });
      // The boot script goes inline too (one round trip less before first paint), and the CSP hashes are written
      // for the host: dist/csp-hashes.json. tests/guard/csp-check.mjs fails the build on any other inline script.
      const boot = forTarget(readFileSync(new URL('./boot/boot.js', import.meta.url), 'utf8').trim());
      src = src.replace('<!--BOOT-->', `<script>${boot}</script>`);
      const scripts = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => sha(m[1]));
      const styles = [...src.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => sha(m[1]));
      html.source = src;
      this.emitFile({ type: 'asset', fileName: 'csp-hashes.json', source: JSON.stringify({ script: scripts, style: styles,
        note: "script-src 'self' plus these hashes, never 'unsafe-inline'. style-src needs these hashes or 'unsafe-inline'." }, null, 2) });
    },
  };
}

export default defineConfig({
  base: './',
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  build: {
    outDir: 'dist', chunkSizeWarningLimit: 1500,
    // The main stylesheet is already inside index.html, so no lazy screen should wait to preload it again.
    modulePreload: { resolveDependencies: (_file, deps) => deps.filter((d) => !/(^|\/)assets\/index-[^/]+\.css$|^\.?\/?index-[^/]+\.css$/.test(d)) },
  },
  plugins: [siteTarget(), inlineMainCss()],
});
