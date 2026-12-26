create table if not exists public.pp_scan_paths (
  path text not null, paper_id int not null, question_no text not null,
  primary key (path, paper_id, question_no));
alter table public.pp_scan_paths enable row level security;
revoke all on public.pp_scan_paths from anon, authenticated;

create or replace function public.pp__json_paths(j jsonb) returns setof text
language sql immutable set search_path = public as $$
  select distinct p from (
    select jsonb_path_query(j - 'search_tsv' - 'search_text', 'lax $.**.path') #>> '{}' as p
    union all
    select 'pipeline/' || (jsonb_path_query(j - 'search_tsv' - 'search_text', 'lax $.**.asset') #>> '{}')
  ) x where p like 'pipeline/%'
$$;
revoke execute on function public.pp__json_paths(jsonb) from public, anon, authenticated;

insert into public.pp_scan_paths(path, paper_id, question_no)
select distinct x.p, pq.paper_id, pq.question_no
from public.qb_question_bank b
join public.qb_past_questions pq on pq.id = b.past_question_id
cross join lateral public.pp__json_paths(to_jsonb(b)) x(p)
on conflict do nothing;

create or replace function public.pp__scan_paths_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into pp_scan_paths(path, paper_id, question_no)
  select distinct x.p, pq.paper_id, pq.question_no
  from qb_past_questions pq cross join lateral pp__json_paths(to_jsonb(new)) x(p)
  where pq.id = new.past_question_id
  on conflict do nothing;
  return new;
end $$;
revoke execute on function public.pp__scan_paths_sync() from public, anon, authenticated;
drop trigger if exists qb_content_scan_paths on public.qb_question_content;
create trigger qb_content_scan_paths after insert or update of context_blocks, stem_blocks, mark_scheme_blocks, options
  on public.qb_question_content for each row execute function public.pp__scan_paths_sync();

create table if not exists public.pp_scan_grants (
  user_id uuid not null, paper_id int not null, question_no text not null, granted_at timestamptz not null default now(),
  primary key (user_id, paper_id, question_no));
create table if not exists public.pp_scan_usage (
  user_id uuid not null, day date not null, parts int not null default 0, primary key (user_id, day));
alter table public.pp_scan_grants enable row level security;
alter table public.pp_scan_usage enable row level security;
revoke all on public.pp_scan_grants, public.pp_scan_usage from anon, authenticated;

alter table public.pp_plans add column if not exists daily_scan_limit int check (daily_scan_limit is null or daily_scan_limit between 0 and 100000);
insert into public.pp_settings(key, value) values ('scan_limit_free', '60'), ('scan_limit_paid', '300'), ('usd_pkr_rate', '280')
  on conflict (key) do nothing;

create or replace function public.pp__scan_limit(p_uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from pp_admins where user_id = p_uid) then 1000000
    else greatest(
      pp__setting_int('scan_limit_free', 60),
      coalesce((select max(coalesce(pl.daily_scan_limit, pp__setting_int('scan_limit_paid', 300)))
                from pp_subscriptions s join pp_plans pl on pl.id = s.plan_id
                where s.user_id = p_uid and s.status in ('active', 'trialing', 'past_due')), 0),
      coalesce((select max(coalesce(pl.daily_scan_limit, pp__setting_int('scan_limit_paid', 300)))
                from pp_payments p join pp_plans pl on pl.id = p.plan_id
                where p.user_id = p_uid and p.kind in ('pack', 'subscription') and p.created_at > now() - interval '30 days'
                  and coalesce(p.status, 'paid') not in ('refunded', 'disputed', 'failed')), 0))
  end
$$;
revoke execute on function public.pp__scan_limit(uuid) from public, anon, authenticated;

create or replace function public.pp__grant_scans(p_uid uuid, p_ids int[], p_count boolean default true, p_all_or_none boolean default false)
returns int[] language plpgsql security definer set search_path = public as $$
declare lim int; used int; room int; v_ids int[];
begin
  if p_ids is null or cardinality(p_ids) = 0 then return p_ids; end if;
  v_ids := p_ids;
  if p_count then
    lim := pp__scan_limit(p_uid);
    insert into pp_scan_usage(user_id, day, parts) values (p_uid, (now() at time zone 'utc')::date, 0)
      on conflict (user_id, day) do nothing;
    select parts into used from pp_scan_usage where user_id = p_uid and day = (now() at time zone 'utc')::date for update;
    room := greatest(lim - used, 0);
    if room = 0 or (p_all_or_none and room < cardinality(p_ids)) then
      raise exception 'You have opened % questions today, the most for your plan. More open at midnight UTC, and paid plans include more each day.', lim
        using errcode = 'P0001', hint = 'scan_daily_limit';
    end if;
    v_ids := p_ids[1:room];
    update pp_scan_usage set parts = parts + cardinality(v_ids) where user_id = p_uid and day = (now() at time zone 'utc')::date;
  end if;
  insert into pp_scan_grants(user_id, paper_id, question_no, granted_at)
  select distinct p_uid, pq.paper_id, pq.question_no, now() from qb_past_questions pq where pq.id = any(v_ids)
  on conflict (user_id, paper_id, question_no) do update set granted_at = now();
  return v_ids;
end $$;
revoke execute on function public.pp__grant_scans(uuid, int[], boolean, boolean) from public, anon, authenticated;

create or replace function public.pp__scan_ok(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from pp_admins where user_id = auth.uid())
    or exists (select 1 from pp_scan_paths sp
               join pp_scan_grants g on g.paper_id = sp.paper_id and g.question_no = sp.question_no
               where sp.path = p_path and g.user_id = auth.uid() and g.granted_at > now() - interval '24 hours'))
$$;
revoke execute on function public.pp__scan_ok(text) from public, anon;
grant execute on function public.pp__scan_ok(text) to authenticated;

drop policy if exists "qb images: app users read pipeline" on storage.objects;
create policy "qb images: app users read pipeline" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = 'pipeline'
         and pp__subject_open((storage.foldername(name))[2]) and public.pp__scan_ok(name));

create or replace function public.app_asset(p_path text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; subj text; full_path text;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  full_path := case when split_part(p_path, '/', 1) = 'pipeline' then p_path else 'pipeline/' || p_path end;
  subj := split_part(full_path, '/', 2);
  if not pp__subject_open(subj) or not pp__scan_ok(full_path) then return null; end if;
  select mime, encode(bytes,'base64') as b64 into r from qb_assets where path = p_path limit 1;
  if not found then return null; end if;
  return jsonb_build_object('mime', r.mime, 'b64', r.b64);
end $$;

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
    where public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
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
  ids := pp__grant_scans(uid, ids, true, false);
  perform pp__mark_served(uid, ids, 'lesson', null);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;

create or replace function public.app_paper(p_paper_code text)
returns setof jsonb language plpgsql security definer set search_path to 'public' as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
  select array_agg(id order by ord) into ids from (
    select pq.id, row_number() over (order by nullif(regexp_replace(pq.question_no, '\D', '', 'g'), '')::int nulls last, pq.code) ord
    from qb_papers p join qb_past_questions pq on pq.paper_id = p.id
    join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
    where (p.paper_code = p_paper_code or p.cie_code = p_paper_code) and p.subject_code = any(v_open)
  ) s;
  if ids is null then return; end if;
  ids := pp__grant_scans(uid, ids, true, true);
  perform pp__mark_served(uid, ids, 'paper', p_paper_code);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;

create or replace function public.app_review(p_session uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public' as $function$
declare uid uuid := auth.uid(); v_open text[]; s pp_sessions; ids int[];
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into s from pp_sessions where id = p_session and user_id = uid;
  if s.id is null then return null; end if;
  v_open := pp__open_subjects(uid);
  select array_agg(a.past_question_id) into ids from pp_attempts a where a.session_id = s.id and a.user_id = uid and a.subject_code = any(v_open);
  perform pp__grant_scans(uid, ids, false, false);
  return jsonb_build_object('session', to_jsonb(s) - 'user_id', 'items', coalesce((
    select jsonb_agg(jsonb_build_object(
      'past_question_id', a.past_question_id, 'code', a.code, 'answer', a.answer,
      'marks_awarded', a.marks_awarded, 'marks_max', a.marks_max, 'correct', a.correct, 'skipped', a.skipped,
      'marking_method', a.marking_method,
      'q', case when a.subject_code = any(v_open) then app__part_json(a.past_question_id) end) order by a.id)
    from pp_attempts a where a.session_id = s.id and a.user_id = uid), '[]'::jsonb));
end $function$;

create or replace function public.app_scan_quota() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('limit', pp__scan_limit(auth.uid()),
    'used', coalesce((select parts from pp_scan_usage where user_id = auth.uid() and day = (now() at time zone 'utc')::date), 0))
  where auth.uid() is not null
$$;
revoke execute on function public.app_scan_quota() from public, anon;
grant execute on function public.app_scan_quota() to authenticated;

create or replace function public.admin_set_setting(p_key text, p_value jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value);
begin
  case p_key
    when 'ai_enabled' then if t <> 'boolean' then raise exception 'ai_enabled must be true or false'; end if;
    when 'ai_model' then
      if t <> 'string' or (p_value #>> '{}') !~ '^[a-z0-9-]{2,40}/[a-z0-9._:-]{2,80}$' then raise exception 'model must be an OpenRouter model id like anthropic/claude-haiku-5.5'; end if;
    when 'ai_fallback_model' then
      if t <> 'string' or ((p_value #>> '{}') <> '' and (p_value #>> '{}') !~ '^[a-z0-9-]{2,40}/[a-z0-9._:-]{2,80}$') then raise exception 'fallback must be an OpenRouter model id, or empty for none'; end if;
    when 'ai_effort' then
      if t <> 'string' or (p_value #>> '{}') not in ('low','medium','high') then raise exception 'effort must be low, medium or high'; end if;
    when 'ai_cost_small', 'ai_cost_large' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 100 then raise exception 'cost must be 0 to 100 credits'; end if;
    when 'ai_large_marks' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 50 then raise exception 'threshold must be 1 to 50 marks'; end if;
    when 'ai_hourly_limit', 'ai_daily_user_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 1000 then raise exception 'limit must be 1 to 1000'; end if;
    when 'ai_daily_refund_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 1000 then raise exception 'limit must be 0 to 1000'; end if;
    when 'ai_daily_global_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 1000000 then raise exception 'limit must be 1 to 1000000'; end if;
    when 'scan_limit_free', 'scan_limit_paid' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 100000 then raise exception 'limit must be 0 to 100000 questions a day'; end if;
    when 'usd_pkr_rate' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 10000 then raise exception 'rate must be 1 to 10000 rupees'; end if;
    when 'signup_credits', 'reward_monthly_cap' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 1000 then raise exception 'value must be 0 to 1000'; end if;
    when 'streak_rewards' then
      if t <> 'object' then raise exception 'streak_rewards must be an object like {"7": 2}'; end if;
    when 'currency' then
      if t <> 'string' or (p_value #>> '{}') !~ '^[a-z]{3}$' then raise exception 'currency must be a 3-letter code like usd'; end if;
    when 'app_url' then
      if t <> 'string' or (p_value #>> '{}') !~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$' then raise exception 'app_url must be an https address'; end if;
    else raise exception 'Unknown setting %', p_key;
  end case;
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values (p_key, p_value, false, now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_get_settings();
end $function$;

alter policy "content readable by everyone" on public.qb_subjects to authenticated;
alter policy "content readable by everyone" on public.qb_components to authenticated;
alter policy "content readable by everyone" on public.qb_topics to authenticated;
alter policy "content readable by everyone" on public.qb_units to authenticated;
alter policy "content readable by everyone" on public.qb_items to authenticated;
alter policy "content readable by everyone" on public.qb_papers to authenticated;
alter policy "owner_only subjects hidden" on public.qb_papers to authenticated;
alter policy "content readable by everyone" on public.qb_achievements to authenticated;
alter policy "content readable by everyone" on public.qb_past_questions to authenticated;
alter policy "owner_only subjects hidden" on public.qb_past_questions to authenticated;
alter policy "content readable by everyone" on public.qb_mock_templates to authenticated;

create or replace function public.app__part_json(p_pq integer)
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select (to_jsonb(b) - 'search_tsv' - 'search_text' - 'owner_id' - 'qp_url' - 'ms_url' - 'er_url') || jsonb_build_object(
      'past_question_id', pq.id,
      'topic_id', pq.topic_id,
      'unit_id', coalesce(t.parent_id, t.id),
      'unit_title', u.title,
      'descriptor', pq.descriptor,
      'ref_blocks', public.app__ref_blocks(pq.id),
      'earlier_blocks', public.app__earlier_blocks(pq.id))
  from qb_past_questions pq
  join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id)
  join qb_question_bank b on b.code = c.code and public.pp__bank_owner_ok(b.owner_id) and b.stem_blocks is not null
  left join qb_topics t on t.id = pq.topic_id
  left join qb_topics u on u.id = coalesce(t.parent_id, t.id)
  where pq.id = p_pq
  limit 1
$function$;

revoke select on public.qb_papers from anon, authenticated;