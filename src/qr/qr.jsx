// Friend QR code (design spec 11 section 15), drawn on the phone: no outside QR service. Loaded only on My code,
// the code page and the share sheet. Error correction H, so the avatar can sit in the middle.
import qrcode from 'qrcode-generator';
import { AvatarArt } from '../avatars.jsx';

export function friendLink(token) { return `${location.origin}${location.pathname}#/f/${token}`; }

// The code's squares: { n, dark(r, c) }.
export function qrMatrix(text) {
  const q = qrcode(0, 'H');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return { n, dark: (r, c) => q.isDark(r, c) };
}

// Draws into a canvas context at (x, y), size s; used by the share card.
export function drawQr(ctx, text, x, y, s, ink = '#1B2145', bg = '#FFFFFF') {
  const m = qrMatrix(text); const q = s / (m.n + 2);
  ctx.fillStyle = bg; ctx.fillRect(x, y, s, s);
  ctx.fillStyle = ink;
  for (let r = 0; r < m.n; r += 1) for (let c = 0; c < m.n; c += 1) if (m.dark(r, c)) ctx.fillRect(x + (c + 1) * q, y + (r + 1) * q, Math.ceil(q), Math.ceil(q));
}

// One SVG path, crisp at any size. The avatar covers the middle (within what error correction H repairs).
export function QrCode({ text, size = 260, avatar = null, name = '' }) {
  if (!text) return <div class="qr-empty" style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true" />;
  const m = qrMatrix(text);
  let d = '';
  for (let r = 0; r < m.n; r += 1) for (let c = 0; c < m.n; c += 1) if (m.dark(r, c)) d += `M${c + 1} ${r + 1}h1v1h-1z`;
  const w = m.n + 2;
  return (
    <div class="qr-box" style={{ width: `${size}px`, height: `${size}px` }}>
      <svg viewBox={`0 0 ${w} ${w}`} width={size} height={size} role="img" aria-label="Your friend code" shape-rendering="crispEdges">
        <rect width={w} height={w} fill="#fff" /><path d={d} fill="#1B2145" />
      </svg>
      {avatar !== undefined && <span class="qr-av"><AvatarArt k={avatar} name={name} size={Math.round(size * 0.2)} ring="#fff" /></span>}
    </div>
  );
}
