// Security review B2-M2: deletes teacher proof files that may no longer be kept (decided applications, and
// undecided ones older than 30 days, which srv_teacher_proof_expire marks expired). Called nightly by pg_cron
// through pg_net. Deploy with --no-verify-jwt: it needs no key because it only removes what the database lists,
// takes no input, answers with counts, and does nothing if it ran in the last 10 minutes.
import { db } from './shared.ts';

const PATH = /^[0-9a-f-]{36}\/(letterhead|id)-[A-Za-z0-9]{8,40}\.(jpg|jpeg|png|webp|pdf)$/;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Use POST', { status: 405 });
  try {
    const { data, error } = await db.rpc('srv_teacher_proof_expire', { p_throttle: true });
    if (error) throw error;
    if (data?.skipped) return Response.json({ skipped: true });
    const paths: string[] = (data?.delete_paths || []).filter((p: string) => PATH.test(p));
    let removed = 0;
    for (let i = 0; i < paths.length; i += 100) {
      const chunk = paths.slice(i, i + 100);
      const { error: e } = await db.storage.from('teacher-proof').remove(chunk);
      if (!e) removed += chunk.length;
    }
    const { data: marked } = paths.length ? await db.rpc('srv_teacher_docs_deleted', { p_paths: paths }) : { data: 0 };
    return Response.json({ expired: data?.expired ?? 0, removed, marked: marked ?? 0 });
  } catch (_) {
    return Response.json({ error: 'cleanup_failed' }, { status: 500 });
  }
});
