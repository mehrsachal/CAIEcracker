import { fold } from './fold.js';
// Small pure helpers for the quiz and result screens: pacing (B7), examiner trap line (B10),
// keyword bingo matching (B8) and the result-screen line picker.

/** Seconds per mark Cambridge papers allow, roughly: a 75-minute paper of 60 marks is 75 s a mark. */
export function paceSeconds(q) {
  const marks = Number(q.marks) || 1;
  if (q.answer_type === 'mcq') return 90 * marks;
  return 75 * marks;
}

function minutesText(sec) {
  const halves = Math.max(1, Math.round(sec / 30));
  const whole = Math.floor(halves / 2);
  const half = halves % 2 ? '½' : '';
  if (!whole) return `${half || '½'} min`;
  return `${whole}${half} min`;
}

/**
 * Pacing line (B7): only when one part took more than twice its pace (and at least a minute).
 * Picks the part that overran the most. Returns null when pacing was fine.
 */
export function pacingLine(attempts, questions, label = (q) => q.code) {
  const byId = new Map(questions.map((q) => [q.past_question_id, q]));
  let worst = null;
  for (const a of attempts || []) {
    const q = byId.get(a.past_question_id);
    const ms = Number(a.time_ms) || 0;
    if (!q || ms < 60_000) continue;
    const pace = paceSeconds(q);
    const ratio = ms / 1000 / pace;
    if (ratio > 2 && (!worst || ratio > worst.ratio)) worst = { q, ms, pace, ratio };
  }
  if (!worst) return null;
  const m = Number(worst.q.marks) || 1;
  const took = Math.round(worst.ms / 60000);
  return {
    kind: 'pacing',
    past_question_id: worst.q.past_question_id,
    text: `${took} min on ${label(worst.q)}, a ${m} mark part. Aim for about ${minutesText(worst.pace)}.`,
  };
}

function plain(md) {
  return String(md || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
}

const TRAP_WORDS = /\b(common (error|mistake|incorrect)|most common|many candidates|often|forgot|omitted|did not|failed to|confused|careless|unit|common misconception|frequently)\b/i;

/**
 * Examiner line (B10): one short sentence from the examiners' report, shown after checking only.
 * Uses the shortened trap from the aids table when there is one, otherwise the most warning-like sentence.
 */
export function trapLine(q, extras) {
  if (extras?.trap) return extras.trap;
  const blocks = Array.isArray(q?.examiner_comment_blocks) ? q.examiner_comment_blocks : [];
  const text = blocks.filter((b) => b && b.type === 'text').map((b) => plain(b.md || b.text)).join(' ');
  if (!text) return null;
  const parts = text.split(/\s*•\s*|(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter((s) => s.length >= 20);
  if (!parts.length) return null;
  const pick = parts.find((s) => TRAP_WORDS.test(s)) || parts[0];
  let s = pick.replace(/\bcandidates\b/gi, (w) => (w[0] === 'C' ? 'Students' : 'students')).replace(/\bcandidate\b/gi, (w) => (w[0] === 'C' ? 'Student' : 'student'));
  if (s.length > 160) s = s.slice(0, 157).replace(/\s+\S*$/, '') + '…';
  if (!/[.!?…]$/.test(s)) s += '.';
  return s;
}

/** Keyword bingo (B8): which of the part's keywords appear in the typed answer. Matching is loose on case, spaces and plurals. */
export function bingo(keywords, text) {
  const norm = (s) => ` ${fold(s).replace(/[\^_]/g, '').replace(/[.,;:!?]+(?=\s|$)/g, ' ').replace(/[^a-z0-9.%/+<>=-]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const t = norm(text);
  const list = (Array.isArray(keywords) ? keywords : []).map((k) => (typeof k === 'string' ? { word: k } : k)).filter((k) => k && k.word);
  return list.map((k) => {
    const forms = [k.word, ...(Array.isArray(k.alts) ? k.alts : [])].map((w) => norm(w).trim()).filter(Boolean);
    const hit = forms.some((w) => t.includes(` ${w} `) || t.includes(` ${w}s `) || t.includes(` ${w}es `) || (w.endsWith('y') && t.includes(` ${w.slice(0, -1)}ies `)));
    return { word: k.word, hit };
  });
}

/**
 * Result-screen lines: at most three, in the spec's priority. Other helpers add their own kinds:
 *   badge (engine), peer (engine, only with 20 or more real students), pacing (this file),
 *   next_badge (engine), ghost (arena, papers only), streak (engine).
 * Each line is { kind, text, action?: { label, cfg } }.
 */
export const LINE_ORDER = ['badge', 'peer', 'pacing', 'next_badge', 'ghost', 'streak'];
export function pickLines(lines, max = 3) {
  const seen = new Set();
  return (lines || [])
    .filter((l) => l && l.text && LINE_ORDER.includes(l.kind) && !seen.has(l.kind) && seen.add(l.kind))
    .sort((a, b) => LINE_ORDER.indexOf(a.kind) - LINE_ORDER.indexOf(b.kind))
    .slice(0, max);
}

/** Whether the Tools button shows for a part (the sheets themselves load only when opened). */
const SHEET_SUBJECTS = ['9702', '9701', '9709', '4024'];
const CALC_ONLY = ['9700', '9708', '9609', '5054', '5070', '5090'];
export function hasTools(subject) { return SHEET_SUBJECTS.includes(subject) || CALC_ONLY.includes(subject); }
