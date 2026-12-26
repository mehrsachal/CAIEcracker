-- Group E (schools helper), part 1: teachers.
-- F1 teacher sign-up, joining a school, asking to moderate the school page (admin approves).
-- F2 teacher proof: a signed school letterhead and an ID, uploaded to a private bucket only admins can read.
--    The files are deleted as soon as an admin decides; only "checked yes/no" is kept.
-- Schools live in pp_schools (built by the social helper). school_id is a plain bigint here; the foreign
-- keys are added by pp__schools_link_fks() when pp_schools exists (called at the end of this group's files,
-- and safe to call again after pp_schools is created).

-- ---------- shared helpers ----------
-- 8-letter codes without look-alike letters (no I, O, 0, 1), from gen_random_uuid's random bytes.
create or replace function public.pp__new_code(p_len int default 8)
returns text language plpgsql volatile set search_path = public as $$
declare alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea; out text := ''; i int;
begin
  b := decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex');
  for i in 0 .. least(greatest(p_len, 4), 24) - 1 loop
    out := out || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return out;
end $$;
revoke execute on function public.pp__new_code(int) from public, anon, authenticated;

-- Failed code attempts (class codes, vouchers), used to slow down guessing. Kept 2 days.
create table if not exists public.pp_code_tries (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('class', 'voucher', 'invite')),
  tried_at timestamptz not null default now()
);
create index if not exists pp_code_tries_user on public.pp_code_tries(user_id, kind, tried_at desc);
alter table public.pp_code_tries enable row level security;
revoke all on public.pp_code_tries from anon, authenticated;

create or replace function public.pp__code_guard(p_uid uuid, p_kind text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from pp_code_tries where tried_at < now() - interval '2 days';
  if (select count(*) from pp_code_tries where user_id = p_uid and kind = p_kind and tried_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many wrong codes. Please wait an hour and try again.' using errcode = 'P0001';
  end if;
end $$;
revoke execute on function public.pp__code_guard(uuid, text) from public, anon, authenticated;

create or replace function public.pp__email_confirmed(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.users where id = p_uid and email_confirmed_at is not null)
$$;
revoke execute on function public.pp__email_confirmed(uuid) from public, anon, authenticated;

-- A school's name from pp_schools, if that table (and a name column) exists yet.
create or replace function public.pp__school_name(p_school bigint)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  if p_school is null or to_regclass('public.pp_schools') is null then return null; end if;
  begin
    execute 'select name::text from public.pp_schools where id = $1' into v using p_school;
  exception when others then return null;
  end;
  return v;
end $$;
revoke execute on function public.pp__school_name(bigint) from public, anon, authenticated;

-- ---------- teachers ----------
create table if not exists public.pp_teachers (
  user_id uuid primary key references auth.users on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'suspended', 'expired')),
  full_name text not null check (char_length(btrim(full_name)) between 2 and 80),
  school_id bigint,
  school_name text check (school_name is null or char_length(btrim(school_name)) between 2 and 120),
  school_email text check (school_email is null or (char_length(school_email) <= 120 and school_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  subjects text[] not null default '{}' check (cardinality(subjects) <= 20),
  class_limit int check (class_limit is null or class_limit between 0 and 200),
  pool_balance int not null default 0 check (pool_balance >= 0),
  letterhead_checked boolean not null default false,
  id_checked boolean not null default false,
  admin_note text check (admin_note is null or char_length(admin_note) <= 300),
  applied_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  updated_at timestamptz not null default now(),
  constraint pp_teachers_school_ck check (school_id is not null or school_name is not null)
);
create index if not exists pp_teachers_status on public.pp_teachers(status, applied_at);
create index if not exists pp_teachers_school on public.pp_teachers(school_id) where school_id is not null;
alter table public.pp_teachers enable row level security;
revoke all on public.pp_teachers from anon, authenticated;

-- Proof files. Rows remember the path only until the file is deleted after the admin's decision.
create table if not exists public.pp_teacher_docs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('letterhead', 'id')),
  path text not null unique,
  mime text,
  size_bytes int,
  uploaded_at timestamptz not null default now(),
  delete_requested_at timestamptz,
  deleted_at timestamptz
);
create index if not exists pp_teacher_docs_user on public.pp_teacher_docs(user_id);
create index if not exists pp_teacher_docs_leftover on public.pp_teacher_docs(delete_requested_at) where deleted_at is null;
alter table public.pp_teacher_docs enable row level security;
revoke all on public.pp_teacher_docs from anon, authenticated;

-- School page moderators: an approved teacher of that school asks; an admin decides.
create table if not exists public.pp_school_moderators (
  school_id bigint not null,
  user_id uuid not null references auth.users on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'removed')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  primary key (school_id, user_id)
);
create index if not exists pp_school_moderators_user on public.pp_school_moderators(user_id);
alter table public.pp_school_moderators enable row level security;
revoke all on public.pp_school_moderators from anon, authenticated;

-- For the social helper's school pages: is this user an approved moderator of the school?
create or replace function public.pp__school_moderator(p_school bigint, p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select p_uid is not null and exists (
    select 1 from pp_school_moderators m join pp_teachers t on t.user_id = m.user_id
    where m.school_id = p_school and m.user_id = p_uid and m.status = 'approved' and t.status = 'approved')
$$;
revoke execute on function public.pp__school_moderator(bigint, uuid) from public, anon, authenticated;

create or replace function public.pp__teacher_ok(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pp_teachers where user_id = p_uid and status = 'approved')
$$;
revoke execute on function public.pp__teacher_ok(uuid) from public, anon, authenticated;

-- ---------- private bucket for proof files ----------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('teacher-proof', 'teacher-proof', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Upload allowed only into the uploader's own folder, while their application is pending, at most 6 files.
-- Uses auth.uid() itself (no user argument), so calling it as an RPC tells nobody anything about another account.
create or replace function public.pp__teacher_upload_ok(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and p_name ~ ('^' || auth.uid()::text || '/(letterhead|id)-[A-Za-z0-9]{8,40}\.(jpg|jpeg|png|webp|pdf)$')
     and exists (select 1 from pp_teachers where user_id = auth.uid() and status = 'pending')
     and (select count(*) from storage.objects o where o.bucket_id = 'teacher-proof' and o.name like auth.uid()::text || '/%') < 6
$$;
-- Storage policies run as the signed-in user, so authenticated needs execute on this one helper.
revoke execute on function public.pp__teacher_upload_ok(text) from public, anon;
grant execute on function public.pp__teacher_upload_ok(text) to authenticated;

drop policy if exists "teacher proof: own upload" on storage.objects;
drop policy if exists "teacher proof: admins read" on storage.objects;
drop policy if exists "teacher proof: admins delete" on storage.objects;
create policy "teacher proof: own upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'teacher-proof' and public.pp__teacher_upload_ok(name));
create policy "teacher proof: admins read" on storage.objects for select to authenticated
  using (bucket_id = 'teacher-proof' and public.pp_is_admin());
create policy "teacher proof: admins delete" on storage.objects for delete to authenticated
  using (bucket_id = 'teacher-proof' and public.pp_is_admin());
-- No update policy: files can't be overwritten.

-- ---------- teacher RPCs ----------
create or replace function public.app_teacher_apply(p_full_name text, p_school_id bigint, p_school_name text,
                                                    p_school_email text, p_subjects text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); cur pp_teachers; subs text[];
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not pp__email_confirmed(uid) then raise exception 'Please confirm your email address first.' using errcode = 'P0001'; end if;
  select * into cur from pp_teachers where user_id = uid for update;
  if found and cur.status in ('approved', 'suspended') then
    raise exception 'Your teacher account is already set up. Ask us if your school changed.' using errcode = 'P0001';
  end if;
  subs := array(select distinct s from unnest(coalesce(p_subjects, '{}')) s where s ~ '^[0-9]{4}$' limit 20);
  if p_school_id is not null and pp__school_name(p_school_id) is null then
    raise exception 'Pick your school from the list, or type its name.' using errcode = 'P0001';
  end if;
  if p_school_id is null and char_length(btrim(coalesce(p_school_name, ''))) < 2 then
    raise exception 'Tell us your school.' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_full_name, ''))) not between 2 and 80 then
    raise exception 'Type your full name (2 to 80 letters).' using errcode = 'P0001';
  end if;
  insert into pp_teachers(user_id, status, full_name, school_id, school_name, school_email, subjects, applied_at, updated_at)
  values (uid, 'pending', btrim(p_full_name), p_school_id, nullif(btrim(coalesce(p_school_name, '')), ''),
          nullif(lower(btrim(coalesce(p_school_email, ''))), ''), subs, now(), now())
  on conflict (user_id) do update set status = 'pending', full_name = excluded.full_name, school_id = excluded.school_id,
    school_name = excluded.school_name, school_email = excluded.school_email, subjects = excluded.subjects,
    letterhead_checked = false, id_checked = false, admin_note = null, decided_at = null, decided_by = null,
    applied_at = now(), updated_at = now();
  return app_teacher_me();
end $$;
grant execute on function public.app_teacher_apply(text, bigint, text, text, text[]) to authenticated;

-- Called after a file is uploaded to teacher-proof/<uid>/...: records it for the admin's review.
create or replace function public.app_teacher_add_doc(p_kind text, p_path text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); o record;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_kind not in ('letterhead', 'id') or p_path not like uid::text || '/' || p_kind || '-%' then
    raise exception 'That file is not yours.' using errcode = '42501';
  end if;
  if not exists (select 1 from pp_teachers where user_id = uid and status = 'pending') then
    raise exception 'Send your teacher details first.' using errcode = 'P0001';
  end if;
  select name, metadata into o from storage.objects where bucket_id = 'teacher-proof' and name = p_path;
  if not found then raise exception 'Upload the file first.' using errcode = 'P0001'; end if;
  insert into pp_teacher_docs(user_id, kind, path, mime, size_bytes)
  values (uid, p_kind, p_path, left(o.metadata->>'mimetype', 60), nullif(o.metadata->>'size', '')::int)
  on conflict (path) do nothing;
  return app_teacher_me();
end $$;
grant execute on function public.app_teacher_add_doc(text, text) to authenticated;

-- Classes allowed: an admin's per-teacher number, else the best of the base and the teacher's plan.
insert into pp_settings(key, value) values ('teacher_class_limits', '{"base": 2, "plans": {}}'::jsonb)
on conflict (key) do nothing;

create or replace function public.pp__teacher_class_limit(p_uid uuid)
returns int language plpgsql stable security definer set search_path = public as $$
declare lim jsonb := coalesce(pp__setting('teacher_class_limits'), '{}'); own int; plan_lim int;
begin
  select class_limit into own from pp_teachers where user_id = p_uid;
  if own is not null then return own; end if;
  select (lim -> 'plans' ->> s.plan_id)::int into plan_lim
  from pp_subscriptions s where s.user_id = p_uid and s.status in ('active', 'trialing', 'past_due');
  return greatest(coalesce((lim ->> 'base')::int, 2), coalesce(plan_lim, 0));
exception when others then
  return 2;
end $$;
revoke execute on function public.pp__teacher_class_limit(uuid) from public, anon, authenticated;

create or replace function public.app_teacher_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_teachers;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into t from pp_teachers where user_id = uid;
  if not found then return jsonb_build_object('teacher', null); end if;
  return jsonb_build_object(
    'teacher', jsonb_build_object(
      'status', t.status, 'full_name', t.full_name, 'school_id', t.school_id,
      'school_name', coalesce(pp__school_name(t.school_id), t.school_name), 'school_email', t.school_email,
      'subjects', t.subjects, 'pool', t.pool_balance, 'applied_at', t.applied_at, 'decided_at', t.decided_at,
      'note', case when t.status in ('rejected', 'suspended') then t.admin_note end),
    'docs', (select coalesce(jsonb_object_agg(kind, n), '{}') from (
               select kind, count(*) n from pp_teacher_docs where user_id = uid and deleted_at is null and delete_requested_at is null group by kind) d),
    'class_limit', pp__teacher_class_limit(uid),
    'classes', (select count(*) from pp_classes c where c.teacher_id = uid and c.archived_at is null),
    'moderation', (select coalesce(jsonb_agg(jsonb_build_object('school_id', m.school_id, 'status', m.status,
                     'school_name', pp__school_name(m.school_id)) order by m.requested_at desc), '[]')
                   from pp_school_moderators m where m.user_id = uid));
end $$;
-- pp_classes is created in E02; the function body is only checked when it runs.
grant execute on function public.app_teacher_me() to authenticated;

create or replace function public.app_teacher_request_moderation()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_teachers;
begin
  select * into t from pp_teachers where user_id = uid;
  if not found or t.status <> 'approved' then raise exception 'Only approved teachers can ask for this.' using errcode = '42501'; end if;
  if t.school_id is null then raise exception 'Your school needs a school page first.' using errcode = 'P0001'; end if;
  insert into pp_school_moderators(school_id, user_id) values (t.school_id, uid)
  on conflict (school_id, user_id) do update set status = 'pending', requested_at = now(), decided_at = null, decided_by = null
    where pp_school_moderators.status in ('rejected', 'removed');
  return app_teacher_me();
end $$;
grant execute on function public.app_teacher_request_moderation() to authenticated;

-- ---------- admin ----------
create or replace function public.admin_teachers(p_status text default 'pending')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', t.user_id, 'email', u.email, 'email_confirmed', u.email_confirmed_at is not null,
      'status', t.status, 'full_name', t.full_name, 'school_id', t.school_id,
      'school_name', coalesce(pp__school_name(t.school_id), t.school_name), 'school_typed', t.school_name,
      'school_email', t.school_email, 'subjects', t.subjects, 'class_limit', t.class_limit,
      'class_limit_now', pp__teacher_class_limit(t.user_id), 'pool', t.pool_balance,
      'letterhead_checked', t.letterhead_checked, 'id_checked', t.id_checked, 'note', t.admin_note,
      'applied_at', t.applied_at, 'decided_at', t.decided_at,
      'classes', (select count(*) from pp_classes c where c.teacher_id = t.user_id and c.archived_at is null),
      'students', (select count(distinct m.user_id) from pp_class_members m join pp_classes c on c.id = m.class_id where c.teacher_id = t.user_id),
      'docs', (select coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'path', d.path, 'mime', d.mime, 'size', d.size_bytes, 'uploaded_at', d.uploaded_at) order by d.id), '[]')
               from pp_teacher_docs d where d.user_id = t.user_id and d.deleted_at is null))
      order by t.applied_at)
    from pp_teachers t join auth.users u on u.id = t.user_id
    where p_status is null or p_status = 'all' or t.status = p_status), '[]');
end $$;
grant execute on function public.admin_teachers(text) to authenticated;

-- Decide, then the dashboard deletes the files it gets back and confirms with admin_teacher_docs_deleted.
create or replace function public.admin_teacher_decide(p_user uuid, p_status text, p_note text default null,
                                                       p_letterhead_ok boolean default false, p_id_ok boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); paths text[];
begin
  if p_status not in ('approved', 'rejected', 'suspended', 'pending') then raise exception 'Unknown status'; end if;
  update pp_teachers set status = p_status, admin_note = left(nullif(btrim(coalesce(p_note, '')), ''), 300),
         letterhead_checked = coalesce(p_letterhead_ok, false), id_checked = coalesce(p_id_ok, false),
         decided_at = case when p_status = 'pending' then null else now() end,
         decided_by = case when p_status = 'pending' then null else uid end, updated_at = now()
  where user_id = p_user;
  if not found then raise exception 'No such teacher'; end if;
  if p_status <> 'pending' then
    update pp_teacher_docs set delete_requested_at = coalesce(delete_requested_at, now())
    where user_id = p_user and deleted_at is null;
    -- Also any stray upload that was never recorded.
    select array_agg(path) into paths from (
      select path from pp_teacher_docs where user_id = p_user and deleted_at is null
      union select name from storage.objects where bucket_id = 'teacher-proof' and name like p_user::text || '/%') x;
  end if;
  if p_status in ('rejected', 'suspended') then
    update pp_school_moderators set status = 'removed', decided_at = now(), decided_by = uid
    where user_id = p_user and status in ('pending', 'approved');
  end if;
  return jsonb_build_object('ok', true, 'delete_paths', coalesce(to_jsonb(paths), '[]'));
end $$;
grant execute on function public.admin_teacher_decide(uuid, text, text, boolean, boolean) to authenticated;

-- Files already removed from storage are marked deleted; anything still there stays listed as a leftover.
create or replace function public.admin_teacher_docs_deleted(p_paths text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pp__require_admin();
  update pp_teacher_docs d set deleted_at = now(), path = 'deleted:' || d.id
  where d.path = any(p_paths) and d.deleted_at is null
    and not exists (select 1 from storage.objects o where o.bucket_id = 'teacher-proof' and o.name = d.path);
  get diagnostics n = row_count;
  return jsonb_build_object('marked', n, 'leftover', admin_teacher_leftover_docs());
end $$;
grant execute on function public.admin_teacher_docs_deleted(text[]) to authenticated;

-- Files of decided applications that still exist (the dashboard deletes these whenever it opens).
create or replace function public.admin_teacher_leftover_docs()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((
    select jsonb_agg(distinct x.path) from (
      select d.path from pp_teacher_docs d where d.deleted_at is null and d.delete_requested_at is not null
      union
      select o.name from storage.objects o
      where o.bucket_id = 'teacher-proof'
        and not exists (select 1 from pp_teachers t where t.user_id::text = split_part(o.name, '/', 1) and t.status = 'pending')
    ) x), '[]');
end $$;
grant execute on function public.admin_teacher_leftover_docs() to authenticated;

-- Security review B2-M2: proof files are kept at most 30 days while an application waits. Each night,
-- undecided applications whose files are older than that are marked expired (they can apply again) and
-- their files queued for deletion. Files can only be removed through the Storage API (live storage.objects
-- has Supabase's protect_delete trigger), so the edge function proof-cleanup removes them; pg_cron calls it
-- through pg_net. If that call ever fails, the Admin dashboard still deletes leftovers whenever it opens.
create table if not exists public.pp_job_runs (name text primary key, last_at timestamptz not null default now());
alter table public.pp_job_runs enable row level security;
revoke all on public.pp_job_runs from anon, authenticated;

-- p_throttle: the edge function passes true so repeated calls within 10 minutes do nothing.
create or replace function public.srv_teacher_proof_expire(p_throttle boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; paths text[]; last timestamptz;
begin
  if p_throttle then
    select last_at into last from pp_job_runs where name = 'proof-cleanup' for update;
    if last > now() - interval '10 minutes' then return jsonb_build_object('skipped', true, 'delete_paths', '[]'::jsonb); end if;
    insert into pp_job_runs(name, last_at) values ('proof-cleanup', now()) on conflict (name) do update set last_at = now();
  end if;
  update pp_teachers t set status = 'expired', decided_at = now(), decided_by = null, updated_at = now(),
         admin_note = 'Your proof wasn''t checked within 30 days, so we deleted it. You can apply again.'
  where t.status = 'pending'
    and (t.applied_at < now() - interval '30 days'
         or exists (select 1 from pp_teacher_docs d where d.user_id = t.user_id and d.deleted_at is null
                    and d.uploaded_at < now() - interval '30 days')
         or exists (select 1 from storage.objects o where o.bucket_id = 'teacher-proof'
                    and o.name like t.user_id::text || '/%' and o.created_at < now() - interval '30 days'));
  get diagnostics n = row_count;
  update pp_teacher_docs d set delete_requested_at = coalesce(d.delete_requested_at, now())
  where d.deleted_at is null and exists (select 1 from pp_teachers t where t.user_id = d.user_id and t.status <> 'pending');
  select array_agg(distinct x.path) into paths from (
    select d.path from pp_teacher_docs d where d.deleted_at is null and d.delete_requested_at is not null
    union
    select o.name from storage.objects o
    where o.bucket_id = 'teacher-proof'
      and not exists (select 1 from pp_teachers t where t.user_id::text = split_part(o.name, '/', 1) and t.status = 'pending')
  ) x;
  return jsonb_build_object('expired', n, 'delete_paths', coalesce(to_jsonb(paths), '[]'::jsonb));
end $$;
revoke execute on function public.srv_teacher_proof_expire(boolean) from public, anon, authenticated;
grant execute on function public.srv_teacher_proof_expire(boolean) to service_role;

create or replace function public.srv_teacher_docs_deleted(p_paths text[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update pp_teacher_docs d set deleted_at = now(), path = 'deleted:' || d.id
  where d.path = any(p_paths) and d.deleted_at is null
    and not exists (select 1 from storage.objects o where o.bucket_id = 'teacher-proof' and o.name = d.path);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.srv_teacher_docs_deleted(text[]) from public, anon, authenticated;
grant execute on function public.srv_teacher_docs_deleted(text[]) to service_role;

-- Nightly: mark expired, then ask the edge function to delete the files (no key needed: it only deletes
-- what srv_teacher_proof_expire lists, and answers with counts).
create or replace function public.pp__teacher_proof_nightly()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform srv_teacher_proof_expire();
  if to_regnamespace('net') is not null then
    execute $q$select net.http_post(url := 'https://huhzbqlixhhvonslybpn.supabase.co/functions/v1/proof-cleanup',
                                    body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb)$q$;
  end if;
end $$;
revoke execute on function public.pp__teacher_proof_nightly() from public, anon, authenticated;

-- pg_net lets the nightly job call the edge function (Supabase ships it; a missing extension only skips the call).
do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net not available'; end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-teacher-proof-expire', '50 21 * * *', 'select public.pp__teacher_proof_nightly()');
  end if;
exception when others then null;
end $$;

create or replace function public.admin_teacher_set_limit(p_user uuid, p_limit int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if p_limit is not null and p_limit not between 0 and 200 then raise exception 'Use 0 to 200 classes, or empty for the plan default'; end if;
  update pp_teachers set class_limit = p_limit, updated_at = now() where user_id = p_user;
  if not found then raise exception 'No such teacher'; end if;
  return jsonb_build_object('ok', true, 'class_limit_now', pp__teacher_class_limit(p_user));
end $$;
grant execute on function public.admin_teacher_set_limit(uuid, int) to authenticated;

create or replace function public.admin_moderators(p_status text default 'pending')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('school_id', m.school_id, 'school_name', coalesce(pp__school_name(m.school_id), t.school_name),
      'user_id', m.user_id, 'full_name', t.full_name, 'email', u.email, 'teacher_status', t.status,
      'status', m.status, 'requested_at', m.requested_at, 'decided_at', m.decided_at) order by m.requested_at)
    from pp_school_moderators m join pp_teachers t on t.user_id = m.user_id join auth.users u on u.id = m.user_id
    where p_status is null or p_status = 'all' or m.status = p_status), '[]');
end $$;
grant execute on function public.admin_moderators(text) to authenticated;

create or replace function public.admin_moderator_decide(p_school bigint, p_user uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if p_status not in ('approved', 'rejected', 'removed') then raise exception 'Unknown status'; end if;
  if p_status = 'approved' and not pp__teacher_ok(p_user) then raise exception 'Approve the teacher first'; end if;
  update pp_school_moderators set status = p_status, decided_at = now(), decided_by = uid
  where school_id = p_school and user_id = p_user;
  if not found then raise exception 'No such request'; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_moderator_decide(bigint, uuid, text) to authenticated;


-- Foreign keys to pp_schools (made by the social helper's migration B01). Safe to run again; does nothing
-- until pp_schools exists. Called at the end of E02, after pp_classes exists.
create or replace function public.pp__schools_link_fks()
returns void language plpgsql security definer set search_path = public as $$
begin
  if to_regclass('public.pp_schools') is null then return; end if;
  if not exists (select 1 from pg_constraint where conname = 'pp_teachers_school_fk') then
    alter table public.pp_teachers add constraint pp_teachers_school_fk foreign key (school_id) references public.pp_schools(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pp_school_moderators_school_fk') then
    alter table public.pp_school_moderators add constraint pp_school_moderators_school_fk foreign key (school_id) references public.pp_schools(id) on delete cascade;
  end if;
  if to_regclass('public.pp_classes') is not null and not exists (select 1 from pg_constraint where conname = 'pp_classes_school_fk') then
    alter table public.pp_classes add constraint pp_classes_school_fk foreign key (school_id) references public.pp_schools(id) on delete set null;
  end if;
end $$;
revoke execute on function public.pp__schools_link_fks() from public, anon, authenticated;
