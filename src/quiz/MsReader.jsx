// Readable mark schemes (design spec 10): each row of Cambridge's own mark scheme picture becomes a card, with its
// answer crop at about real size, its mark code beside it, and examiner guidance behind one toggle. All crops come
// from the one image. A block without a valid grid is drawn by the caller exactly as before.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { loadAsset } from '../api.js';

const CHIP = 44;
const GAP = 8;
const PAD = 10;
const GKEY = 'cc-ms-guidance';

const okBox = (b) => Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number' && n >= 0 && n <= 1) && b[2] > b[0] && b[3] > b[1];

// Grid entries come from the paper bank's script; anything odd means "show the full strip".
export function gridOf(b) {
  const g = b && b.grid;
  if (!g || g.v !== 1 || !Array.isArray(g.rows) || !g.rows.length || !(b.w > 0) || !(b.h > 0)) return null;
  for (const r of g.rows) {
    if (!r || typeof r !== 'object') return null;
    if (!r.a && !r.m && !r.g) return null;
    for (const k of ['a', 'm', 'g']) if (r[k] != null && !okBox(r[k])) return null;
  }
  return g;
}

function Crop({ src, b, box, s, label, cls = 'ms-crop' }) {
  const [x0, y0, x1, y1] = box;
  const W = b.w * s, H = b.h * s;
  return (
    <div class={cls} role="img" aria-label={label} style={`width:${((x1 - x0) * W).toFixed(1)}px;height:${((y1 - y0) * H).toFixed(1)}px`}>
      {src && <img src={src} alt="" decoding="async" draggable={false} style={`width:${W.toFixed(1)}px;height:${H.toFixed(1)}px;left:${(-x0 * W).toFixed(1)}px;top:${(-y0 * H).toFixed(1)}px`} />}
    </div>
  );
}

function Chip({ src, b, box, s, n }) {
  const cw = (box[2] - box[0]) * b.w, ch = (box[3] - box[1]) * b.h;
  const cs = Math.min(s, (CHIP - 6) / cw, 40 / ch);
  return <span class="ms-chip"><Crop src={src} b={b} box={box} s={cs} label={`Mark code for row ${n}`} cls="ms-crop" /></span>;
}

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function Scheme({ b, grid, guidance }) {
  const [ref, width] = useWidth();
  const [src, setSrc] = useState(null);
  useEffect(() => { let on = true; loadAsset({ bucket: b.bucket || null, path: b.path || null, asset: b.asset || null }).then((u) => on && setSrc(u)).catch(() => {}); return () => { on = false; }; }, [b.path, b.asset]);
  const rows = grid.rows;
  // Before it can be measured (a closed panel), lay out for a small phone; the observer corrects it once shown.
  const inner = Math.max(120, (width || 360) - 2 * PAD);
  const ansW = (r) => (r.a ? (r.a[2] - r.a[0]) * b.w : 0);
  const widest = Math.max(1, ...rows.filter((r) => r.m).map(ansW));
  const sSide = Math.min(1.2, (inner - CHIP - GAP) / widest);
  const sFull = Math.min(1.2, inner / widest);
  const stacked = sSide < 0.8 * sFull;
  const s = stacked ? sFull : sSide;
  // A wide row (a merged heading, an equation) gets its own smaller scale so nothing runs under the chip or off the card.
  const fit = (box, room) => Math.min(s, room / Math.max(1, (box[2] - box[0]) * b.w));
  let n = 0;
  return (
    <div ref={ref} class="ms-reader">
      {rows.map((r) => {
        n++;
        if (r.m && !r.a && !r.g) {
          return <div class="ms-row ms-total"><span class="ms-total-label">Total</span><Chip src={src} b={b} box={r.m} s={s} n={n} /></div>;
        }
        const side = r.m && !stacked;
        const room = side ? inner - CHIP - GAP : inner;
        return (
          <div class={`ms-row ${side ? 'side' : 'stacked'}`}>
            {r.m && !side && <div class="ms-chip-line"><Chip src={src} b={b} box={r.m} s={s} n={n} /></div>}
            <div class="ms-main">
              {r.a && <Crop src={src} b={b} box={r.a} s={fit(r.a, room)} label={`Mark scheme row ${n}, answer`} />}
              {side && <Chip src={src} b={b} box={r.m} s={s} n={n} />}
            </div>
            {guidance && r.g && <div class="ms-guide"><Crop src={src} b={b} box={r.g} s={Math.min(s, fit(r.g, inner - 15))} label={`Mark scheme row ${n}, examiner guidance`} /></div>}
          </div>
        );
      })}
    </div>
  );
}

// blocks: the mark scheme's image blocks. Returns null when none has a usable grid, so the caller keeps today's view.
export function MsReader({ blocks, guidanceDefault = false }) {
  const withGrid = (blocks || []).map((b) => ({ b, grid: gridOf(b) }));
  const [guidance, setGuidance] = useState(() => {
    try { const v = localStorage.getItem(GKEY); return v == null ? guidanceDefault : v === '1'; } catch (_) { return guidanceDefault; }
  });
  if (!withGrid.some((x) => x.grid)) return null;
  const hasGuide = withGrid.some((x) => x.grid && x.grid.rows.some((r) => r.g));
  const flip = () => { const v = !guidance; setGuidance(v); try { localStorage.setItem(GKEY, v ? '1' : '0'); } catch (_) { /* private mode */ } };
  return (
    <div class="ms-read">
      {hasGuide && (
        <label class="ms-guide-toggle small"><input type="checkbox" checked={guidance} onChange={flip} /> Show examiner guidance</label>
      )}
      {withGrid.map(({ b, grid }) => (grid ? <Scheme b={b} grid={grid} guidance={guidance} /> : <FullStrip b={b} />))}
    </div>
  );
}

// A block without a grid inside an otherwise gridded scheme: the full picture, as before.
function FullStrip({ b }) {
  const [src, setSrc] = useState(null);
  useEffect(() => { let on = true; loadAsset({ bucket: b.bucket || null, path: b.path || null, asset: b.asset || null }).then((u) => on && setSrc(u)).catch(() => {}); return () => { on = false; }; }, [b.path, b.asset]);
  return <div class="ms-row ms-full">{src && <img src={src} alt={b.alt || 'Mark scheme'} style="width:100%" />}</div>;
}
