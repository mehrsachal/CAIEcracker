// Marking rules. MCQ and numeric answers are marked automatically; everything else is
// self-marked against the mark scheme points.

export function msPoints(q) {
  return (q.mark_scheme_blocks || []).filter((b) => b && (b.type === 'ms_point' || b.type === 'ms_alt' || b.type === 'text'));
}

export function isAuto(q) {
  const t = q.answer_type;
  const ca = q.correct_answer || {};
  if (t === 'mcq' && ca.option) return true;
  if (t === 'numeric' && typeof ca.value === 'number') return true;
  return false;
}

export function parseNumber(raw) {
  if (raw == null) return NaN;
  let s = String(raw).trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '').replace(/\u2212/g, '-');
  s = s.replace(/(?:\u00d7|x|\*)10\^?\(?([-+]?\d+)\)?/, 'e$1');
  const m = s.match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/);
  return m ? Number(m[0]) : NaN;
}

export function autoMark(q, answer) {
  const ca = q.correct_answer || {};
  const marks = q.marks || 1;
  if (q.answer_type === 'mcq') {
    const ok = !!answer && answer.option === ca.option;
    return { marks: ok ? marks : 0, correct: ok };
  }
  if (q.answer_type === 'numeric') {
    const v = parseNumber(answer && answer.value);
    if (!Number.isFinite(v)) return { marks: 0, correct: false };
    const tol = typeof ca.tolerance === 'number' ? ca.tolerance : Math.abs(ca.value) * 0.02;
    const ok = Math.abs(v - ca.value) <= tol + 1e-12;
    return { marks: ok ? marks : 0, correct: ok };
  }
  return null;
}

export function answerText(q) {
  const ca = q.correct_answer || {};
  if (ca.option) return `Option ${ca.option}`;
  if (typeof ca.value === 'number') return `${ca.value}${ca.unit ? ' ' + ca.unit : ''}`;
  if (ca.expression) return ca.expression;
  if (ca.text) return ca.text;
  if (ca.items) return Object.entries(ca.items).map(([k, v]) => `${k}: ${v}`).join('; ');
  return '';
}
