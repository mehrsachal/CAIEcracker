// Small SVG charts for the admin dashboard: thin marks, one axis, hover tooltips, a table view.
import { useState } from 'preact/hooks';

const W = 640;
const PAD = { l: 40, r: 12, t: 12, b: 24 };

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
const fmtNum = (v, unit) => (unit === '$' ? `$${Number(v).toFixed(Number(v) < 10 ? 2 : 0)}` : Number(v).toLocaleString());

function Axis({ max, h, unit }) {
  const ticks = [0, max / 2, max];
  return ticks.map((t) => {
    const y = PAD.t + (h - PAD.t - PAD.b) * (1 - t / max);
    return (
      <g>
        <line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} class="viz-grid" />
        <text x={PAD.l - 6} y={y + 4} text-anchor="end" class="viz-tick">{fmtNum(t, unit)}</text>
      </g>
    );
  });
}

function Tip({ tip }) {
  if (!tip) return null;
  return <div class="viz-tip" style={{ left: `${tip.x}%`, top: `${tip.y}px` }}>{tip.lines.map((l) => <div>{l}</div>)}</div>;
}

/** Line chart: series = [{ key, label, color, values: number[] }], labels = x labels. */
export function LineChart({ labels, series, h = 200, unit = '', title }) {
  const [tip, setTip] = useState(null);
  const n = labels.length;
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const x = (i) => PAD.l + ((W - PAD.l - PAD.r) * i) / Math.max(1, n - 1);
  const y = (v) => PAD.t + (h - PAD.t - PAD.b) * (1 - v / max);
  const step = Math.max(1, Math.ceil(n / 6));
  return (
    <figure class="viz">
      {title && <figcaption>{title}</figcaption>}
      {series.length > 1 && <div class="viz-legend">{series.map((s) => <span><i style={{ background: s.color }} />{s.label}</span>)}</div>}
      <div class="viz-wrap" onMouseLeave={() => setTip(null)}>
        <svg viewBox={`0 0 ${W} ${h}`} role="img" aria-label={title}>
          <Axis max={max} h={h} unit={unit} />
          {labels.map((l, i) => (i % step === 0 ? <text x={x(i)} y={h - 6} text-anchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} class="viz-tick">{l}</text> : null))}
          {series.map((s) => (
            <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
          ))}
          {labels.map((l, i) => (
            <rect x={x(i) - (W / n) / 2} y={0} width={W / n} height={h} fill="transparent"
              onMouseEnter={() => setTip({ x: (x(i) / W) * 100, y: 8, lines: [l, ...series.map((s) => `${s.label}: ${fmtNum(s.values[i], unit)}`)] })} />
          ))}
        </svg>
        <Tip tip={tip} />
      </div>
      <TableView labels={labels} series={series} unit={unit} />
    </figure>
  );
}

/** Bar chart for one series. */
export function BarChart({ labels, values, h = 180, color = 'var(--series-1)', unit = '', title, label = 'Value' }) {
  const [tip, setTip] = useState(null);
  const n = labels.length;
  const max = niceMax(Math.max(0, ...values));
  const bw = (W - PAD.l - PAD.r) / n;
  const y = (v) => PAD.t + (h - PAD.t - PAD.b) * (1 - v / max);
  const step = Math.max(1, Math.ceil(n / 12));
  return (
    <figure class="viz">
      {title && <figcaption>{title}</figcaption>}
      <div class="viz-wrap" onMouseLeave={() => setTip(null)}>
        <svg viewBox={`0 0 ${W} ${h}`} role="img" aria-label={title}>
          <Axis max={max} h={h} unit={unit} />
          {values.map((v, i) => {
            const bx = PAD.l + i * bw + 1;
            const top = y(v);
            const base = h - PAD.b;
            return (
              <g onMouseEnter={() => setTip({ x: ((bx + bw / 2) / W) * 100, y: 8, lines: [labels[i], `${label}: ${fmtNum(v, unit)}`] })}>
                <rect x={PAD.l + i * bw} y={0} width={bw} height={h} fill="transparent" />
                {v > 0 && <path d={`M${bx},${base} L${bx},${top + 4} Q${bx},${top} ${bx + 4},${top} L${bx + bw - 6},${top} Q${bx + bw - 2},${top} ${bx + bw - 2},${top + 4} L${bx + bw - 2},${base} Z`} fill={color} />}
              </g>
            );
          })}
          {labels.map((l, i) => (i % step === 0 ? <text x={PAD.l + i * bw + bw / 2} y={h - 6} text-anchor="middle" class="viz-tick">{l}</text> : null))}
        </svg>
        <Tip tip={tip} />
      </div>
      <TableView labels={labels} series={[{ label, values }]} unit={unit} />
    </figure>
  );
}

function TableView({ labels, series, unit }) {
  return (
    <details class="viz-table">
      <summary>Table</summary>
      <table>
        <thead><tr><th /> {series.map((s) => <th>{s.label}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr><td>{l}</td>{series.map((s) => <td>{fmtNum(s.values[i], unit)}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}
