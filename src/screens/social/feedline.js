// Fixed templates for feed items: students never type anything that others read.
import { subjectMeta } from '../../api.js';

const SERIES = { m: 'Feb/March', s: 'May/June', w: 'Oct/Nov' };
export function paperLabel(code) {
  const m = String(code || '').match(/_(m|s|w)(\d\d)_(?:qp_)?(\d)(\d?)/i);
  if (!m) return '';
  return `Paper ${m[3]} · 20${m[2]} ${SERIES[m[1].toLowerCase()]}`;
}
export const badgeName = (id) => String(id || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function feedLine(item) {
  const d = item.data || {};
  const subj = item.subject ? `${subjectMeta(item.subject).name}` : '';
  switch (item.kind) {
    case 'paper_done': {
      const p = paperLabel(d.paper);
      return `finished ${subj} ${p || 'a full paper'}`.trim() + (d.marks != null && d.max ? ` · ${d.marks}/${d.max}` : '');
    }
    case 'quiz_great': return `got ${d.pct}% on ${d.n} ${subj} questions`;
    case 'streak': return `reached a ${d.days} day streak`;
    case 'badge': return `earned ${badgeName(d.badge)}`;
    case 'duel_win': return d.me != null && d.them != null ? `won a ${subj} duel ${d.me}–${d.them}` : `won a ${subj} duel`;
    case 'new_best': return `set a new best in ${subj}`;
    case 'boss_full': return 'got full marks on the boss question';
    default: return 'practised';
  }
}
