// Writes the host's files for one target after the normal build.
// Usage: node hosting/make-host-files.mjs <live|staging|main> <dist folder>
// Adds to dist: _headers, robots.txt, 404.html, the password gate on staging, the Android link file, and the previous
// version's code files so tabs that are still open keep working. Drops csp-hashes.json once it is used.
// No secrets are read or written.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [target, distArg] = process.argv.slice(2);
const die = (m) => { console.error(`HOST FILES FAILED: ${m}`); process.exit(1); };
if (!['live', 'staging', 'main'].includes(target) || !distArg) die('usage: make-host-files.mjs <live|staging|main> <dist>');
const dist = resolve(distArg);
const cfg = JSON.parse(readFileSync(new URL('./site.config.json', import.meta.url), 'utf8'));
const t = cfg[target];
if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t.address)) die('bad address');
if (target === 'staging' && t.supabaseRef && t.supabaseRef === cfg.live.supabaseRef) die('staging must have its own database');
if (!existsSync(join(dist, 'index.html'))) die('no index.html in the dist folder');

rmSync(join(dist, 'ui-preview'), { recursive: true, force: true }); // the made-up-data layout page is a build check, not a page to publish (tester P11)

// Safety: a staging build must never carry the live database address, and the other way round.
const other = target === 'live' ? cfg.staging.supabaseRef : cfg.live.supabaseRef;
if (target !== 'main') {
  const files = readdirSync(dist, { recursive: true }).map(String).filter((f) => /\.(js|html)$/.test(f));
  let own = false;
  for (const f of files) {
    const text = readFileSync(join(dist, f), 'utf8');
    if (other && text.includes(other)) die(`${f} points at the ${target === 'live' ? 'staging' : 'live'} database`);
    if (t.supabaseRef && text.includes(t.supabaseRef)) own = true;
  }
  if (t.supabaseRef && !own) die(`the build doesn't point at the ${target} database`);
}

// Content security policy. Script hashes come from the build (security review, batch 4), never typed by hand.
let scripts = [];
const hashFile = join(dist, 'csp-hashes.json');
if (existsSync(hashFile)) scripts = JSON.parse(readFileSync(hashFile, 'utf8')).script || [];
else if (target !== 'main') console.log('No csp-hashes.json: no inline script is allowed.');
for (const s of scripts) if (!/^sha256-[A-Za-z0-9+/]{43}=$/.test(s)) die('bad script hash');
const api = t.supabaseRef ? `https://${t.supabaseRef}.supabase.co` : '';
const wss = t.supabaseRef ? `wss://${t.supabaseRef}.supabase.co` : '';
const src = (...a) => a.filter(Boolean).join(' ');
const csp = [
  "default-src 'none'",
  // Cloudflare Turnstile (the sign-up bot check) loads its script and frame from this one host (security, M4).
  src("script-src 'self'", ...scripts.map((s) => `'${s}'`), 'https://challenges.cloudflare.com'),
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  src("img-src 'self' data: blob:", api, target === 'main' ? '' : 'https://tile.openstreetmap.org'),
  src("connect-src 'self'", api, wss),
  "worker-src 'self'", "manifest-src 'self'", "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');

const h = [
  '/*',
  `  Content-Security-Policy: ${csp}`,
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Permissions-Policy: geolocation=(), microphone=(), payment=(), usb=()',
  '  Cross-Origin-Opener-Policy: same-origin',
  '  Strict-Transport-Security: max-age=31536000',
  ...(target === 'staging' ? ['  X-Robots-Tag: noindex, nofollow'] : []),
  '', '/assets/*', '  Cache-Control: public, max-age=31536000, immutable',
  '', '/assets/files.json', '  ! Cache-Control', '  Cache-Control: no-store',
  '', '/sw.js', '  Cache-Control: no-cache',
  '', '/version.json', '  Cache-Control: no-store',
  '', '/app/*', '  Cache-Control: no-cache',
  ...(target === 'live' ? ['', '/app/caie-cracker.apk', '  Content-Type: application/vnd.android.package-archive'] : []),
  '',
];
for (const l of h) if (l.length > 2000) die('a header line is over the host limit of 2,000 characters');
writeFileSync(join(dist, '_headers'), h.join('\n'));
writeFileSync(join(dist, 'robots.txt'), target === 'main' ? 'User-agent: *\nAllow: /\n'
  : target === 'live' ? 'User-agent: *\nAllow: /$\nDisallow: /\n' : 'User-agent: *\nDisallow: /\n');
rmSync(hashFile, { force: true });
// Without a 404 page Cloudflare Pages answers every missing file with index.html, so an old tab asking for a replaced
// script would get a web page and keep it for a year.
if (!existsSync(join(dist, '404.html'))) writeFileSync(join(dist, '404.html'), '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found</title><p>This page isn\'t here. <a href="/">Open CAIE Cracker</a></p></html>\n');

// Staging: every request goes through the password gate first.
if (target === 'staging') copyFileSync(new URL('./staging/gate.js', import.meta.url), join(dist, '_worker.js'));

// The Android link file lists the certificates this site accepts: the pinned final one, else the test build's.
if (target === 'live') {
  const hex = (x) => String(x || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  const pin = readFileSync(new URL('../android/release-cert.sha256', import.meta.url), 'utf8').split('\n').filter((l) => !l.startsWith('#')).join('');
  let test = '';
  try { test = JSON.parse(readFileSync(join(dist, 'app/apk-info.json'), 'utf8')).cert_sha256; } catch { /* no APK */ }
  const cert = hex(pin) || hex(test);
  if (cert && cert.length !== 64) die('the Android certificate fingerprint is not a SHA-256');
  if (cert) {
    mkdirSync(join(dist, '.well-known'), { recursive: true });
    writeFileSync(join(dist, '.well-known/assetlinks.json'), JSON.stringify([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: cfg.android.package, sha256_cert_fingerprints: [cert.match(/../g).join(':')] },
    }], null, 2));
  } else console.log('No Android certificate yet: the link file is left out.');
}

// Keep the code files of the last two versions. File names carry a hash of their content, so nothing clashes; a tab
// opened before the release can still load its next screen instead of reloading in the middle of something.
if (target !== 'main') {
  const now = readdirSync(join(dist, 'assets'));
  const gens = [now];
  if (target === 'live') {
    try {
      const old = await (await fetch(`https://${t.address}/assets/files.json`, { signal: AbortSignal.timeout(15000) })).json();
      for (const list of (Array.isArray(old) ? old : []).slice(0, 2)) {
        const keep = [];
        for (const f of (Array.isArray(list) ? list : []).slice(0, 400)) {
          if (typeof f !== 'string' || !/^[\w.-]+-[\w-]{6,}\.(js|css|woff2?|png|svg|webp|json)$/.test(f)) continue;
          if (!existsSync(join(dist, 'assets', f))) {
            const res = await fetch(`https://${t.address}/assets/${f}`, { signal: AbortSignal.timeout(15000) });
            if (!res.ok) continue;
            writeFileSync(join(dist, 'assets', f), Buffer.from(await res.arrayBuffer()));
          }
          keep.push(f);
        }
        if (JSON.stringify(keep) !== JSON.stringify(now)) gens.push(keep);
      }
      console.log(`Kept ${gens.length - 1} earlier version(s) of the code files`);
    } catch { console.log('No earlier version to keep'); }
  }
  writeFileSync(join(dist, 'assets/files.json'), JSON.stringify(gens.slice(0, 3)));
}

console.log(`Host files ready for ${target}: https://${t.address}/`);
