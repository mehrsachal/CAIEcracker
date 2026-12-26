// Pieces of the profile page (design spec 11 sections 13-14): medals, the 15-week time grid and subject tiles.
import { subjectMeta } from '../../api.js';
import { SubjectTile } from '../../kit.jsx';
import { BadgeIcon } from '../../icons-more.jsx';
import { levelOf, minutesLabel } from './common.jsx';

const METAL = [['#FFE08A', '#E0A400', '#B57F00'], ['#F1F3F8', '#B9C0CF', '#8A93A6'], ['#F7C9A0', '#CD7F32', '#9A5A20']];
const RIBBON = [['#D4213D', '#2F7CF6'], ['#2F7CF6', '#22B573'], ['#8B5CF6', '#F08A24']];

// A medal: two-tone ribbon, metal disc, white emblem. i picks gold, silver or bronze.
export function Medal({ badge, i = 0, size = 64 }) {
  const m = METAL[i % 3]; const r = RIBBON[i % 3]; const id = `md${i}${(badge?.id || '').replace(/[^a-z0-9]/g, '')}`;
  return (
    <span class="medal" style={{ width: `${size}px`, height: `${Math.round(size * 1.25)}px` }} aria-hidden="true">
      <svg viewBox="0 0 64 80" width={size} height={Math.round(size * 1.25)}>
        <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color={m[0]} /><stop offset=".55" stop-color={m[1]} /><stop offset="1" stop-color={m[2]} /></linearGradient></defs>
        <path d="M18 0h12l6 22h-12Z" fill={r[0]} /><path d="M34 0h12l-6 22h-12Z" fill={r[1]} />
        <circle cx="32" cy="50" r="26" fill={`url(#${id})`} /><circle cx="32" cy="50" r="20" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2" />
      </svg>
      <span class="medal-ic"><BadgeIcon badge={badge} size={Math.round(size * 0.34)} /></span>
    </span>
  );
}

// GitHub-style: weeks as columns, days as rows, oldest first. Up to 15 weeks of minutes.
export function TimeGrid({ days, weeks = 15, label = 'Time studying' }) {
  const n = weeks * 7;
  const d = Array.isArray(days) ? days.slice(-n) : [];
  while (d.length < n) d.unshift(0);
  const active = d.filter((x) => x > 0).length;
  return (
    <div class="tgrid-wrap">
      <div class="tgrid" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }} role="img" aria-label={`${label}: ${active} of the last ${n} days`}>
        {d.map((m) => <i class={`l${levelOf(m)}`} />)}
      </div>
      <div class="tgrid-key" aria-hidden="true"><span>Less</span>{[0, 1, 2, 3, 4].map((l) => <i class={`l${l}`} />)}<span>More</span></div>
    </div>
  );
}

export function MiniGrid({ days }) {
  const d = Array.isArray(days) ? days.slice(-35) : [];
  while (d.length < 35) d.unshift(0);
  return <div class="tgrid mini" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }} aria-hidden="true">{d.map((m) => <i class={`l${levelOf(m)}`} />)}</div>;
}

export function SubjectTiles({ subjects }) {
  if (!subjects?.length) return null;
  return (
    <div class="subj-tiles">
      {subjects.map((s) => {
        const meta = subjectMeta(s.subject);
        return (
          <div class="subj-tile2">
            <div class="st-top"><SubjectTile subject={s.subject} size={30} /><b>{meta.name}</b></div>
            <small class="muted">{s.week_min != null ? `${minutesLabel(s.week_min || 0)} this week` : ''}{s.pct != null ? `${s.week_min != null ? ' · ' : ''}${s.pct}% right` : ''}</small>
            {s.grid && <MiniGrid days={s.grid} />}
          </div>
        );
      })}
    </div>
  );
}
