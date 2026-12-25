// Turns a question part (as app__part_json returns it) into model input: text blocks as text, scans as images.
import { db } from './shared.ts';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';

export const BUCKET = 'qb-question-images';
export const SUBJECTS: Record<string, [string, string]> = {
  '9702': ['A Level', 'Physics'], '9701': ['A Level', 'Chemistry'], '9709': ['A Level', 'Mathematics'],
  '9700': ['A Level', 'Biology'], '9609': ['A Level', 'Business'], '9618': ['A Level', 'Computer Science'], '9708': ['A Level', 'Economics'],
  '4024': ['O Level', 'Mathematics'], '5054': ['O Level', 'Physics'], '5070': ['O Level', 'Chemistry'], '5090': ['O Level', 'Biology'],
  '2210': ['O Level', 'Computer Science'], '2059': ['O Level', 'Pakistan Studies'], '2058': ['O Level', 'Islamiyat'],
};

export type Block = Record<string, any>;

async function imagePart(b: Block): Promise<any | null> {
  if (b.type !== 'image') return null;
  const path = String(b.path || (b.asset ? `pipeline/${b.asset}` : ''));
  const bucket = String(b.bucket || BUCKET);
  if (bucket !== BUCKET || !path.startsWith('pipeline/') || path.includes('..')) return null;
  const { data, error } = await db.storage.from(bucket).download(path);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.length > 4_000_000) return null;
  const ext = path.split('.').pop()?.toLowerCase();
  const media = ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/webp';
  return { type: 'image_url', image_url: { url: `data:${media};base64,${encodeBase64(bytes)}` } };
}

export function blockText(b: Block): string {
  switch (b.type) {
    case 'text': case 'math': case 'chem': case 'ms_note': return String(b.md || b.latex || b.text || '');
    case 'list': return (b.items || []).map((x: string, i: number) => (b.ordered ? `${i + 1}. ` : '- ') + x).join('\n');
    case 'table': case 'ms_table': {
      const rows = [b.header || [], ...(b.rows || [])].filter((r: any[]) => r.length);
      return (b.caption ? b.caption + '\n' : '') + rows.map((r: any[]) => '| ' + r.join(' | ') + ' |').join('\n');
    }
    case 'answer': return `Answer line: ${b.prefix || ''} ______ ${b.suffix || ''}`;
    case 'ms_point': return `[${b.mark || ''}] ${b.md || ''}`;
    case 'ms_alt': return `(alternative) ${b.md || ''}`;
    default: return '';
  }
}

/** Blocks the app would show: extracted ones when a part is converted, otherwise the scans. */
export function visible(blocks: Block[] | null | undefined): Block[] {
  const list = Array.isArray(blocks) ? blocks : [];
  const extracted = list.some((b) => b && b.src === 'extracted');
  return extracted ? list.filter((b) => !b.fallback) : list;
}

/** All the text a part carries (for checking that quoted Arabic really comes from the question). */
export function partText(q: any): string {
  const all = [...visible(q.context_blocks), ...visible(q.stem_blocks), ...visible(q.mark_scheme_blocks), ...(Array.isArray(q.options) ? q.options.flatMap((o: any) => o?.blocks || []) : [])];
  return all.map((b) => [blockText(b), b.alt, b.caption].filter(Boolean).join('\n')).join('\n');
}

export async function addBlocks(content: any[], heading: string, blocks: Block[], budget: { images: number }) {
  if (!blocks.length) return;
  content.push({ type: 'text', text: `## ${heading}` });
  let text: string[] = [];
  const flush = () => { if (text.length) { content.push({ type: 'text', text: text.join('\n\n') }); text = []; } };
  for (const b of blocks) {
    if (b.type === 'image') {
      if (budget.images <= 0) continue;
      const part = await imagePart(b);
      if (part) {
        flush();
        if (b.caption || b.label) content.push({ type: 'text', text: String(b.caption || b.label) });
        content.push(part);
        budget.images--;
      }
    } else if (b.type === 'ms_text') {
      // raw PDF text of a scanned mark scheme: often garbled, but the mark codes help
      if (Array.isArray(b.marks) && b.marks.length) text.push(`Mark codes in this scheme: ${b.marks.join(', ')}`);
    } else {
      const t = blockText(b).trim();
      if (t) text.push(t);
    }
  }
  flush();
}

/** Question, figures, the part itself and its mark scheme, in the order a marker reads them. */
export async function questionContent(q: any, ms: Block[], o: { maxImages: number; examiner: boolean; earlierNote: string }): Promise<any[]> {
  const content: any[] = [];
  const budget = { images: o.maxImages };
  const earlier = visible(q.earlier_blocks).map((b: any) => (b.alt || b.md || '').trim()).filter(Boolean).join('\n\n').slice(0, 4000);
  if (earlier) content.push({ type: 'text', text: `## Earlier parts of this question (${o.earlierNote})\n${earlier}` });
  await addBlocks(content, 'Question (shared context)', visible(q.context_blocks), budget);
  await addBlocks(content, 'Figures this part refers to', visible(q.ref_blocks), budget);
  await addBlocks(content, 'Question part', visible(q.stem_blocks), budget);
  if (Array.isArray(q.options) && q.options.length) {
    const opts = q.options.map((o: any) => `${o.id}: ${(o.blocks || []).map(blockText).join(' ')}`.trim()).join('\n');
    if (opts.replace(/[A-D]:\s*/g, '').trim()) content.push({ type: 'text', text: `## Options\n${opts}` });
  }
  await addBlocks(content, 'Official mark scheme', ms, budget);
  const er = Array.isArray(q.examiner_comment_blocks) ? q.examiner_comment_blocks : [];
  if (o.examiner && er.length) await addBlocks(content, 'Examiner report comments (for context)', er.slice(0, 3), { images: 0 });
  return content;
}
