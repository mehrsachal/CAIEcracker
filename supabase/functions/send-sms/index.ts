// Supabase "Send SMS" hook (Authentication > Hooks): every phone code goes through here, so any SMS or WhatsApp gateway
// can be plugged in later. Built off: no gateway is chosen and nothing is bought. Before any message goes out the
// database checks the Admin switch, that the bot check is on, the allowed countries, messages per number a day and the
// daily cap (srv_sms_allow), and keeps only a hash of the number. Supabase signs each call (Standard Webhooks).
import { db, json } from './shared.ts';

const enc = new TextEncoder();
function b64(bytes: Uint8Array) { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); }
function unb64(s: string) { const b = atob(s); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }

/** Checks the hook's signature (SEND_SMS_HOOK_SECRET, "v1,whsec_…") and that it is under 5 minutes old. */
async function verified(req: Request, body: string): Promise<boolean> {
  const raw = (Deno.env.get('SEND_SMS_HOOK_SECRET') || '').replace(/^v1,whsec_/, '');
  const id = req.headers.get('webhook-id') || '', ts = req.headers.get('webhook-timestamp') || '', sig = req.headers.get('webhook-signature') || '';
  if (!raw || !id || !/^[0-9]{9,11}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', unb64(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${id}.${ts}.${body}`))));
  return sig.split(' ').some((p) => { const v = p.split(',')[1] || ''; if (v.length !== mac.length) return false; let d = 0; for (let i = 0; i < v.length; i++) d |= v.charCodeAt(i) ^ mac.charCodeAt(i); return d === 0; });
}

const refuse = (req: Request, message: string, status = 400) =>
  new Response(JSON.stringify({ error: { http_code: status, message } }), { status, headers: { 'Content-Type': 'application/json' } });

const WHY: Record<string, string> = {
  off: 'Phone sign-up is not switched on.',
  no_bot_check: 'Phone sign-up is not ready yet.',
  bad_number: 'Check the phone number and try again.',
  country: 'Phone sign-up is not available for this country yet. Use email instead.',
  number_limit: 'Too many codes were sent to this number today. Try again tomorrow, or use email.',
  daily_cap: 'Phone sign-up is busy today. Please use email instead.',
  no_gateway: 'Phone sign-up is not ready yet. Please use email instead.',
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return refuse(req, 'Use POST', 405);
  const body = await req.text();
  if (body.length > 10_000 || !(await verified(req, body))) return refuse(req, 'Not allowed.', 401);
  let ev: any; try { ev = JSON.parse(body); } catch { return refuse(req, 'Bad request.'); }
  const phone = String(ev?.user?.phone || '');
  const { data, error } = await db.rpc('srv_sms_allow', { p_phone: phone });
  if (error) return refuse(req, 'Phone sign-up is not available right now.', 500);
  if (!(data as any)?.ok) return refuse(req, WHY[(data as any)?.reason] || 'Phone sign-up is not available right now.');
  // A gateway plugs in here (send ev.sms.otp to the number). None is chosen yet, so srv_sms_allow already refused.
  return refuse(req, WHY.no_gateway);
});
void json;
