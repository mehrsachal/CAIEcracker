// The main site: one light page with no scripts that sends students to the app.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const out = process.argv[2] || 'dist-main';
const cfg = JSON.parse(readFileSync(new URL('../site.config.json', import.meta.url), 'utf8'));
rmSync(out, { recursive: true, force: true }); mkdirSync(`${out}/fonts`, { recursive: true });
for (const f of ['favicon.ico', 'icon.svg', 'apple-touch-icon.png', 'icon-512.png', 'logo-light.svg', 'logo-dark.svg', 'fonts/nunito-600.woff2', 'fonts/nunito-900.woff2', 'fonts/OFL.txt']) cpSync(new URL(`../../public/${f}`, import.meta.url), `${out}/${f}`);
cpSync(new URL('../../public/mascot/nib-happy.svg', import.meta.url), `${out}/nib-happy.svg`);
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8').replaceAll('{{APP}}', `https://${cfg.live.address}/`).replaceAll('{{MAIN}}', `https://${cfg.main.address}/`);
if (/\{\{|<script/i.test(html)) throw new Error('main page: an unfilled address or a script');
writeFileSync(`${out}/index.html`, html);
console.log('Main site built');
