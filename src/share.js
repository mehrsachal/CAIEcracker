// Share cards drawn on the phone with the Canvas API (spec 07). No server, no network: text, shapes and
// numbers only, exported fresh (no EXIF). Seven templates, each in story (1080 × 1920) and square (1080 × 1080).
// Never drawn: real name (only @username), email, city, the question scan; school and flag only when the
// student switched them on for this share. Self-marked scores say so and get no percentile line.

const RED = '#D4213D';
const NAVY = '#1B2145';
const PENCIL = '#FFC93C';
const WHITE = '#FFFFFF';
const FONT = 'Nunito, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export const TEMPLATES = ['result', 'paper', 'streak', 'grid', 'subject_grid', 'duel', 'badge', 'invite', 'profile'];
const BG = { streak: RED, badge: RED, duel: RED, invite: RED, result: NAVY, paper: NAVY, grid: NAVY, subject_grid: NAVY };

function font(ctx, size, weight = 800) { ctx.font = `${weight} ${size}px ${FONT}`; }
function text(ctx, s, x, y, size, { weight = 800, color = WHITE, align = 'center', max } = {}) {
  font(ctx, size, weight);
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  let t = String(s ?? '');
  if (max) { while (t.length > 1 && ctx.measureText(t).width > max) t = t.slice(0, -2) + '…'; }
  ctx.fillText(t, x, y);
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function levelOf(m) { return !m ? 0 : m < 5 ? 1 : m < 15 ? 2 : m < 30 ? 3 : 4; }
const LEVEL_ALPHA = [0.14, 0.32, 0.5, 0.75, 1];

function drawGrid(ctx, days, cx, top, cell, color = WHITE) {
  const d = (days || []).slice(-35); while (d.length < 35) d.unshift(0);
  const gap = Math.round(cell * 0.22); const w = 5 * cell + 4 * gap;
  const x0 = cx - w / 2;
  d.forEach((m, i) => {
    const col = Math.floor(i / 7); const row = i % 7;
    ctx.globalAlpha = LEVEL_ALPHA[levelOf(m)]; ctx.fillStyle = color;
    roundRect(ctx, x0 + col * (cell + gap), top + row * (cell + gap), cell, cell, cell * 0.22); ctx.fill();
  });
  ctx.globalAlpha = 1;
  return 7 * cell + 6 * gap;
}
function drawFlame(ctx, cx, cy, s) {
  ctx.fillStyle = PENCIL; ctx.beginPath();
  ctx.moveTo(cx, cy - s); ctx.bezierCurveTo(cx + s * 0.9, cy - s * 0.2, cx + s * 0.7, cy + s * 0.8, cx, cy + s * 0.9);
  ctx.bezierCurveTo(cx - s * 0.7, cy + s * 0.8, cx - s * 0.9, cy - s * 0.1, cx - s * 0.15, cy - s * 0.45);
  ctx.bezierCurveTo(cx - s * 0.05, cy - s * 0.15, cx + s * 0.1, cy - s * 0.4, cx, cy - s); ctx.fill();
}
function drawLogo(ctx, W, top) {
  // Wordmark drawn as text so no image is fetched. The "C" carries the pencil-crack accent.
  font(ctx, 64, 900); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const a = 'CAIE ', b = 'Cracker';
  const wa = ctx.measureText(a).width; const wb = ctx.measureText(b).width;
  const x = (W - wa - wb) / 2;
  ctx.fillStyle = WHITE; ctx.fillText(a, x, top + 64);
  ctx.fillText(b, x + wa, top + 64);
  ctx.strokeStyle = PENCIL; ctx.lineWidth = 6; ctx.beginPath();
  ctx.moveTo(x + wa + 18, top + 14); ctx.lineTo(x + wa + 30, top + 34); ctx.lineTo(x + wa + 20, top + 46); ctx.stroke();
}

// d: { template, size: 'story'|'square', username, school, flag, showSchool, showFlag, domain, ...template fields }
export function drawCard(canvas, d) {
  const W = 1080; const H = d.size === 'square' ? 1080 : 1920;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const story = H > W;
  if (d.template === 'profile') return drawProfile(canvas, ctx, d, W, H, story);
  ctx.fillStyle = BG[d.template] || NAVY; ctx.fillRect(0, 0, W, H);
  const top = story ? 120 : 60;          // logo sits in the top safe band
  drawLogo(ctx, W, top);
  const mid = story ? 860 : 520;          // centre of the main element
  if (d.disclose) text(ctx, 'Credits for sharing · #ad', W / 2, top + 112, 32, { color: 'rgba(255,255,255,.8)', weight: 700, max: W - 140 });
  const sub = (s, dy, size = 48, color = WHITE, weight = 800) => text(ctx, s, W / 2, mid + dy, size, { color, weight, max: W - 140 });

  switch (d.template) {
    case 'result': {
      text(ctx, `${d.score}/${d.max}`, W / 2, mid + 60, story ? 300 : 240, { weight: 900 });
      sub([d.subject, d.topic].filter(Boolean).join(' · '), story ? 200 : 150);
      if (d.selfMarked) sub('self-marked', story ? 270 : 210, 36, PENCIL);
      else if (d.segmentLine) sub(d.segmentLine, story ? 270 : 210, 42, PENCIL);
      if (d.date) sub(d.date, story ? 340 : 265, 36);
      break;
    }
    case 'paper': {
      text(ctx, `${d.score}/${d.max}`, W / 2, mid + 40, story ? 240 : 200, { weight: 900 });
      if (d.grade) {
        font(ctx, 110, 900); const gw = ctx.measureText(d.grade).width + 80;
        ctx.fillStyle = PENCIL; roundRect(ctx, W / 2 - gw / 2, mid + 90, gw, 150, 75); ctx.fill();
        text(ctx, d.grade, W / 2, mid + 205, 110, { color: NAVY, weight: 900 });
      }
      sub([d.subject, d.paperLabel].filter(Boolean).join(' · '), story ? 340 : 300, 44);
      if (d.minutes) sub(`${Math.floor(d.minutes / 60) ? `${Math.floor(d.minutes / 60)} h ` : ''}${d.minutes % 60} min`, story ? 410 : 360, 40);
      if (d.selfMarked) sub('self-marked', story ? 470 : 410, 34, PENCIL);
      break;
    }
    case 'streak': {
      drawFlame(ctx, W / 2, mid - (story ? 120 : 110), story ? 180 : 130);
      text(ctx, String(d.days), W / 2, mid + (story ? 230 : 160), story ? 260 : 200, { weight: 900 });
      sub(`${d.days}-day study streak`, story ? 340 : 250, 56);
      if (d.grid) drawGrid(ctx, d.grid, W / 2, mid + (story ? 420 : 290), story ? 44 : 22);
      break;
    }
    case 'grid': {
      const cell = story ? 96 : 64;
      const h = drawGrid(ctx, d.grid, W / 2, mid - (7 * cell * 1.2) / 2 - 40, cell, '#FF5C74');
      const line = [d.minutes != null ? `${Math.floor(d.minutes / 60) ? `${Math.floor(d.minutes / 60)} h ` : ''}${Math.round(d.minutes % 60)} min this week` : null,
        d.streak ? `${d.streak}-day streak` : null].filter(Boolean).join(' · ');
      text(ctx, line, W / 2, mid - (7 * cell * 1.2) / 2 - 40 + h + 110, 52, { max: W - 140 });
      break;
    }
    case 'subject_grid': {
      const cells = d.cells || []; const n = cells.length || 1;
      const cols = Math.min(14, Math.ceil(Math.sqrt(n * 1.4))); const rows = Math.ceil(n / cols);
      const cell = Math.min(60, Math.floor((W - 160) / cols) - 8);
      const x0 = W / 2 - (cols * (cell + 8) - 8) / 2; const y0 = mid - (rows * (cell + 8)) / 2 - 40;
      const col = { untouched: 'rgba(255,255,255,.14)', missed: 'rgba(255,255,255,.3)', partial: PENCIL, earned: '#4ADE80', mastered: '#4ADE80' };
      cells.forEach((c, i) => { ctx.fillStyle = col[c] || col.untouched; roundRect(ctx, x0 + (i % cols) * (cell + 8), y0 + Math.floor(i / cols) * (cell + 8), cell, cell, 8); ctx.fill(); });
      text(ctx, `${d.subject} · ${d.mastered} of ${d.total} points mastered`, W / 2, y0 + rows * (cell + 8) + 100, 46, { max: W - 140 });
      break;
    }
    case 'duel': {
      if (d.bot) throw new Error('No card for practice bot matches');
      text(ctx, `${d.me}–${d.them}`, W / 2, mid + 60, story ? 260 : 220, { weight: 900 });
      [[W / 2 - 250, d.username, true], [W / 2 + 250, d.opponent || 'friend', false]].forEach(([x, n, win]) => {
        ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.arc(x, mid - 260, 90, 0, Math.PI * 2); ctx.fill();
        if (win) { ctx.strokeStyle = PENCIL; ctx.lineWidth = 10; ctx.stroke(); }
        text(ctx, String(n || '?').slice(0, 1).toUpperCase(), x, mid - 225, 100, { weight: 900 });
      });
      sub(`Won a ${d.subject || ''} duel vs ${d.opponent ? `@${d.opponent}` : 'a friend'}`.replace('  ', ' '), story ? 220 : 170, 50);
      break;
    }
    case 'badge': {
      const r = story ? 300 : 230;
      ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.beginPath(); ctx.arc(W / 2, mid - 80, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = PENCIL; ctx.lineWidth = 22; ctx.stroke();
      text(ctx, d.icon || '★', W / 2, mid - 80 + r * 0.33, r * 0.95, { weight: 900 });
      sub(d.name, story ? 330 : 230, 66, WHITE, 900);
      if (d.rule) sub(d.rule, story ? 410 : 300, 42);
      break;
    }
    case 'invite': {
      // Share and earn card: what the app is, and the student's invite code. No marks, no papers, no Cambridge marks.
      text(ctx, 'Past papers,', W / 2, mid - (story ? 170 : 150), story ? 110 : 92, { weight: 900 });
      text(ctx, 'one question at a time', W / 2, mid - (story ? 50 : 50), story ? 76 : 64, { weight: 900 });
      sub('O and A Level practice with marking', story ? 60 : 30, 44);
      if (d.inviteCode) {
        sub('Join with my code', story ? 200 : 140, 46);
        font(ctx, story ? 104 : 88, 900); const cw = ctx.measureText(d.inviteCode).width + 100;
        ctx.fillStyle = PENCIL; roundRect(ctx, W / 2 - cw / 2, mid + (story ? 240 : 170), cw, story ? 150 : 128, story ? 75 : 64); ctx.fill();
        text(ctx, d.inviteCode, W / 2, mid + (story ? 350 : 265), story ? 104 : 88, { color: NAVY, weight: 900 });
      }
      break;
    }
    default: throw new Error('Unknown card');
  }

  // Optional lines, only when switched on for this share.
  if (d.showCode && d.inviteCode && d.template !== 'invite') text(ctx, `Join with my code ${d.inviteCode}`, W / 2, H - (story ? 280 : 110), 44, { color: PENCIL, max: W - 140 });
  const extras = [d.showSchool && d.school ? d.school : null, d.showFlag && d.flagName ? d.flagName : null].filter(Boolean).join(' · ');
  if (extras) text(ctx, extras, W / 2, H - (story ? 360 : 150), 40, { max: W - 140 });
  // Footer in the bottom band: @username left, site right.
  if (d.username) text(ctx, `@${d.username}`, 70, H - (story ? 120 : 60), 40, { align: 'left', max: W / 2 - 80 });
  text(ctx, d.domain || 'caiecracker.com', W - 70, H - (story ? 120 : 60), 40, { align: 'right', max: W / 2 - 80 });
  return canvas;
}

// Profile card (spec 11 section 13): three styles (Dark, Light, Colour), avatar, @username and level, a big
// "time studying this week", the grid of the last 10 weeks (8 in Square) and up to 3 medals. No real name, no school
// unless switched on, never a photo. The avatar is drawn as its colour and first letter (no images on the card).
const STYLES = { dark: ['#0E1124', '#0E1124', WHITE, 'rgba(255,255,255,.72)'], light: ['#FAFAF7', '#FAFAF7', NAVY, 'rgba(27,33,69,.62)'] };
const MEDAL = [['#FFE08A', '#E0A400'], ['#F1F3F8', '#9AA2B4'], ['#F7C9A0', '#CD7F32']];
function drawProfile(canvas, ctx, d, W, H, story) {
  const pc = d.colours || ['#2F7CF6', '#8B5CF6'];
  const st = d.style === 'light' ? STYLES.light : d.style === 'colour' ? [pc[0], pc[1], WHITE, 'rgba(255,255,255,.8)'] : STYLES.dark;
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, st[0]); g.addColorStop(1, st[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const ink = st[2]; const soft = st[3];
  const t = (s, x, y, size, o = {}) => text(ctx, s, x, y, size, { color: ink, ...o });
  let y = story ? 170 : 90;
  // Wordmark, small, in the card's ink.
  font(ctx, 44, 900); ctx.textAlign = 'center'; ctx.fillStyle = ink; ctx.fillText('CAIE Cracker', W / 2, y);
  y += story ? 150 : 90;
  // Avatar, @username and level.
  const ar = story ? 90 : 70; const ax = 70 + ar;
  const ag = ctx.createLinearGradient(ax - ar, y - ar, ax + ar, y + ar); ag.addColorStop(0, pc[0]); ag.addColorStop(1, pc[1]);
  ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(ax, y + ar, ar, 0, Math.PI * 2); ctx.fill();
  text(ctx, (d.username || '?').slice(0, 1).toUpperCase(), ax, y + ar + ar * 0.36, ar, { weight: 900 });
  t(d.username ? `@${d.username}` : '', ax + ar + 40, y + ar - 6, story ? 64 : 54, { align: 'left', weight: 900, max: W - ax - ar - 110 });
  if (d.level) t(d.level === 'O' ? 'O Level' : 'A Level', ax + ar + 40, y + ar + 56, 40, { align: 'left', color: soft, weight: 700 });
  y += 2 * ar + (story ? 150 : 90);
  // The big number.
  const m = Math.max(0, Math.round(d.minutes || 0));
  const big = Math.floor(m / 60) ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
  t(big, W / 2, y + (story ? 120 : 90), story ? 190 : 140, { weight: 900 });
  y += story ? 200 : 140;
  t(['studying this week', d.streak ? `${d.streak}-day streak` : null].filter(Boolean).join(' · '), W / 2, y, story ? 48 : 40, { color: soft, weight: 700, max: W - 140 });
  y += story ? 90 : 50;
  // Grid: weeks as columns, oldest first.
  const weeks = story ? 10 : 8; const n = weeks * 7;
  const days = (d.grid || []).slice(-n); while (days.length < n) days.unshift(0);
  const gap = 10; const cell = Math.min(story ? 84 : 52, Math.floor((W - 160 - (weeks - 1) * gap) / weeks));
  const gw = weeks * cell + (weeks - 1) * gap; const x0 = (W - gw) / 2;
  days.forEach((v, i) => {
    ctx.globalAlpha = LEVEL_ALPHA[levelOf(v)]; ctx.fillStyle = d.style === 'light' ? RED : (d.style === 'colour' ? WHITE : '#FF5C74');
    roundRect(ctx, x0 + Math.floor(i / 7) * (cell + gap), y + (i % 7) * (cell + gap), cell, cell, cell * 0.22); ctx.fill();
  });
  ctx.globalAlpha = 1;
  y += 7 * cell + 6 * gap + (story ? 110 : 60);
  // Medals.
  const medals = (d.medals || []).slice(0, 3);
  if (medals.length && story) {
    const mr = 62; const step = 300; const mx0 = W / 2 - ((medals.length - 1) * step) / 2;
    medals.forEach((b, i) => {
      const cx = mx0 + i * step;
      ctx.fillStyle = i % 2 ? '#2F7CF6' : RED; ctx.beginPath(); ctx.moveTo(cx - 34, y - 70); ctx.lineTo(cx - 6, y - 70); ctx.lineTo(cx + 6, y - 10); ctx.lineTo(cx - 22, y - 10); ctx.fill();
      ctx.fillStyle = i % 2 ? '#22B573' : '#2F7CF6'; ctx.beginPath(); ctx.moveTo(cx + 34, y - 70); ctx.lineTo(cx + 6, y - 70); ctx.lineTo(cx - 6, y - 10); ctx.lineTo(cx + 22, y - 10); ctx.fill();
      const mg = ctx.createLinearGradient(cx - mr, y, cx + mr, y + 2 * mr); mg.addColorStop(0, MEDAL[i][0]); mg.addColorStop(1, MEDAL[i][1]);
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(cx, y + mr - 10, mr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, y + mr - 10, mr - 14, 0, Math.PI * 2); ctx.stroke();
      t(b.name || '', cx, y + 2 * mr + 46, 34, { weight: 800, max: step - 20 });
    });
  }
  const extras = [d.showSchool && d.school ? d.school : null, d.showFlag && d.flagName ? d.flagName : null].filter(Boolean).join(' · ');
  if (extras) t(extras, W / 2, H - (story ? 300 : 140), 38, { color: soft, max: W - 140 });
  // A small QR of the friend link takes the place of the "Join with CODE" line (spec 11 section 15).
  if (d.qrText && d.drawQr) {
    const qs = story ? 220 : 160; const qx = W - 70 - qs; const qy = H - (story ? 120 : 50) - qs;
    ctx.fillStyle = WHITE; roundRect(ctx, qx - 14, qy - 14, qs + 28, qs + 28, 22); ctx.fill();
    d.drawQr(ctx, d.qrText, qx, qy, qs);
    t('Scan to add me', qx - 24, qy + qs / 2 + 14, 36, { align: 'right', color: soft, weight: 800 });
  } else if (d.showCode && d.inviteCode) t(`Join with ${d.inviteCode}`, W / 2, H - (story ? 200 : 80), 48, { weight: 900, color: d.style === 'light' ? RED : PENCIL, max: W - 140 });
  if (d.disclose) t('Credits for sharing · #ad', W / 2, H - (story ? 130 : 40), 30, { color: soft, weight: 700 });
  return canvas;
}

export async function cardBlob(d) {
  try { if (document.fonts?.ready) await document.fonts.ready; } catch (_) { /* draw with fallback font */ }
  const c = document.createElement('canvas');
  drawCard(c, d);
  const jpeg = ['result', 'paper', 'duel'].includes(d.template);
  return new Promise((res) => c.toBlob((b) => res(b), jpeg ? 'image/jpeg' : 'image/png', jpeg ? 0.9 : undefined));
}
