// Which site a build is for: CC_ENV=live (the default) or staging. The source always names the live database; a
// staging build swaps in the test database's address and public key, shows a "Test site" tag, and make-host-files.mjs
// refuses to publish it if any live address is left.
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const cfg = JSON.parse(readFileSync(new URL('./site.config.json', import.meta.url), 'utf8'));
export const target = process.env.CC_ENV === 'staging' ? 'staging' : 'live';
// On Cloudflare only the "live" branch may build against the live database, so a preview of any other branch can't.
if (process.env.CF_PAGES && target === 'live' && process.env.CF_PAGES_BRANCH !== 'live') throw new Error('Only the live branch builds the live site');
const commit = () => { try { return process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'local'; } };
export const version = commit().slice(0, 12);

export function forTarget(text) {
  if (target === 'live') return text;
  return text.replaceAll(cfg.live.supabaseRef, cfg.staging.supabaseRef).replaceAll(cfg.live.supabaseKey, cfg.staging.supabaseKey);
}

export function siteTarget() {
  return {
    name: 'site-target',
    enforce: 'pre',
    config: () => ({ define: { __CC_VERSION__: JSON.stringify(version), __CC_TARGET__: JSON.stringify(target) } }),
    transform(code, id) { return target === 'live' || id.includes('node_modules') ? null : { code: forTarget(code), map: null }; },
    transformIndexHtml(html) {
      if (target === 'live') return html;
      return html.replace('<title>', '<title>[TEST] ').replace('</body>',
        '  <div style="position:fixed;z-index:9999;left:50%;bottom:0;transform:translateX(-50%);background:#7a4b00;color:#fff;font:700 11px/1.6 system-ui;padding:0 10px;border-radius:8px 8px 0 0;pointer-events:none">Test site: made-up students, play money</div>\n  </body>');
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ v: version, target }) });
    },
  };
}
