// A short celebration for real peaks only (badge earned, new best, full paper, streak at 7-day multiples):
// a canvas burst of at most 900 ms and a 10 ms vibration where the device has one. Loaded on demand, so it
// costs nothing on ordinary results. Reduced motion: no burst, only the vibration.
const COLORS = ['#D4213D', '#FFC93C', '#1B2145', '#16A34A', '#2563EB'];
const MS = 900;

export function celebrate() {
  try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) { /* not allowed here */ }
  if (typeof window === 'undefined' || !document.body) return;
  if (typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  const ctx = c.getContext && c.getContext('2d');
  if (!ctx || !window.requestAnimationFrame) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth; const h = window.innerHeight;
  c.width = w * dpr; c.height = h * dpr;
  c.setAttribute('aria-hidden', 'true');
  c.style.cssText = `position:fixed;inset:0;width:${w}px;height:${h}px;pointer-events:none;z-index:9999`;
  document.body.appendChild(c);
  ctx.scale(dpr, dpr);
  const parts = Array.from({ length: 48 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 48 + Math.random() * 0.3; const v = 4 + Math.random() * 5;
    return { x: w / 2, y: h * 0.32, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 3, s: 4 + Math.random() * 4, r: Math.random() * 3, col: COLORS[i % COLORS.length] };
  });
  const t0 = performance.now();
  const frame = (t) => {
    const k = (t - t0) / MS;
    if (k >= 1) { c.remove(); return; }
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = 1 - k * k;
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.25; p.vx *= 0.98; p.r += 0.15;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.col; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
