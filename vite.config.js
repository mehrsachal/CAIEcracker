import { defineConfig } from 'vite';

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
        delete bundle[file];
        return `<style>${String(css.source).replace(/<\/style/gi, '<\\/style')}</style>`;
      });
      html.source = src;
    },
  };
}

export default defineConfig({
  base: './',
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1500 },
  plugins: [inlineMainCss()],
});
