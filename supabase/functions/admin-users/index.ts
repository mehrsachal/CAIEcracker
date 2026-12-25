// Admin-only user management that needs Supabase's auth admin API:
// create or invite a user, block or unblock, delete, and send a password reset.
import { db, corsHeaders, fail, getUser, json, readJson, setting } from './shared.ts';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return fail(req, 405, 'method', 'Use POST');
  const me = await getUser(req);
  if (!me) return fail(req, 401, 'auth', 'Sign in first.');
  const { data: isAdmin } = await db.rpc('srv_is_admin', { p_uid: me.id });
  if (!isAdmin) return fail(req, 403, 'forbidden', 'Admins only.');

  let body: any;
  try { body = await readJson(req, 10_000); } catch { return fail(req, 400, 'bad_request', 'Bad request'); }
  const appUrl = (await setting<string>('app_url')) || 'https://mehrsachal.github.io/CAIEcracker/';

  try {
    switch (body.action) {
      case 'create': {
        const email = String(body.email || '').trim().toLowerCase();
        if (!EMAIL.test(email)) return fail(req, 400, 'bad_email', 'Enter a valid email address.');
        const name = String(body.display_name || '').trim().slice(0, 40) || email.split('@')[0];
        const password = typeof body.password === 'string' ? body.password : '';
        let userId: string;
        if (password) {
          if (password.length < 8 || password.length > 72) return fail(req, 400, 'bad_password', 'Use a password of 8 to 72 characters.');
          const { data, error } = await db.auth.admin.createUser({
            email, password, email_confirm: true, user_metadata: { display_name: name },
          });
          if (error) return fail(req, 400, 'create_failed', error.message);
          userId = data.user.id;
        } else {
          const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: appUrl, data: { display_name: name } });
          if (error) return fail(req, 400, 'invite_failed', error.message);
          userId = data.user.id;
        }
        const credits = Math.trunc(Number(body.credits) || 0);
        if (credits > 0 && credits <= 100000) {
          await db.rpc('pp__credit', {
            p_user: userId, p_delta: credits, p_kind: 'admin', p_ref: `admin:create:${userId}`,
            p_note: 'Starting credits from admin', p_actor: me.id,
          });
        }
        return json(req, { user_id: userId, invited: !password });
      }
      case 'block':
      case 'unblock': {
        const id = String(body.user_id || '');
        if (!UUID.test(id)) return fail(req, 400, 'bad_user', 'Missing user.');
        if (id === me.id) return fail(req, 400, 'self', 'You cannot block yourself.');
        const { error } = await db.auth.admin.updateUserById(id, { ban_duration: body.action === 'block' ? '876000h' : 'none' } as any);
        if (error) return fail(req, 400, 'update_failed', error.message);
        return json(req, { ok: true });
      }
      case 'delete': {
        const id = String(body.user_id || '');
        if (!UUID.test(id)) return fail(req, 400, 'bad_user', 'Missing user.');
        if (id === me.id) return fail(req, 400, 'self', 'You cannot delete your own account here.');
        const { data: target } = await db.auth.admin.getUserById(id);
        if (!target?.user || String(body.confirm_email || '').toLowerCase() !== (target.user.email || '').toLowerCase()) {
          return fail(req, 400, 'confirm', 'Type the user\'s email to confirm.');
        }
        const { error } = await db.auth.admin.deleteUser(id);
        if (error) return fail(req, 400, 'delete_failed', error.message);
        return json(req, { ok: true });
      }
      case 'reset_password': {
        const id = String(body.user_id || '');
        if (!UUID.test(id)) return fail(req, 400, 'bad_user', 'Missing user.');
        const { data: target } = await db.auth.admin.getUserById(id);
        const email = target?.user?.email;
        if (!email) return fail(req, 404, 'no_user', 'No such user.');
        const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: appUrl });
        if (error) return fail(req, 400, 'reset_failed', error.message);
        return json(req, { ok: true });
      }
      default:
        return fail(req, 400, 'bad_action', 'Unknown action');
    }
  } catch (e) {
    console.error('admin-users failed', (e as any)?.message);
    return fail(req, 500, 'error', 'Something went wrong.');
  }
});
