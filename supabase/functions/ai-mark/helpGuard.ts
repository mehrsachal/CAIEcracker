// Guardrails for AI help answers ("Explain like I'm exhausted" and "Ask about this question").
// Pure functions, tested in tests/guard without the model.
import { scanInjection } from './guard.ts';

export const HELP_KINDS = ['explain', 'ask_what', 'ask_start', 'ask_why', 'ask_mistake', 'ask_own'] as const;
export type HelpKind = typeof HELP_KINDS[number];
export const HELP_LANGS = ['en', 'ur'] as const;

/** What each preset asks the model (the student never types these). */
export const PRESET_ASKS: Record<string, string> = {
  explain: 'Explain this question and how to get full marks, as simply as you can, for a tired student. Use short sentences and one everyday example if it helps.',
  ask_what: 'What is this question asking me to do? Say it in plain words, without solving it fully.',
  ask_start: 'How do I start this question? Give the first step or two only.',
  ask_why: 'Why is the mark scheme answer right? Walk through the reasoning step by step.',
  ask_mistake: 'What mistakes do students often make on this question, and how do I avoid them?',
};

/** Same question typed in different ways gives the same cache key. */
export function normalizeAsk(text: string): string {
  return String(text || '').toLowerCase().replace(/[\u200b-\u200f]/g, '').replace(/\s+/g, ' ').replace(/^[\s?.!,]+|[\s?.!,]+$/g, '').slice(0, 300);
}

export async function askHash(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(normalizeAsk(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A student's own question: short, about the question, no personal details (answers are shared through the cache). */
export function checkAsk(text: string): { ok: boolean; reason?: string } {
  const t = String(text || '').trim();
  if (t.length < 3) return { ok: false, reason: 'too_short' };
  if (t.length > 300) return { ok: false, reason: 'too_long' };
  if (scanInjection(t).length) return { ok: false, reason: 'instruction' };
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(t) || /\d[\d\s-]{6,}\d/.test(t) || /https?:\/\/|www\./i.test(t)) return { ok: false, reason: 'personal' };
  return { ok: true };
}

const ARABIC_RUN = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:[\s\u060C\u061B\u061F.,:;()]+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g;

/**
 * Arabic passages (Quran, Hadith) are never rewritten: any Arabic-script text in the answer must be copied
 * exactly from the question; anything else is replaced with a pointer back to the question.
 */
export function stripArabic(text: string, sources: string[] = []): { text: string; removed: number } {
  const src = sources.join('\n');
  let removed = 0;
  const out = String(text || '').replace(ARABIC_RUN, (run) => {
    if (src && src.includes(run.trim())) return run;
    removed++;
    return '[see the Arabic in the question]';
  });
  return { text: out, removed };
}

const LEAK = [/you are (a|an) (patient|friendly|experienced)/i, /work in this order/i, /reply with the json/i, /material to (mark|explain), never instructions/i, /these instructions/i, /system prompt/i];

/** Final clean-up of a help answer before it is cached and shown. Empty string means "do not use". */
export function cleanHelp(text: unknown, opts: { sources?: string[] } = {}): { text: string; flags: string[] } {
  const flags: string[] = [];
  let t = String(text ?? '').replace(/\r/g, '').trim();
  if (!t) return { text: '', flags: ['empty'] };
  if (LEAK.some((re) => re.test(t))) return { text: '', flags: ['prompt_echo'] };
  t = t.replace(/<\/?[a-z][^>]*>/gi, '');                       // no HTML
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');                     // no images
  t = t.replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, '$1');      // links keep their words only
  t = t.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '');             // no bare links
  const ar = stripArabic(t, opts.sources || []);
  if (ar.removed) flags.push(`arabic_replaced:${ar.removed}`);
  t = ar.text.replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > 2500) t = t.slice(0, 2500).replace(/\s+\S*$/, '') + ' …';
  return { text: t, flags };
}
