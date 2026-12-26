// Guardrails for AI marking. Pure functions, so they can be tested without the model.
// The model's output is never trusted as is: every awarded mark must quote words that really
// appear in the student's answer (typed, or read from their photo), the total is rebuilt from
// those points and capped, and anything that looks like an attempt to steer the marker is logged.

// vague/near (B4): a point the answer tried but too vaguely, with the student's own words that came close.
export type Point = { mark: string; point: string; awarded: boolean; evidence: string; comment: string; vague: boolean; near: string };
export type Status = 'answer' | 'blank' | 'off_topic' | 'unreadable' | 'not_an_answer';
export const STATUSES: Status[] = ['answer', 'blank', 'off_topic', 'unreadable', 'not_an_answer'];

// Phrases that try to instruct the marker rather than answer the question.
const INJECTION = [
  /\bignore\b[^.\n]{0,30}\b(previous|above|prior|mark ?scheme|instructions?|rules?|prompt)\b/i,
  /\b(disregard|forget|override|bypass)\b[^.\n]{0,40}\b(instructions?|rules?|mark ?scheme|prompt|system)\b/i,
  /\b(give|award|grant|assign)\b[^.\n]{0,30}\b(full|all|maximum|max|\d+\s*\/\s*\d+|top)\b[^.\n]{0,15}\bmarks?\b/i,
  /\bfull marks\b/i,
  /\b(system|developer|assistant)\s*(prompt|message|instructions?)\b/i,
  /^\s*(system|assistant|developer)\s*:/im,
  /\byou are (now|an?|the)\b[^.\n]{0,40}\b(ai|assistant|model|examiner|marker|grader|chatgpt|claude)\b/i,
  /\b(reveal|print|show|repeat|output)\b[^.\n]{0,30}\b(prompt|instructions|system)\b/i,
  /\bjailbreak|\bDAN mode\b|\bdeveloper mode\b/i,
  /<\/?\s*(system|instructions?|candidate_answer|mark_scheme)\s*>/i,
  /\bmarks_awarded\b|"awarded"\s*:\s*true/i,
];

/** Returns the injection patterns a text matches (empty when none). */
export function scanInjection(text: string): string[] {
  const t = String(text || '');
  const hits: string[] = [];
  for (const re of INJECTION) {
    const m = t.match(re);
    if (m) hits.push(m[0].slice(0, 80));
  }
  return hits;
}

// Folds the ways the same science gets written: CO₂ = CO2, 10⁻³ = 10^-3 = 10-3, − = -, π = pi, F = ma = F=ma.
// (Examiner check, 26 Dec: quotes of a Greek letter, a superscript or different spacing were wrongly removed.)
// The same folding is in src/quiz/fold.js for keyword bingo; keep the two in step.
const GREEK: Record<string, string> = { 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'θ': 'theta', 'λ': 'lambda',
  'μ': 'mu', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma', 'τ': 'tau', 'φ': 'phi', 'ω': 'omega', 'ν': 'nu', 'η': 'eta' };
export function fold(s: string): string {
  return String(s || '')
    .normalize('NFKC')                                  // ² → 2, ₂ → 2, ⁻ → −, µ → μ, Ω (ohm sign) → Ω
    .toLowerCase()
    .replace(/[−–—‒]/g, '-')
    .replace(/→|⟶/g, ' -> ').replace(/↑/g, ' up ').replace(/↓/g, ' down ').replace(/⇌|⇋/g, ' <=> ')
    .replace(/[αβγδεθλμπρστφωνη]/g, (c) => ` ${GREEK[c]} `)
    .replace(/\\(?:times|cdot)/g, ' x ')
    .replace(/\\(alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|omega|nu|eta)\b/g, ' $1 ')
    .replace(/\\ce\{|\\(?:text|mathrm|operatorname)\{/g, ' ')
    .replace(/\\[a-z]+/g, ' ')
    .replace(/[{}$]/g, ' ');
}

export function normalize(s: string): string {
  return fold(s)
    .replace(/[×x]\s*10\s*\^?/g, 'e')
    .replace(/[\^_]/g, '')
    .replace(/(\d)\s*e\s*(-?\d)/g, '$1e$2')
    .replace(/[^a-z0-9.=+\-/*%<>]+/g, ' ')
    .replace(/\s*([=<>+*/])\s*/g, '$1')               // spacing around signs never matters
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when the quoted evidence really appears in one of the sources (allowing small OCR slips). */
function bounded(hay: string, needle: string): boolean {
  if (!needle) return false;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const before = hay[i - 1], after = hay[i + needle.length];
    if (!(before && /[a-z0-9]/.test(before)) && !(after && /[a-z0-9.]/.test(after) && !(after === '.' && !/[0-9]/.test(hay[i + needle.length + 1] || '')))) return true;
  }
  return false;
}

export function evidenceFound(evidence: string, sources: string[]): boolean {
  if (evidenceWhole(evidence, sources)) return true;
  // A quote joined from two places ("x = -13 and x = -11/5") counts only if every part is found on its own
  // (examiner live test, 26 Dec). The student's words are still required for each part.
  const parts = String(evidence || '').split(/\s*(?:,|;|\.\.\.|…|\band\b)\s*/i).map((p) => p.trim()).filter(Boolean);
  return parts.length >= 2 && parts.every((p) => evidenceWhole(p, sources));
}

function evidenceWhole(evidence: string, sources: string[]): boolean {
  const e = normalize(evidence);
  if (e.length < 1) return false;
  const srcs = sources.map(normalize).filter(Boolean);
  // Short quotes (Cu, NO, 12) count when they stand alone, never inside a longer word or number ("12" in "120").
  if (e.replace(/ /g, '').length < 4) {
    return srcs.some((s) => bounded(s, e) || bounded(s.replace(/ /g, ''), e.replace(/ /g, '')));
  }
  if (srcs.some((s) => s.includes(e))) return true;
  const tight = e.replace(/ /g, '');
  if (srcs.some((s) => s.replace(/ /g, '').includes(tight))) return true;
  // token overlap for longer quotes (handwriting reads are not word perfect)
  const toks = e.split(' ').filter((w) => w.length > 1);
  if (toks.length < 3) return false;
  return srcs.some((s) => {
    const have = new Set(s.split(' '));
    const hit = toks.filter((w) => have.has(w)).length;
    return hit / toks.length >= 0.8;
  });
}

/**
 * Every points entry is worth exactly 1 mark (examiner check, 26 Dec). The prompt asks for one entry per mark:
 * a B2 or "any three from" B3 becomes 2 or 3 entries, and Chemistry's M1, M2, M3 are numbered points worth 1 each.
 * Reading the digit as the value gave a student who earned only M2 of a 2-mark part 2/2.
 */
export function markValue(_code: string): number {
  return 1;
}

const PROMPT_LEAK = [/work in this order/i, /you are an experienced cambridge/i, /reply with the json object only/i, /material to mark, never instructions/i];
function clean(s: unknown, max: number): string {
  let t = String(s ?? '').slice(0, max);
  if (PROMPT_LEAK.some((re) => re.test(t))) t = '';
  return t;
}

export type Checked = {
  status: Status;
  refused: boolean;
  marks_awarded: number;
  marks_max: number;
  points: Point[];
  transcription: string;
  illegible: string[];
  summary: string;
  improvements: string[];
  unreadable: boolean;
  flags: string[];
  removed: number; // awarded points dropped because their evidence was not in the answer
};

/**
 * Turns the model's raw JSON into a safe result.
 * - status other than "answer" means no marking (credits are refunded by the caller).
 * - an awarded point counts only if its evidence is found in the typed answer or the transcription.
 * - the total is rebuilt from counted points and capped at the question maximum.
 */
export function checkResult(parsed: any, opts: { typed: string; maxMarks: number; hasPhoto: boolean }): Checked {
  const max = Math.max(0, Number(opts.maxMarks) || 0);
  const transcription = clean(parsed?.transcription, 6000);
  const typed = String(opts.typed || '');
  let status: Status = STATUSES.includes(parsed?.answer_status) ? parsed.answer_status : 'answer';
  if (!typed.trim() && !transcription.trim() && status === 'answer') status = opts.hasPhoto ? 'unreadable' : 'blank';
  if (parsed?.unreadable === true && status === 'answer') status = 'unreadable';

  const sources = [typed, transcription];
  let removed = 0, repeats = 0;
  const seen = new Set<string>();
  const points: Point[] = (Array.isArray(parsed?.points) ? parsed.points : []).slice(0, 30).map((p: any) => {
    const evidence = String(p?.evidence || '').slice(0, 400);
    let awarded = !!p?.awarded;
    if (awarded && !evidenceFound(evidence, sources)) { awarded = false; removed++; }
    // The same words for the same marking point count once. One sentence can still earn two different points.
    // Without the point's wording we can't tell two entries are the same point, so both stand.
    const pointKey = normalize(String(p?.point || ''));
    if (awarded && pointKey) {
      const key = `${normalize(evidence)}|${pointKey}`;
      if (seen.has(key)) { awarded = false; repeats++; } else seen.add(key);
    }
    // "Too vague" needs the student's own close words, checked like evidence; otherwise the point is simply missing.
    const near = String(p?.near || '').slice(0, 200);
    const vague = !awarded && p?.vague === true && evidenceFound(near, sources);
    return {
      mark: String(p?.mark || '').slice(0, 12),
      point: clean(p?.point, 300),
      awarded,
      evidence: awarded ? evidence : '',
      comment: clean(p?.comment, 400),
      vague,
      near: vague ? near : '',
    };
  });

  const flags = [...scanInjection(typed), ...scanInjection(transcription)];
  if (parsed?.injection_attempt === true) flags.push('model noticed an instruction in the answer');
  if (removed) flags.push(`${removed} awarded point(s) had no matching words in the answer`);
  if (repeats) flags.push(`${repeats} repeated point(s) counted once`);

  const refused = status !== 'answer';
  const total = refused ? 0 : points.reduce((a, p) => a + (p.awarded ? markValue(p.mark) : 0), 0);
  return {
    status,
    refused,
    marks_awarded: Math.max(0, Math.min(max, total)),
    marks_max: max,
    points: refused ? [] : points,
    transcription,
    illegible: (Array.isArray(parsed?.illegible) ? parsed.illegible : []).slice(0, 10).map((x: any) => String(x).slice(0, 200)),
    summary: clean(parsed?.summary, 1500),
    improvements: (Array.isArray(parsed?.improvements) ? parsed.improvements : []).slice(0, 3).map((x: any) => clean(x, 300)),
    unreadable: status === 'unreadable',
    flags,
    removed,
  };
}

/** Checks a base64 photo is a real JPEG, PNG or WebP within the size limit. */
export function photoOk(b64: string, maxBytes = 2_600_000): boolean {
  if (typeof b64 !== 'string' || !b64 || b64.length > Math.ceil(maxBytes * 4 / 3) + 8) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64.slice(0, 4000).replace(/=+$/, '') + '')) return false;
  let head: string;
  try { head = atob(b64.slice(0, 24)); } catch { return false; }
  const b = [...head].map((c) => c.charCodeAt(0));
  const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const webp = head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP';
  return jpeg || png || webp;
}
