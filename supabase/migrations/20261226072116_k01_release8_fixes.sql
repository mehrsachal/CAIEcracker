-- K01 (release 8 fixes). Part 1: lab practical papers (needing equipment) leave topic practice, Today's practice, drills and duels;
-- they stay in Papers (tester P18, 26 Dec). Maths Paper 3 is Pure Maths, not a practical, so the list is per subject.
create or replace function public.pp__is_practical(p_subject text, p_component int) returns boolean
language sql immutable as $$
  select coalesce(p_component = 3 and p_subject in ('9702', '9701', '9700', '5054', '5070', '5090'), false)
$$;
revoke execute on function public.pp__is_practical(text, int) from public, anon, authenticated;

create or replace function public.app_questions(p_subject text, p_unit_id integer default null, p_topic_id integer default null,
  p_dmin integer default 1, p_dmax integer default 5, p_limit integer default 6, p_mode text default 'new',
  p_exclude integer[] default '{}', p_components integer[] default null, p_kind text default null)
returns setof jsonb language plpgsql security definer set search_path = public as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
  -- The bank owner check runs once per distinct owner (2 live), not once per part: 3 s down to about 75 ms
  -- for a full Physics pool when measured read-only on the live data (26 Dec).
  with ok as materialized (
    select o from (select distinct owner_id o from qb_question_content) x where public.pp__bank_owner_ok(o)
  ), last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = uid
    order by a.past_question_id, a.created_at desc
  ), pool as (
    select pq.id, lt.correct, lt.created_at as tried_at
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    left join last_try lt on lt.past_question_id = pq.id
    left join pp_syllabus_tags sp on sp.past_question_id = pq.id
    left join pp_syllabus_tags st on st.topic_id = pq.topic_id
    where exists (select 1 from ok where ok.o is not distinct from c.owner_id) and c.stem_blocks is not null
      and pq.subject_code = any(v_open)
      and coalesce(nullif(pq.marks, 0), nullif(c.marks, 0)) is not null
      and (p_subject is null or pq.subject_code = p_subject)
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and (p_components is null or cardinality(p_components) = 0 or pq.component = any(p_components))
      -- lab practicals stay in Papers only, unless a paper's component is asked for by name (tester P18)
      and ((p_components is not null and cardinality(p_components) > 0) or not pp__is_practical(pq.subject_code, pq.component))
      and (p_kind is null or (p_kind = 'mcq' and c.answer_type = 'mcq') or (p_kind = 'written' and coalesce(c.answer_type,'') <> 'mcq'))
      and not (pq.id = any(coalesce(p_exclude, '{}')))
      and (p_mode <> 'mistakes' or lt.correct = false)
      and coalesce(sp.status, st.status, 'valid') <> 'retired'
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

create or replace function public.pp__ready_parts(p_uid uuid, p_subjects text[])
returns table(id int, subject_code text, topic_id int, unit_id int, component smallint, difficulty int, is_mcq boolean, marks numeric,
              tried boolean, last_correct boolean, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  -- the owner check runs once per distinct owner, not once per part (it is not inlined by the planner)
  with owners as materialized (select distinct owner_id o from pp_part_index),
  ok as materialized (select o from owners where public.pp__bank_owner_ok(o)),
  subs as materialized (select array(select unnest(p_subjects) intersect select unnest(pp__open_subjects(p_uid))) a),
  last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = p_uid order by a.past_question_id, a.created_at desc),
  parts as (
    select distinct on (i.past_question_id) i.* from pp_part_index i
    where i.subject_code = any((select a from subs)::text[]) and exists (select 1 from ok where ok.o is not distinct from i.owner_id)
      and not pp__is_practical(i.subject_code, i.component)
      and not exists (select 1 from pp_syllabus_tags st where st.status = 'retired'
                      and (st.past_question_id = i.past_question_id or st.topic_id = i.topic_id))
    order by i.past_question_id, i.is_mcq desc)
  select p.past_question_id, p.subject_code, p.topic_id, p.unit_id, p.component, p.difficulty::int, p.is_mcq, p.marks,
         lt.past_question_id is not null, lt.correct, lt.created_at
  from parts p left join last_try lt on lt.past_question_id = p.past_question_id
$$;

create or replace function public.pp__topic_status(p_uid uuid, p_subject text default null)
returns table(subject_code text, topic_id int, attempts int, verified int, acc int, status text, last_at timestamptz, open_mistakes int)
language sql stable security definer set search_path = public as $$
  with a as (
    select * from pp_attempts x where x.user_id = p_uid and x.topic_id is not null and (p_subject is null or x.subject_code = p_subject)
  ), latest as (
    select distinct on (past_question_id) * from a order by past_question_id, created_at desc
  ), latest_v as (
    select distinct on (past_question_id) * from a
    where not skipped and marking_method in ('auto', 'ai') order by past_question_id, created_at desc
  ), agg as (
    select a.subject_code, a.topic_id, count(*)::int n, max(a.created_at) last_at from a group by 1, 2
  ), v as (
    select l.topic_id, count(*)::int n, sum(l.marks_awarded) m, sum(l.marks_max) x from latest_v l group by 1
  ), mi as (
    -- a part left blank isn't a mistake to fix (tester P26)
    select l.topic_id, count(*) filter (where not l.correct and not l.skipped and l.answer is not null and l.answer <> 'null'::jsonb)::int om from latest l group by 1
  )
  select agg.subject_code, agg.topic_id, agg.n, coalesce(v.n, 0),
         case when v.x > 0 then round(100 * v.m / v.x)::int end,
         case when coalesce(v.n, 0) < 3 or v.x = 0 then 'started'
              when 100 * v.m / v.x >= 85 and v.n >= 10 then 'mastered'
              when 100 * v.m / v.x >= 80 then 'green'
              when 100 * v.m / v.x >= 50 then 'amber'
              else 'red' end,
         agg.last_at, coalesce(mi.om, 0)
  from agg left join v on v.topic_id = agg.topic_id left join mi on mi.topic_id = agg.topic_id
$$;

create or replace function public.app_subject_grid(p_subject text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_open boolean; res jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_subject is null or p_subject !~ '^[0-9]{4}$' then raise exception 'Pick a subject'; end if;
  v_open := pp__subject_open(p_subject, uid);
  with st as (select * from pp__topic_status(uid, p_subject)),
  topic_json as (
    select t.parent_id, jsonb_agg(jsonb_build_object(
             'id', t.id, 'code', t.code, 'title', t.title, 'status', coalesce(st.status, 'untouched'),
             'acc', st.acc, 'attempts', coalesce(st.attempts, 0), 'verified', coalesce(st.verified, 0),
             'open_mistakes', coalesce(st.open_mistakes, 0), 'last_at', st.last_at,
             'freq_label', case when v_open then pp__freq_label(f.share) end) order by t.sort, t.id) j
    from qb_topics t left join st on st.topic_id = t.id left join pp_seg_freq f on f.seg = 't:' || t.id
    where t.subject_code = p_subject and t.parent_id is not null group by t.parent_id
  ), comp as (
    select pq.component, count(*)::int n, sum(l.marks_awarded) m, sum(l.marks_max) x
    from (select distinct on (a.past_question_id) a.* from pp_attempts a
          where a.user_id = uid and a.subject_code = p_subject and not a.skipped and a.marking_method in ('auto', 'ai')
          order by a.past_question_id, a.created_at desc) l
    join qb_past_questions pq on pq.id = l.past_question_id where pq.component is not null group by pq.component
  )
  select jsonb_build_object(
    'subject', p_subject,
    'units', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'code', u.code, 'title', u.title, 'level', u.level,  -- AS / A2 divider in Practice (tester P27)
        'status', coalesce((select st.status from st where st.topic_id = u.id), 'untouched'),
        'topics', coalesce(tj.j, '[]'::jsonb)) order by u.sort, u.id)
      from qb_topics u left join topic_json tj on tj.parent_id = u.id
      where u.subject_code = p_subject and u.parent_id is null), '[]'::jsonb),
    'components', coalesce((select jsonb_agg(jsonb_build_object(
        'component', c.component, 'verified', c.n, 'acc', case when c.x > 0 then round(100 * c.m / c.x)::int end,
        'status', case when c.n < 3 or c.x = 0 then 'started' when 100 * c.m / c.x >= 80 then 'green'
                       when 100 * c.m / c.x >= 50 then 'amber' else 'red' end) order by c.component) from comp c), '[]'::jsonb))
  into res;
  return res;
end $$;

-- Account deletion from Me (tester P5). The student asks here; an admin deletes the account in Admin > Users
-- within 30 days, as Privacy says (payment records the law asks us to keep stay).
-- Security (release 8): the row, with its email, goes when the account is deleted, and any row over 60 days old
-- is purged nightly.
create table if not exists public.pp_deletion_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  requested_at timestamptz not null default now()
);
alter table public.pp_deletion_requests enable row level security;
revoke all on public.pp_deletion_requests from anon, authenticated;
create or replace function public.pp__deletion_requests_purge() returns void
language sql security definer set search_path = public as $$
  delete from pp_deletion_requests where requested_at < now() - interval '60 days'
$$;
revoke execute on function public.pp__deletion_requests_purge() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pp-deletion-purge') then perform cron.unschedule('pp-deletion-purge'); end if;
    perform cron.schedule('pp-deletion-purge', '40 21 * * *', 'select public.pp__deletion_requests_purge()');
  end if;
exception when others then null;
end $$;

create or replace function public.app_request_account_deletion()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into pp_deletion_requests(user_id, email) values (uid, (select email from auth.users where id = uid))
  on conflict (user_id) do nothing;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.app_request_account_deletion() from public, anon;
grant execute on function public.app_request_account_deletion() to authenticated;

create or replace function public.admin_deletion_requests()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', d.user_id, 'email', d.email, 'requested_at', d.requested_at,
    'still_exists', exists (select 1 from auth.users u where u.id = d.user_id)) order by d.requested_at) from pp_deletion_requests d), '[]'::jsonb);
end $$;
revoke execute on function public.admin_deletion_requests() from public, anon;
grant execute on function public.admin_deletion_requests() to authenticated;

-- Papers list took 5 to 8 s for Physics (tester P14): app_papers read every wide content row just to see which
-- parts are ready. This small index answers that from the index alone; app_papers itself is unchanged.
create index if not exists qb_question_content_ready_idx on public.qb_question_content (past_question_id) include (code)
  where owner_id is null and stem_blocks is not null;

create or replace function public.app_arena_enter(p_realtime boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); rt boolean; q pp_arena_queue;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__duel_sweep();
  rt := pp__arena_seen(uid, p_realtime);
  select * into q from pp_arena_queue where user_id = uid;
  return jsonb_build_object(
    'enabled', pp__arena_on('enabled', true),
    -- the practice bot button shows only when a bot can play (tester P15)
    'bots', pp__arena_on('bots_enabled', true) and exists (select 1 from pp_bots b where not b.paused),
    'realtime', rt,
    'counts', pp__arena_counts(),
    'open', to_jsonb(pp__open_subjects(uid)),
    'question_s', pp__arena_int('question_s', 45),
    'live_questions', pp__arena_int('live_questions', 10),
    'link_questions', pp__arena_int('link_questions', 10),
    'bot_wait_s', pp__arena_int('bot_wait_s', 20),
    'scan_room', pp__scan_room(uid),
    'queued', case when q.user_id is not null then jsonb_build_object('subject_code', q.subject_code, 'topic_id', q.topic_id, 'duel_id', q.duel_id) end,
    'active', (select pl.duel_id from pp_duel_players pl join pp_duels d on d.id = pl.duel_id
               where pl.user_id = uid and d.kind = 'live' and d.status = 'active' and d.ends_at > now()
                 and pl.left_at is null order by pl.joined_at desc limit 1));
end $$;
