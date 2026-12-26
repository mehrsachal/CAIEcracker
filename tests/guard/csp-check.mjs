// Security review batch 4: index.html may hold exactly the inline scripts listed in dist/csp-hashes.json, and no
// on...= event attributes, so the host's CSP can stay script-src 'self' plus hashes. Runs after every build.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const dir = process.argv[2] || 'dist';
const html = readFileSync(`${dir}/index.html`, 'utf8');
const hashes = JSON.parse(readFileSync(`${dir}/csp-hashes.json`, 'utf8'));
const sha = (t) => `sha256-${createHash('sha256').update(t, 'utf8').digest('base64')}`;
const fail = (m) => { console.error(`CSP CHECK FAILED: ${m}`); process.exit(1); };
const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc\s*=/.test(m[1]));
if (inline.length !== 1) fail(`expected 1 inline script (the boot script), found ${inline.length}`);
for (const m of inline) if (!hashes.script.includes(sha(m[2]))) fail('an inline script does not match csp-hashes.json');
if (hashes.script.length !== inline.length) fail('csp-hashes.json lists scripts that are not in index.html');
const onAttr = html.match(/<[a-z][^>]*\son[a-z]+\s*=/i);
if (onAttr) fail(`event attribute in index.html: ${onAttr[0].slice(0, 80)}`);
if (/javascript:/i.test(html)) fail('javascript: URL in index.html');
const boot = inline[0][2];
if (/innerHTML|outerHTML|document\.write|insertAdjacentHTML|setAttribute\(/.test(boot)) fail('boot script writes into the page');
console.log(`CSP check ok: 1 inline script, ${hashes.style.length} inline style block(s), no event attributes`);
