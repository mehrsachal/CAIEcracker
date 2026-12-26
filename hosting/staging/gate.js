// The lock on the test site: a password page in front of every file. The password is a secret on the Cloudflare
// project (STAGING_PASSWORD) that Sachal types there. With none set, or one under 12 characters, nobody gets in.
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const hmac = async (key, text) => {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
};
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const DAYS = 30;
const safe = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", 'Strict-Transport-Security': 'max-age=31536000' };
const page = (note, status) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CAIE Cracker test site</title>
<style>body{font:17px/1.5 system-ui,sans-serif;max-width:22rem;margin:18vh auto;padding:0 1.25rem}input,button{font:inherit;width:100%;box-sizing:border-box;padding:.7rem;margin:.4rem 0;border-radius:10px;border:1px solid #889}button{background:#d4213d;color:#fff;border:0;font-weight:700}</style>
<h1>Test site</h1><p>${note}</p><form method="post" action="/__gate"><label>Password<input type="password" name="p" autocomplete="current-password" required></label><button>Open</button></form></html>`,
  { status, headers: { ...safe, 'Content-Type': 'text/html; charset=utf-8' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const want = env.STAGING_PASSWORD || '';
    if (want.length < 12) return page('This site is locked until its password is set in Cloudflare.', 401);
    if (request.method === 'POST' && url.pathname === '/__gate') {
      const len = Number(request.headers.get('content-length') || 0);
      const p = len > 0 && len < 2000 ? String((await request.formData()).get('p') || '') : '';
      if (!same(await hmac(want, p), await hmac(want, want))) { await new Promise((r) => setTimeout(r, 700)); return page('That password is not right.', 401); }
      const until = Date.now() + DAYS * 864e5;
      return new Response(null, { status: 303, headers: { ...safe, Location: '/', 'Set-Cookie': `__Host-cc_gate=${until}.${await hmac(want, `gate:${until}`)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Lax` } });
    }
    const m = /(?:^|;\s*)__Host-cc_gate=(\d{13})\.([0-9a-f]{64})/.exec(request.headers.get('Cookie') || '');
    if (m && Number(m[1]) > Date.now() && same(m[2], await hmac(want, `gate:${m[1]}`))) return env.ASSETS.fetch(request);
    return url.pathname === '/robots.txt' ? new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } }) : page('This is where changes are tried before they go live.', 401);
  },
};
