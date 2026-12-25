-- Group E, part 2: classes (F3). An approved teacher makes classes (2 on the base plan, more by plan or
-- an admin's per-teacher number), shares one-time or time-limited join codes, and manages students.
-- Students join with a code, see their classes and can leave at any time. No messaging of any kind.

create table if not exists public.pp_classes (
  id bigint generated always as identity primary key,
  teacher_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  subject_code text check (subject_code is null or subject_code ~ '^[0-9]{4}$'),
  school_id bigint,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists pp_classes_teacher on public.pp_classes(teacher_id);
alter table public.pp_classes enable row level security;
revoke all on public.pp_classes from anon, authenticated;

create table if not exists public.pp_class_codes (
  code text primary key check (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  class_id bigint not null references public.pp_classes on delete cascade,
  kind text not null check (kind in ('once', 'timed')),
  uses_left int check (uses_left is null or uses_left >= 0),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists pp_class_codes_class on public.pp_class_codes(class_id);
alter table public.pp_class_codes enable row level security;
revoke all on public.pp_class_codes from anon, authenticated;

create table if not exists public.pp_class_members (
  class_id bigint not null references public.pp_classes on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (class_id, user_id)
);
create index if not exists pp_class_members_user on public.pp_class_members(user_id);
alter table public.pp_class_members enable row level security;
revoke all on public.pp_class_members from anon, authenticated;

insert into pp_settings(key, value) values ('class_member_cap', '300'::jsonb) on conflict (key) do nothing;

create or replace function public.pp__my_class(p_class bigint)
returns pp_classes language plpgsql stable security definer set search_path = public as $$
declare c pp_classes;
begin
  if not pp__teacher_ok(auth.uid()) then raise exception 'Only approved teachers can do this.' using errcode = '42501'; end if;
  select * into c from pp_classes where id = p_class and teacher_id = auth.uid();
  if not found then raise exception 'That class is not yours.' using errcode = '42501'; end if;
  return c;
end $$;
revoke execute on function public.pp__my_class(bigint) from public, anon, authenticated;

-- ---------- teacher side ----------
create or replace function public.app_class_create(p_name text, p_subject text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_teachers; n int; lim int; cid bigint;
begin
  select * into t from pp_teachers where user_id = uid for update;
  if not found or t.status <> 'approved' then raise exception 'Only approved teachers can make classes.' using errcode = '42501'; end if;
  select count(*) into n from pp_classes where teacher_id = uid and archived_at is null;
  lim := pp__teacher_class_limit(uid);
  if n >= lim then
    raise exception 'Your plan allows % classes. Archive one or ask us about a bigger plan.', lim using errcode = 'P0001';
  end if;
  insert into pp_classes(teacher_id, name, subject_code, school_id)
  values (uid, btrim(p_name), nullif(p_subject, ''), t.school_id) returning id into cid;
  return jsonb_build_object('id', cid);
end $$;
grant execute on function public.app_class_create(text, text) to authenticated;

create or replace function public.app_class_update(p_class bigint, p_name text default null, p_archived boolean default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_classes := pp__my_class(p_class); n int;
begin
  if p_archived = false and c.archived_at is not null then
    select count(*) into n from pp_classes where teacher_id = c.teacher_id and archived_at is null;
    if n >= pp__teacher_class_limit(c.teacher_id) then raise exception 'You are at your class limit.' using errcode = 'P0001'; end if;
  end if;
  update pp_classes set name = coalesce(nullif(btrim(p_name), ''), name),
    archived_at = case when p_archived is null then archived_at when p_archived then coalesce(archived_at, now()) else null end
  where id = p_class;
  if p_archived then update pp_class_codes set revoked_at = coalesce(revoked_at, now()) where class_id = p_class; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.app_class_update(bigint, text, boolean) to authenticated;

-- once: a code for one student, valid 30 days. timed: any number of students (or p_uses) for p_hours (1 to 720).
create or replace function public.app_class_code(p_class bigint, p_kind text, p_hours int default 72, p_uses int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_classes := pp__my_class(p_class); v text; tries int := 0; active int;
begin
  if c.archived_at is not null then raise exception 'This class is archived.' using errcode = 'P0001'; end if;
  if p_kind not in ('once', 'timed') then raise exception 'Pick a one-time or a timed code.'; end if;
  if p_kind = 'timed' and coalesce(p_hours, 0) not between 1 and 720 then raise exception 'A timed code lasts 1 hour to 30 days.'; end if;
  if p_uses is not null and p_uses not between 1 and 300 then raise exception 'Uses must be 1 to 300.'; end if;
  select count(*) into active from pp_class_codes where class_id = p_class and revoked_at is null and expires_at > now()
    and (uses_left is null or uses_left > 0);
  if active >= 200 then raise exception 'This class has too many open codes. Cancel some first.' using errcode = 'P0001'; end if;
  loop
    v := pp__new_code(8);
    begin
      insert into pp_class_codes(code, class_id, kind, uses_left, expires_at)
      values (v, p_class, p_kind, case when p_kind = 'once' then 1 else p_uses end,
              now() + case when p_kind = 'once' then interval '30 days' else make_interval(hours => p_hours) end);
      exit;
    exception when unique_violation then
      tries := tries + 1; if tries > 5 then raise; end if;
    end;
  end loop;
  return (select jsonb_build_object('code', code, 'kind', kind, 'uses_left', uses_left, 'expires_at', expires_at) from pp_class_codes where code = v);
end $$;
grant execute on function public.app_class_code(bigint, text, int, int) to authenticated;

-- Several one-time codes at once (one per student), up to 100.
create or replace function public.app_class_codes_bulk(p_class bigint, p_count int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb := '[]'; i int;
begin
  if coalesce(p_count, 0) not between 1 and 100 then raise exception 'Make 1 to 100 codes at a time.'; end if;
  for i in 1 .. p_count loop
    out := out || jsonb_build_array(app_class_code(p_class, 'once', null, null));
  end loop;
  return out;
end $$;
grant execute on function public.app_class_codes_bulk(bigint, int) to authenticated;

create or replace function public.app_class_revoke_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid bigint;
begin
  select class_id into cid from pp_class_codes where code = upper(btrim(p_code));
  if not found then raise exception 'No such code'; end if;
  perform pp__my_class(cid);
  update pp_class_codes set revoked_at = coalesce(revoked_at, now()) where code = upper(btrim(p_code));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.app_class_revoke_code(text) to authenticated;

create or replace function public.app_teacher_classes()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not pp__teacher_ok(uid) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'subject_code', c.subject_code,
      'archived', c.archived_at is not null, 'created_at', c.created_at,
      'students', (select count(*) from pp_class_members m where m.class_id = c.id),
      'codes', (select coalesce(jsonb_agg(jsonb_build_object('code', k.code, 'kind', k.kind, 'uses_left', k.uses_left, 'expires_at', k.expires_at) order by k.created_at desc), '[]')
                from pp_class_codes k where k.class_id = c.id and k.revoked_at is null and k.expires_at > now()
                  and (k.uses_left is null or k.uses_left > 0)))
      order by c.archived_at nulls first, c.created_at)
    from pp_classes c where c.teacher_id = uid), '[]');
end $$;
grant execute on function public.app_teacher_classes() to authenticated;

-- Students in a class with a light summary of their last 7 days. Display names only; no email or location.
create or replace function public.app_class_members(p_class bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_classes := pp__my_class(p_class);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', coalesce(p.display_name, 'Student'),
      'joined_at', m.joined_at, 'last_active', p.last_active, 'streak', case when p.last_active >= current_date - 1 then p.streak else 0 end,
      'answered_7d', s.n, 'marks_7d', s.got, 'max_7d', s.mx,
      'drills_7d', (select count(*) from pp_drill_attempts d where d.user_id = m.user_id and d.created_at > now() - interval '7 days'),
      'credits_from_you', (select coalesce(sum(l.delta), 0) from pp_credit_ledger l where l.user_id = m.user_id and l.kind = 'teacher'
                            and l.source_ref like 'alloc:' || c.teacher_id::text || ':%'))
      order by lower(coalesce(p.display_name, '')))
    from pp_class_members m
    left join pp_profiles p on p.user_id = m.user_id
    left join lateral (select count(*) n, coalesce(sum(a.marks_awarded), 0) got, coalesce(sum(a.marks_max), 0) mx
                       from pp_attempts a where a.user_id = m.user_id and a.created_at > now() - interval '7 days' and not a.skipped) s on true
    where m.class_id = p_class), '[]');
end $$;
grant execute on function public.app_class_members(bigint) to authenticated;

create or replace function public.app_class_remove(p_class bigint, p_users uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_classes := pp__my_class(p_class); n int;
begin
  delete from pp_class_members where class_id = p_class and user_id = any(coalesce(p_users, '{}'));
  get diagnostics n = row_count;
  return jsonb_build_object('removed', n);
end $$;
grant execute on function public.app_class_remove(bigint, uuid[]) to authenticated;

-- ---------- student side ----------
create or replace function public.app_class_join(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
        k pp_class_codes; c pp_classes; n int; cap int := pp__setting_int('class_member_cap', 300);
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__code_guard(uid, 'class');
  select * into k from pp_class_codes where code = v for update;
  if not found then
    insert into pp_code_tries(user_id, kind) values (uid, 'class');
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if k.revoked_at is not null or k.expires_at <= now() or coalesce(k.uses_left, 1) <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  select * into c from pp_classes where id = k.class_id;
  if c.archived_at is not null or not pp__teacher_ok(c.teacher_id) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if c.teacher_id = uid then return jsonb_build_object('ok', false, 'reason', 'own_class'); end if;
  if exists (select 1 from pp_class_members where class_id = c.id and user_id = uid) then
    return jsonb_build_object('ok', true, 'already', true, 'class_id', c.id, 'name', c.name);
  end if;
  select count(*) into n from pp_class_members where class_id = c.id;
  if n >= cap then return jsonb_build_object('ok', false, 'reason', 'full'); end if;
  insert into pp_class_members(class_id, user_id) values (c.id, uid);
  update pp_class_codes set uses_left = uses_left - 1 where code = v and uses_left is not null;
  return jsonb_build_object('ok', true, 'class_id', c.id, 'name', c.name,
    'teacher', (select full_name from pp_teachers where user_id = c.teacher_id));
end $$;
grant execute on function public.app_class_join(text) to authenticated;

create or replace function public.app_my_classes()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('class_id', c.id, 'name', c.name, 'subject_code', c.subject_code,
    'teacher', t.full_name, 'school_name', coalesce(pp__school_name(c.school_id), t.school_name), 'joined_at', m.joined_at)
    order by m.joined_at desc), '[]')
  from pp_class_members m join pp_classes c on c.id = m.class_id join pp_teachers t on t.user_id = c.teacher_id
  where m.user_id = auth.uid() and c.archived_at is null
$$;
grant execute on function public.app_my_classes() to authenticated;

create or replace function public.app_class_leave(p_class bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  delete from pp_class_members where class_id = p_class and user_id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.app_class_leave(bigint) to authenticated;

-- Admin view of a teacher's classes.
create or replace function public.admin_teacher_classes(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'subject_code', c.subject_code,
      'archived', c.archived_at is not null, 'students', (select count(*) from pp_class_members m where m.class_id = c.id)) order by c.created_at)
    from pp_classes c where c.teacher_id = p_user), '[]');
end $$;
grant execute on function public.admin_teacher_classes(uuid) to authenticated;

-- School foreign keys (pp_schools comes from the social helper's B01).
do $$ begin perform public.pp__schools_link_fks(); end $$;
