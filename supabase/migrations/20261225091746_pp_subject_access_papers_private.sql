-- Past-paper access (Dec 25, Sachal): papers are visible only to admins (Sachal) until Cambridge gives
-- written permission. One switch, pp_settings.papers_open, opens them to everyone; a subject can still be
-- closed on its own with restricted = true. Enforced in every reader, the image storage policy and AI marking.
create table if not exists public.pp_subject_access (
  subject_code text primary key,
  level text not null check (level in ('O','A')),
  name text not null,
  short text not null,
  emoji text not null default '📘',
  color text not null default '#1cb0f6',
  sort int not null default 100,
  restricted boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.pp_subject_access enable row level security;
revoke all on public.pp_subject_access from anon, authenticated;

insert into public.pp_subject_access(subject_code, level, name, short, emoji, color, sort, restricted) values
  ('9702','A','Physics','Physics','⚛️','#1cb0f6',10,false),
  ('9701','A','Chemistry','Chemistry','🧪','#ce82ff',20,false),
  ('9709','A','Mathematics','Maths','📐','#ff9600',30,false),
  ('9700','A','Biology','Biology','🧬','#58cc02',40,false),
  ('9609','A','Business','Business','💼','#2b70c9',50,false),
  ('9618','A','Computer Science','Computer Sci','💻','#00a3a3',60,false),
  ('9708','A','Economics','Economics','📈','#e5484d',70,false),
  ('4024','O','Mathematics','Maths','📐','#ff9600',110,false),
  ('5054','O','Physics','Physics','⚛️','#1cb0f6',120,false),
  ('5070','O','Chemistry','Chemistry','🧪','#ce82ff',130,false),
  ('5090','O','Biology','Biology','🧬','#58cc02',140,false),
  ('2210','O','Computer Science','Computer Sci','💻','#00a3a3',150,false),
  ('2059','O','Pakistan Studies','Pak Studies','🗺️','#14915f',160,false),
  ('2058','O','Islamiyat','Islamiyat','🕌','#0f8a7e',170,false)
on conflict (subject_code) do nothing;

-- Codes the user may see. Unknown codes are closed by default.
insert into public.pp_settings(key, value, is_public) values ('papers_open', 'false'::jsonb, false)
on conflict (key) do nothing;

create or replace function public.pp__open_subjects(p_uid uuid default auth.uid())
returns text[] language sql stable security definer set search_path = public as $$
  select case
    when p_uid is not null and exists (select 1 from pp_admins where user_id = p_uid)
      then (select coalesce(array_agg(subject_code), '{}') from pp_subject_access)
    when p_uid is not null and coalesce((select (value #>> '{}')::boolean from pp_settings where key = 'papers_open'), false)
      then (select coalesce(array_agg(subject_code), '{}') from pp_subject_access where restricted = false)
    else '{}'::text[] end
$$;
create or replace function public.pp__subject_open(p_code text, p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select p_code = any(pp__open_subjects(p_uid))
$$;
revoke all on function public.pp__open_subjects(uuid) from public, anon;
revoke all on function public.pp__subject_open(text, uuid) from public, anon;
grant execute on function public.pp__open_subjects(uuid) to authenticated, service_role;
grant execute on function public.pp__subject_open(text, uuid) to authenticated, service_role;

-- Ready counts: shared cache, filtered per caller.
create or replace function public.app_ready_counts()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r pp_ready_cache; v_open text[];
begin
  if auth.uid() is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects();
  select * into r from pp_ready_cache where id = 1;
  if r.id is null or (r.refreshed_at <= now() - interval '15 minutes' and pg_try_advisory_xact_lock(724201)) then
    insert into pp_ready_cache(id, data, refreshed_at) values (1, app__ready_counts_compute(), now())
    on conflict (id) do update set data = excluded.data, refreshed_at = excluded.refreshed_at
    returning * into r;
  end if;
  return coalesce((select jsonb_agg(e) from jsonb_array_elements(r.data) e where e->>0 = any(v_open)), '[]'::jsonb);
end $$;

-- Subjects this user can practise, with what is ready. Only subjects with content are listed.
create or replace function public.app_subjects()
returns jsonb language plpgsql security definer set search_path = public as $$
declare counts jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  counts := app_ready_counts();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'code', s.subject_code, 'level', s.level, 'name', s.name, 'short', s.short,
      'emoji', s.emoji, 'color', s.color, 'restricted', s.restricted,
      'ready', x.n, 'mcq', x.mcq) order by s.sort)
    from pp_subject_access s
    join (select e->>0 code, sum((e->>6)::int) n, sum((e->>6)::int) filter (where (e->>5)::boolean) mcq
          from jsonb_array_elements(counts) e group by 1) x on x.code = s.subject_code
    where x.n > 0), '[]'::jsonb);
end $$;
revoke all on function public.app_subjects() from public, anon;
grant execute on function public.app_subjects() to authenticated;

-- Readers: closed subjects return nothing.
create or replace function public.app_questions(p_subject text, p_unit_id integer default null, p_topic_id integer default null,
  p_dmin integer default 1, p_dmax integer default 5, p_limit integer default 6, p_mode text default 'new',
  p_exclude integer[] default '{}', p_components integer[] default null, p_kind text default null)
returns setof jsonb language plpgsql security definer set search_path = public as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
  with last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = uid
    order by a.past_question_id, a.created_at desc
  ), pool as (
    select pq.id, lt.correct, lt.created_at as tried_at
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    left join last_try lt on lt.past_question_id = pq.id
    where c.owner_id is null and c.stem_blocks is not null
      and pq.subject_code = any(v_open)
      and coalesce(nullif(pq.marks, 0), nullif(c.marks, 0)) is not null
      and (p_subject is null or pq.subject_code = p_subject)
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and (p_components is null or cardinality(p_components) = 0 or pq.component = any(p_components))
      and (p_kind is null or (p_kind = 'mcq' and c.answer_type = 'mcq') or (p_kind = 'written' and coalesce(c.answer_type,'') <> 'mcq'))
      and not (pq.id = any(coalesce(p_exclude, '{}')))
      and (p_mode <> 'mistakes' or lt.correct = false)
  ), picked as (
    select p.id, row_number() over (order by (p.tried_at is not null), (p.correct is true), random()) rn
    from pool p order by rn limit greatest(1, least(p_limit, 40))
  )
  select array_agg(id order by rn) into ids from picked;
  if ids is null then return; end if;
  perform pp__mark_served(uid, ids);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;

create or replace function public.app_paper(p_paper_code text)
returns setof jsonb language plpgsql security definer set search_path = public as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
  select array_agg(id order by ord) into ids from (
    select pq.id, row_number() over (order by nullif(regexp_replace(pq.question_no, '\D', '', 'g'), '')::int nulls last, pq.code) ord
    from qb_papers p join qb_past_questions pq on pq.paper_id = p.id
    join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
    where (p.paper_code = p_paper_code or p.cie_code = p_paper_code) and p.subject_code = any(v_open)
  ) s;
  if ids is null then return; end if;
  perform pp__mark_served(uid, ids);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;

create or replace function public.app_papers(p_subject text)
returns table(paper_id integer, paper_code text, cie_code text, year integer, session text, session_label text, component smallint, variant smallint, parts integer, ready_parts integer, total_marks integer, ready_marks integer, duration_min integer, component_name text)
language sql stable security definer set search_path = public as $function$
  select p.id, p.paper_code, p.cie_code, p.year, p.session, p.session_label, p.component, p.variant,
         count(distinct pq.code)::int,
         count(distinct c.code)::int,
         coalesce(p.total_marks, 0)::int,
         coalesce(sum(pq.marks) filter (where c.code is not null),0)::int,
         case when p.subject_code = '9709' and p.year < 2020 then
                case p.component when 1 then 105 when 3 then 105 else 75 end
              else max(k.duration_min) end::int,
         case when p.subject_code = '9709' and p.year < 2020 then
                case p.component when 1 then 'Pure Mathematics 1' when 2 then 'Pure Mathematics 2' when 3 then 'Pure Mathematics 3'
                  when 4 then 'Mechanics 1' when 5 then 'Mechanics 2 (old syllabus)' when 6 then 'Probability & Statistics 1'
                  when 7 then 'Probability & Statistics 2' end
              else max(k.name) end
  from qb_papers p
  join qb_past_questions pq on pq.paper_id = p.id
  left join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
  left join qb_components k on k.subject_code = p.subject_code and k.component = p.component
  where p.subject_code = p_subject and auth.uid() is not null and p_subject = any(pp__open_subjects())
  group by p.id
  order by p.year desc, p.session desc, p.component, p.variant
$function$;

create or replace function public.app_asset(p_path text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; subj text;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  subj := case when split_part(p_path, '/', 1) = 'pipeline' then split_part(p_path, '/', 2) else split_part(p_path, '/', 1) end;
  if not pp__subject_open(subj) then return null; end if;
  select mime, encode(bytes,'base64') as b64 into r from qb_assets where path = p_path limit 1;
  if not found then return null; end if;
  return jsonb_build_object('mime', r.mime, 'b64', r.b64);
end $$;

-- Storage: signed-in users read pipeline images only for open subjects (members keep their own policy).
drop policy if exists "qb images: app users read pipeline" on storage.objects;
create policy "qb images: app users read pipeline" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = 'pipeline'
         and public.pp__subject_open((storage.foldername(name))[2]));

-- AI marking: only questions served to this user in the last 12 hours, in a subject they can see.
create or replace function public.srv_ai_begin(p_user uuid, p_pq integer, p_answer text, p_photo boolean)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare mx numeric; cost int; cid uuid := gen_random_uuid(); n_hour int; lim int; stale record; subj text;
begin
  for stale in select id, user_id, credits from pp_ai_checks
               where status = 'pending' and created_at < now() - interval '4 minutes' for update skip locked loop
    update pp_ai_checks set status = 'failed', error = 'timed out', finished_at = now() where id = stale.id;
    if stale.credits > 0 then perform pp__credit(stale.user_id, stale.credits, 'refund', stale.id::text, 'Refund: AI check timed out'); end if;
  end loop;

  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  select pq.subject_code into subj from qb_past_questions pq where pq.id = p_pq;
  if subj is null or not pp__subject_open(subj, p_user)
     or not exists (select 1 from pp_served s where s.user_id = p_user and s.past_question_id = p_pq and s.served_at > now() - interval '12 hours') then
    raise exception 'no_question' using errcode = 'P0001';
  end if;
  perform 1 from pp_wallets where user_id = p_user for update;
  if exists (select 1 from pp_ai_checks where user_id = p_user and status = 'pending') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  lim := pp__setting_int('ai_hourly_limit', 20);
  select count(*) into n_hour from pp_ai_checks where user_id = p_user and created_at > now() - interval '1 hour';
  if n_hour >= lim then raise exception 'ai_rate_limited' using errcode = 'P0001'; end if;
  if (select count(*) from pp_ai_checks where created_at > now() - interval '1 day') >= pp__setting_int('ai_daily_global_limit', 500) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;

  select coalesce(nullif(pq.marks, 0), nullif(c.marks, 0), 1) into mx
  from qb_past_questions pq join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
  where pq.id = p_pq limit 1;
  if mx is null then raise exception 'no_question' using errcode = 'P0001'; end if;

  cost := case when mx >= pp__setting_int('ai_large_marks', 5) then pp__setting_int('ai_cost_large', 2)
               else pp__setting_int('ai_cost_small', 1) end;
  insert into pp_ai_checks(id, user_id, past_question_id, answer_text, had_photo, credits, marks_max)
  values (cid, p_user, p_pq, left(p_answer, 8000), coalesce(p_photo, false), cost, mx);
  if cost > 0 then
    perform pp__credit(p_user, -cost, 'ai_check', cid::text, 'AI marking check');
  end if;
  return jsonb_build_object('check_id', cid, 'cost', cost, 'marks_max', mx,
                            'model', pp__setting('ai_model') #>> '{}', 'effort', pp__setting('ai_effort') #>> '{}');
end $function$;

-- The public bucket from the first version is empty and unused: make it private.
update storage.buckets set public = false where id = 'paper-media';
drop policy if exists "Public read paper-media" on storage.objects;

-- Admin: the one switch, and per-subject closing.
create or replace function public.admin_set_papers_open(p_open boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values ('papers_open', to_jsonb(p_open), false, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end $$;
revoke all on function public.admin_set_papers_open(boolean) from public, anon;
grant execute on function public.admin_set_papers_open(boolean) to authenticated;

create or replace function public.admin_subjects()
returns jsonb language plpgsql security definer set search_path = public as $$
declare counts jsonb;
begin
  perform pp__require_admin();
  select data into counts from pp_ready_cache where id = 1;
  return jsonb_build_object('papers_open', coalesce((pp__setting('papers_open') #>> '{}')::boolean, false), 'subjects',
    coalesce((select jsonb_agg(jsonb_build_object('code', s.subject_code, 'level', s.level, 'name', s.name,
            'emoji', s.emoji, 'restricted', s.restricted,
            'ready', coalesce((select sum((e->>6)::int) from jsonb_array_elements(coalesce(counts,'[]')) e where e->>0 = s.subject_code), 0))
          order by s.sort) from pp_subject_access s), '[]'::jsonb));
end $$;
create or replace function public.admin_set_subject_access(p_code text, p_restricted boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  update pp_subject_access set restricted = p_restricted, updated_at = now() where subject_code = p_code;
  if not found then raise exception 'Unknown subject' using errcode = 'P0001'; end if;
end $$;
revoke all on function public.admin_subjects() from public, anon;
revoke all on function public.admin_set_subject_access(text, boolean) from public, anon;
grant execute on function public.admin_subjects() to authenticated;
grant execute on function public.admin_set_subject_access(text, boolean) to authenticated;
