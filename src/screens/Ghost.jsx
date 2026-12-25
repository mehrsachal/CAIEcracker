// Ghost compare (E12) for the paper result screen, and the pre-exam radar line (E15) for Home in exam season.
// Ghost compare shows after the paper only (no live dots during it) and uses auto-marked and AI-checked marks.
import { useEffect, useState } from 'preact/hooks';
import { loadGhost, loadRadar } from '../api/arena.js';
import { subjectMeta } from '../api.js';

const fmtMarks = (n) => String(Math.round(Number(n) * 10) / 10);

export function ghostLines(g) {
  if (!g || !g.me) return [];
  const me = g.me;
  const out = [];
  const say = (who, them) => {
    const dm = Number(them.marks) - Number(me.marks);
    const dt = Number(them.minutes) - Number(me.minutes);
    const time = Math.abs(dt) < 1 ? 'in about the same time' : `${Math.abs(dt)} min ${dt < 0 ? 'faster' : 'slower'}`;
    const marks = Math.abs(dm) < 0.5 ? 'with the same marks' : `and ${fmtMarks(Math.abs(dm))} mark${Math.abs(dm) === 1 ? '' : 's'} ${dm > 0 ? 'higher' : 'lower'}`;
    return `${who} finished this paper ${time} ${marks}.`;
  };
  (g.friends || []).forEach((f) => out.push(say(f.name, f)));
  if (!out.length && g.average) out.push(say(`The average student (${g.average.n} tried it)`, g.average));
  if (out.length && Number(me.parts) > 0) out.push(`Counts auto-marked and AI-checked marks only (${fmtMarks(me.marks)} of ${fmtMarks(me.max)} for you).`);
  return out;
}

export function GhostCompare({ paperCode }) {
  const [g, setG] = useState(null);
  useEffect(() => { if (paperCode) loadGhost(paperCode).then(setG).catch(() => setG(null)); }, [paperCode]);
  const lines = ghostLines(g);
  if (!lines.length) return null;
  return (
    <div class="card ghost-compare">
      {lines.map((l, i) => <p class={i === lines.length - 1 && lines.length > 1 ? 'small muted' : ''}>{l}</p>)}
    </div>
  );
}

// "3,400 practising today · most missed: Kinematics". Home decides when to show it (exam season).
export function RadarLine({ subject }) {
  const [r, setR] = useState(null);
  useEffect(() => { loadRadar().then(setR).catch(() => setR(null)); }, []);
  if (!r || !r.practising_today) return null;
  const miss = subject && r.most_missed?.[subject];
  return (
    <p class="small muted radar-line">
      {Number(r.practising_today).toLocaleString()} practising today{miss ? ` · most missed in ${subjectMeta(subject).short}: ${miss.topic}` : ''}
    </p>
  );
}
