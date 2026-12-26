
-- Practice app (CAIEcracker): progress on past-paper parts + signed-in reader RPCs.
create table if not exists public.pp_profiles (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  display_name text,
  xp int not null default 0,
  streak int not null default 0,
  best_streak int not null default 0,
  last_active date,
  daily_goal_xp int not null default 30,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.pp_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mode text not null check (mode in ('lesson','paper','review','weak')),
  subject_code text not null,
  unit_id int, topic_id int, difficulty_min smallint, difficulty_max smallint,
  paper_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  local_date date not null default current_date,
  marks_awarded numeric not null default 0,
  marks_max numeric not null default 0,
  xp_earned int not null default 0
);
create table if not exists public.pp_attempts (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  session_id uuid references public.pp_sessions(id) on delete cascade,
  past_question_id int not null references public.qb_past_questions(id),
  code text, subject_code text, topic_id int, unit_id int,
  difficulty smallint, question_type text,
  marks_awarded numeric not null default 0,
  marks_max numeric not null default 0,
  correct boolean not null default false,
  answer jsonb,
  time_ms int,
  created_at timestamptz not null default now()
);
create index if not exists pp_attempts_user_idx on public.pp_attempts(user_id, created_at desc);
create index if not exists pp_attempts_user_q_idx on public.pp_attempts(user_id, past_question_id);
create index if not exists pp_sessions_user_idx on public.pp_sessions(user_id, finished_at desc);

alter table public.pp_profiles enable row level security;
alter table public.pp_sessions enable row level security;
alter table public.pp_attempts enable row level security;
drop policy if exists pp_profiles_own on public.pp_profiles;
create policy pp_profiles_own on public.pp_profiles for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists pp_sessions_own on public.pp_sessions;
create policy pp_sessions_own on public.pp_sessions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists pp_attempts_own on public.pp_attempts;
create policy pp_attempts_own on public.pp_attempts for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.pp_profiles, public.pp_sessions, public.pp_attempts from anon;
grant select, insert, update, delete on public.pp_profiles, public.pp_sessions, public.pp_attempts to authenticated;
grant usage on sequence public.pp_attempts_id_seq to authenticated;

-- Which parts have content, per topic and difficulty (counts only; fine for anon).
create or replace function public.app_ready_counts()
returns table(subject_code text, topic_id int, unit_id int, difficulty smallint, n int)
language sql stable security definer set search_path = public as $$
  select pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id) as unit_id, pq.difficulty, count(*)::int
  from qb_question_content c
  join qb_past_questions pq on pq.code = c.code
  left join qb_topics t on t.id = pq.topic_id
  where c.owner_id is null and c.stem_blocks is not null
  group by 1,2,3,4
$$;

-- Internal: one question part as jsonb (bank row + topic/unit ids + last result for this user).
create or replace function public.app__part_json(p_pq int)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(b) || jsonb_build_object(
      'topic_id', pq.topic_id,
      'unit_id', coalesce(t.parent_id, t.id),
      'unit_title', u.title,
      'descriptor', pq.descriptor)
  from qb_question_bank b
  join qb_past_questions pq on pq.id = b.past_question_id
  left join qb_topics t on t.id = pq.topic_id
  left join qb_topics u on u.id = coalesce(t.parent_id, t.id)
  where b.past_question_id = p_pq and b.owner_id is null
  limit 1
$$;
revoke all on function public.app__part_json(int) from public, anon, authenticated;

-- Bite-sized lesson: pick questions by subject / unit / topic / difficulty band.
-- p_mode: 'new' (unseen first), 'mistakes' (last attempt not full marks).
create or replace function public.app_questions(
  p_subject text, p_unit_id int default null, p_topic_id int default null,
  p_dmin int default 1, p_dmax int default 5, p_limit int default 6,
  p_mode text default 'new', p_exclude int[] default '{}')
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  return query
  with last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = uid
    order by a.past_question_id, a.created_at desc
  ), pool as (
    select pq.id, lt.correct, lt.created_at as tried_at
    from qb_question_content c
    join qb_past_questions pq on pq.code = c.code
    left join qb_topics t on t.id = pq.topic_id
    left join last_try lt on lt.past_question_id = pq.id
    where c.owner_id is null and c.stem_blocks is not null
      and pq.subject_code = p_subject
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and not (pq.id = any(p_exclude))
      and (p_mode <> 'mistakes' or lt.correct = false)
  )
  select public.app__part_json(p.id)
  from pool p
  order by (p.tried_at is not null), (p.correct is true), random()
  limit greatest(1, least(p_limit, 40));
end $$;

-- Papers in a subject, with how many parts are ready.
create or replace function public.app_papers(p_subject text)
returns table(paper_id int, paper_code text, cie_code text, year int, session text, session_label text,
              component smallint, variant smallint, parts int, ready_parts int, total_marks int, ready_marks int)
language sql stable security definer set search_path = public as $$
  select p.id, p.paper_code, p.cie_code, p.year, p.session, p.session_label, p.component, p.variant,
         count(pq.id)::int,
         count(c.code)::int,
         coalesce(p.total_marks, sum(pq.marks))::int,
         coalesce(sum(pq.marks) filter (where c.code is not null),0)::int
  from qb_papers p
  join qb_past_questions pq on pq.paper_id = p.id
  left join qb_question_content c on c.code = pq.code and c.owner_id is null and c.stem_blocks is not null
  where p.subject_code = p_subject
  group by p.id
  order by p.year desc, p.session desc, p.component, p.variant
$$;

-- Full paper: all ready parts in order (signed-in only).
create or replace function public.app_paper(p_paper_code text)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  return query
  select public.app__part_json(pq.id)
  from qb_papers p join qb_past_questions pq on pq.paper_id = p.id
  join qb_question_content c on c.code = pq.code and c.owner_id is null and c.stem_blocks is not null
  where p.paper_code = p_paper_code or p.cie_code = p_paper_code
  order by pq.id;
end $$;

-- Figure bytes from qb_assets (signed-in only).
create or replace function public.app_asset(p_path text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select mime, encode(bytes,'base64') as b64 into r from qb_assets where path = p_path limit 1;
  if not found then return null; end if;
  return jsonb_build_object('mime', r.mime, 'b64', r.b64);
end $$;

-- Save a finished session with its attempts; marks are clamped to each part's real marks.
-- Updates XP and streak (p_local_date = the learner's own calendar day).
create or replace function public.pp_complete_session(
  p_mode text, p_subject text, p_attempts jsonb,
  p_unit_id int default null, p_topic_id int default null, p_dmin int default null, p_dmax int default null,
  p_paper_code text default null, p_started_at timestamptz default null, p_local_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  d date := coalesce(p_local_date, current_date);
  tot numeric := 0; mx numeric := 0; xp int; prof pp_profiles;
  new_streak int;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_mode not in ('lesson','paper','review','weak') then raise exception 'bad mode'; end if;
  if jsonb_typeof(p_attempts) <> 'array' or jsonb_array_length(p_attempts) = 0 or jsonb_array_length(p_attempts) > 200 then
    raise exception 'attempts must be a non-empty array';
  end if;

  insert into pp_sessions(user_id, mode, subject_code, unit_id, topic_id, difficulty_min, difficulty_max, paper_code, started_at, local_date)
  values (uid, p_mode, p_subject, p_unit_id, p_topic_id, p_dmin, p_dmax, p_paper_code, coalesce(p_started_at, now()), d)
  returning id into sid;

  insert into pp_attempts(user_id, session_id, past_question_id, code, subject_code, topic_id, unit_id, difficulty, question_type,
                          marks_awarded, marks_max, correct, answer, time_ms)
  select uid, sid, pq.id, pq.code, pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id), pq.difficulty, pq.question_type,
         least(greatest(coalesce((a->>'marks_awarded')::numeric,0),0), coalesce(pq.marks,1)),
         coalesce(pq.marks,1),
         least(greatest(coalesce((a->>'marks_awarded')::numeric,0),0), coalesce(pq.marks,1)) >= coalesce(pq.marks,1),
         a->'answer',
         nullif(a->>'time_ms','')::int
  from jsonb_array_elements(p_attempts) a
  join qb_past_questions pq on pq.id = (a->>'past_question_id')::int
  left join qb_topics t on t.id = pq.topic_id;

  select coalesce(sum(marks_awarded),0), coalesce(sum(marks_max),0) into tot, mx from pp_attempts where session_id = sid;
  xp := (tot * 2)::int + case p_mode when 'paper' then 25 else 5 end
        + case when mx > 0 and tot = mx then 5 else 0 end;
  update pp_sessions set marks_awarded = tot, marks_max = mx, xp_earned = xp, finished_at = now() where id = sid;

  insert into pp_profiles(user_id) values (uid) on conflict (user_id) do nothing;
  select * into prof from pp_profiles where user_id = uid for update;
  new_streak := case
    when prof.last_active = d then greatest(prof.streak, 1)
    when prof.last_active = d - 1 then prof.streak + 1
    else 1 end;
  update pp_profiles set xp = xp + xp_new.v, streak = new_streak, best_streak = greatest(best_streak, new_streak),
         last_active = greatest(coalesce(last_active, d), d), updated_at = now()
  from (select xp as v) xp_new
  where user_id = uid
  returning * into prof;

  return jsonb_build_object('session_id', sid, 'marks_awarded', tot, 'marks_max', mx, 'xp_earned', xp, 'profile', to_jsonb(prof));
end $$;

-- Progress and weak-spot data for the signed-in learner.
create or replace function public.pp_my_stats(p_subject text default null)
returns jsonb language sql stable security invoker set search_path = public as $$
  with a as (select * from pp_attempts where user_id = auth.uid() and (p_subject is null or subject_code = p_subject)),
  latest as (select distinct on (past_question_id) * from a order by past_question_id, created_at desc)
  select jsonb_build_object(
    'totals', (select jsonb_build_object('attempts', count(*), 'marks', coalesce(sum(marks_awarded),0), 'max', coalesce(sum(marks_max),0),
                      'questions', count(distinct past_question_id)) from a),
    'by_topic', (select coalesce(jsonb_agg(x order by x.accuracy), '[]') from (
        select a.subject_code, a.unit_id, a.topic_id, t.code as topic_code, t.title as topic_title, u.title as unit_title,
               count(*) as attempts, sum(a.marks_awarded) as marks, sum(a.marks_max) as max,
               round(100.0 * sum(a.marks_awarded) / nullif(sum(a.marks_max),0)) as accuracy,
               (select count(*) from latest l where l.topic_id = a.topic_id and not l.correct) as open_mistakes,
               max(a.created_at) as last_at
        from a left join qb_topics t on t.id = a.topic_id left join qb_topics u on u.id = a.unit_id
        group by a.subject_code, a.unit_id, a.topic_id, t.code, t.title, u.title) x),
    'by_difficulty', (select coalesce(jsonb_agg(x order by x.difficulty), '[]') from (
        select difficulty, count(*) attempts, round(100.0*sum(marks_awarded)/nullif(sum(marks_max),0)) accuracy from a group by difficulty) x),
    'by_type', (select coalesce(jsonb_agg(x order by x.accuracy), '[]') from (
        select question_type, count(*) attempts, round(100.0*sum(marks_awarded)/nullif(sum(marks_max),0)) accuracy from a group by question_type) x),
    'daily', (select coalesce(jsonb_agg(x order by x.day), '[]') from (
        select s.local_date as day, sum(s.xp_earned) xp, count(*) sessions from pp_sessions s
        where s.user_id = auth.uid() and s.local_date > current_date - 35 and (p_subject is null or s.subject_code = p_subject)
        group by s.local_date) x),
    'recent', (select coalesce(jsonb_agg(x order by x.finished_at desc), '[]') from (
        select id, mode, subject_code, paper_code, marks_awarded, marks_max, xp_earned, finished_at from pp_sessions
        where user_id = auth.uid() and (p_subject is null or subject_code = p_subject) order by finished_at desc limit 10) x)
  )
$$;

revoke all on function public.app_questions(text,int,int,int,int,int,text,int[]) from public, anon;
revoke all on function public.app_paper(text) from public, anon;
revoke all on function public.app_asset(text) from public, anon;
revoke all on function public.pp_complete_session(text,text,jsonb,int,int,int,int,text,timestamptz,date) from public, anon;
revoke all on function public.pp_my_stats(text) from public, anon;
grant execute on function public.app_questions(text,int,int,int,int,int,text,int[]) to authenticated;
grant execute on function public.app_paper(text) to authenticated;
grant execute on function public.app_asset(text) to authenticated;
grant execute on function public.pp_complete_session(text,text,jsonb,int,int,int,int,text,timestamptz,date) to authenticated;
grant execute on function public.pp_my_stats(text) to authenticated;
grant execute on function public.app_ready_counts() to anon, authenticated;
grant execute on function public.app_papers(text) to anon, authenticated;
