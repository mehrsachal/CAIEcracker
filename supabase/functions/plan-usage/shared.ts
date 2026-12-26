// Shared helpers for CAIE Cracker edge functions (copied next to each function on deploy).
import { createClient, type User } from 'npm:@supabase/supabase-js@2';

export const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

// <addresses> written by hosting/sync.mjs from hosting/site.config.json; don't edit here
const SITES: Record<string, string[]> = {
  'huhzbqlixhhvonslybpn': [
    'https://caiecracker-app.pages.dev',
    'https://mehrsachal.github.io'
  ],
  'aonueytifgvghqfisglr': [
    'https://caiecracker-staging.pages.dev'
  ]
};
// </addresses>
const REF = (Deno.env.get('SUPABASE_URL') || '').replace(/^https:\/\//, '').split('.')[0];
// Each database answers only its own site: the test site can't call live, and live can't call test.
const ALLOWED_ORIGINS = SITES[REF] || ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** Where checkout and invite links send people back. The app_url setting counts only if it is one of this database's sites. */
export async function appUrl(): Promise<string> {
  const v = await setting<string>('app_url');
  let ok = false;
  try { ok = typeof v === 'string' && ALLOWED_ORIGINS.includes(new URL(v).origin); } catch { /* not an address */ }
  const u = ok ? String(v) : ALLOWED_ORIGINS[0] + '/';
  return u.endsWith('/') ? u : u + '/';
}

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });
}

export function fail(req: Request, status: number, code: string, message: string): Response {
  return json(req, { error: { code, message } }, status);
}

/** The signed-in user from the Authorization header, or null. */
export async function getUser(req: Request): Promise<User | null> {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  if ((data.user as any).banned_until && new Date((data.user as any).banned_until) > new Date()) return null;
  return data.user;
}

export async function secret(name: string): Promise<string | null> {
  const { data, error } = await db.rpc('srv_get_secret', { p_name: name });
  if (error) throw new Error('secret lookup failed');
  return (data as string) || null;
}

export async function setting<T = unknown>(key: string): Promise<T | null> {
  const { data, error } = await db.rpc('srv_setting', { p_key: key });
  if (error) throw new Error('setting lookup failed');
  return (data as T) ?? null;
}

export async function readJson(req: Request, maxBytes: number): Promise<any> {
  const len = Number(req.headers.get('content-length') || '0');
  if (len > maxBytes) throw new Error('too_large');
  const text = await req.text();
  if (text.length > maxBytes) throw new Error('too_large');
  return text ? JSON.parse(text) : {};
}
