// A light Supabase client: auth and database calls load with the app; storage, edge functions and Realtime
// load only when first used. Same project, keys, session storage key and request headers as supabase-js
// createClient, so signed-in sessions carry over. (Performance report fix 2: supabase-js was 73% of the first JS file.)
import { AuthClient, processLock } from '@supabase/auth-js';
import { PostgrestClient } from '@supabase/postgrest-js';

export function makeClient(url, key, authOpts = {}) {
  const base = url.replace(/\/$/, '');
  const ref = new URL(base).hostname.split('.')[0];
  const newKey = key.startsWith('sb_publishable_') || key.startsWith('sb_secret_');
  const auth = new AuthClient({
    url: `${base}/auth/v1`,
    headers: { Authorization: `Bearer ${key}`, apikey: key },
    storageKey: `sb-${ref}-auth-token`,
    lock: processLock,
    ...authOpts,
  });
  const token = async () => { try { const { data } = await auth.getSession(); return data?.session?.access_token || null; } catch (_) { return null; } };
  // Like supabase-js fetchWithAuth: apikey always; the user's token as Bearer, else the key (never a new-format key for functions).
  const authed = (keyAsBearer = true) => async (input, init = {}) => {
    const h = new Headers(init.headers);
    if (!h.has('apikey')) h.set('apikey', key);
    if (!h.has('Authorization')) { const t = (await token()) || (keyAsBearer || !newKey ? key : null); if (t) h.set('Authorization', `Bearer ${t}`); }
    return fetch(input, { ...init, headers: h });
  };
  const rest = new PostgrestClient(`${base}/rest/v1`, { fetch: authed(true) });

  let storage = null; let functions = null; let realtime = null; let lastTok;
  const getStorage = () => storage || (storage = import('@supabase/storage-js').then((m) => new m.StorageClient(`${base}/storage/v1`, {}, authed(true))));
  const getFunctions = () => functions || (functions = import('@supabase/functions-js').then((m) => new m.FunctionsClient(`${base}/functions/v1`, { customFetch: authed(false) })));
  const getRealtime = () => realtime || (realtime = import('@supabase/realtime-js').then((m) => {
    const rt = new m.RealtimeClient(`${base.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: key }, accessToken: async () => (await token()) || key });
    return rt;
  }));
  auth.onAuthStateChange((event, session) => {
    if (!realtime) return;
    const t = session?.access_token;
    if (event === 'SIGNED_OUT') { lastTok = undefined; realtime.then((rt) => rt.setAuth()).catch(() => {}); }
    else if (t && t !== lastTok) { lastTok = t; realtime.then((rt) => rt.setAuth(t)).catch(() => {}); }
  });

  return {
    auth,
    rest,
    from: (table) => rest.from(table),
    rpc: (fn, args, opts) => rest.rpc(fn, args, opts),
    // Called the same way as supabase-js; the module loads on the first call.
    functions: { invoke: async (name, opts) => (await getFunctions()).invoke(name, opts) },
    storage: { from: (bucket) => new Proxy({}, { get: (_, m) => async (...a) => { const b = (await getStorage()).from(bucket); return b[m](...a); } }) },
    loadRealtime: getRealtime,
  };
}
