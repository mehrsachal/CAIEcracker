// Result-screen lines from the engine (spec 03 §result, C1, C5, C9, C10). Everything comes in the
// pp_complete_session response under `engine`; this makes no calls of its own.
import { subjectMeta } from '../api.js';
import { examTimerOn } from '../marketing/lazy.jsx';
import { Ring } from '../ui.jsx';
import { badgeCaption, countdownCaption, examName } from './home.jsx';
import { BadgeIcon } from '../icons-more.jsx';
import './engine.css';

export function predictedLine(engine) {
  const p = engine?.predicted;
  if (!p) return null;
  if (p.status !== 'ok') return { title: `${p.paper} · ${Number(p.score)}/${Number(p.max)}`, text: 'Not enough data for a grade yet: grade boundaries for this paper are not in the app.' };
  const sg = engine.subject_grade || {};
  const subj = subjectMeta(p.subject).name;
  const rolling = sg.current?.grade ? `${subj}: ${sg.current.grade}${sg.previous?.grade && sg.previous.grade !== sg.current.grade ? ` (was ${sg.previous.grade})` : ''}` : null;
  return {
    title: `${p.paper} · ${Number(p.score)}/${Number(p.max)} ≈ ${p.grade}`,
    text: [p.next_grade ? `${p.next_grade} from ${p.next_mark} marks` : null, rolling].filter(Boolean).join(' · '),
    note: p.checked_share < 1 ? 'Some marks were marked by you, so this is a guide.' : null,
  };
}

// At most `max` line cards, in the engine's priority order. The first quiz shows no peer line.
export function ResultLines({ engine, max = 3, onPractise }) {
  if (!engine) return null;
  const pl = predictedLine(engine);
  const lines = (engine.lines || []).filter((l) => !(engine.first_quiz && l.kind === 'peer')).slice(0, max);
  return (
    <div class="eng-lines">
      {pl && (
        <section class="card eng-line">
          <div><b>{pl.title}</b>{pl.text && <p class="small muted">{pl.text}</p>}{pl.note && <p class="tiny muted">{pl.note}</p>}</div>
        </section>
      )}
      {lines.map((l) => {
        if (l.kind === 'badge') {
          return <section class="card eng-line"><span class="eng-badge-icon" aria-hidden="true"><BadgeIcon badge={l.badge} size={28} /></span><div><b>{l.badge.name} earned</b><p class="small muted">{l.badge.description}</p></div></section>;
        }
        if (l.kind === 'peer') {
          return (
            <section class="card eng-line"><div class="eng-row-text"><p>{l.text}</p>
              {l.action && onPractise && <button type="button" class="link-btn" onClick={() => onPractise(l.action)}>{l.action.label}</button>}</div></section>
          );
        }
        if (l.kind === 'countdown') {
          if (!examTimerOn()) return null;
          const cd = l.countdown;
          return <section class="card eng-line"><div>{cd.days > 1 && <b>{cd.days} </b>}{countdownCaption(cd) || examName(cd)}</div></section>;
        }
        if (l.kind === 'next_badge') {
          return (
            <section class="card eng-line">
              <Ring value={l.badge.progress} size={44} stroke={5} color="var(--pencil, var(--orange))"><span aria-hidden="true"><BadgeIcon badge={l.badge} size={20} /></span></Ring>
              <div>{badgeCaption(l.badge)}</div>
            </section>
          );
        }
        return null;
      })}
    </div>
  );
}

export { nextActionCfg } from './home.jsx';
