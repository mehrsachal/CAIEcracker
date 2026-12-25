// One call to OpenRouter's chat completions, shared by marking, re-checks and help answers.
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export type CallResult = { content: string; usedModel: string; inTok: number; outTok: number; cost: number | null };

/** Adds usage reporting and forces provider.data_collection = 'deny', whatever the caller passed. */
export function withPrivacy(payload: Record<string, unknown>): Record<string, unknown> {
  const provider = (payload.provider && typeof payload.provider === 'object') ? payload.provider as Record<string, unknown> : {};
  return { ...payload, usage: { include: true }, provider: { ...provider, data_collection: 'deny' } };
}

export async function callOpenRouter(payload: Record<string, unknown>, apiKey: string, timeoutMs = 110_000): Promise<CallResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let resp: Response;
  try {
    resp = await fetch(OPENROUTER_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://mehrsachal.github.io/CAIEcracker/', 'X-Title': 'CAIE Cracker' },
      // data_collection 'deny' is forced on every call: only providers that don't train on or keep prompts.
      body: JSON.stringify(withPrivacy(payload)),
    });
  } finally { clearTimeout(timer); }
  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) {
    const status = resp.ok ? Number(data.error?.code) || 500 : resp.status;
    throw Object.assign(new Error(`openrouter ${status}: ${String(data.error?.message || '').slice(0, 200)}`), { status });
  }
  const choice = data.choices?.[0];
  if (!choice || !['stop', 'end_turn'].includes(String(choice.finish_reason || choice.native_finish_reason || 'stop'))) {
    throw new Error(`model stopped: ${choice?.finish_reason || 'no choice'}`);
  }
  return {
    content: String(choice.message?.content ?? ''),
    usedModel: String(data.model || payload.model || ''),
    inTok: data.usage?.prompt_tokens || 0,
    outTok: data.usage?.completion_tokens || 0,
    cost: data.usage?.cost ?? null,
  };
}

/** Accepts plain JSON, or JSON wrapped in a code fence or prose, which some models return. */
export function parseJson(text: unknown): any {
  const t = String(text ?? '').trim();
  try { return JSON.parse(t); } catch { /* try harder */ }
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch { /* fall through */ } }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('model reply was not JSON');
}
