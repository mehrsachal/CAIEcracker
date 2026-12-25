create role anon; create role authenticated; create role service_role;
create schema auth; create schema extensions; create schema storage;
create extension pgcrypto schema extensions;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table storage.objects (id uuid default gen_random_uuid(), name text, bucket_id text, metadata jsonb);
create sequence pp_attempts_id_seq; create sequence qb_components_id_seq; create sequence qb_papers_id_seq; create sequence qb_past_questions_id_seq; create sequence qb_topics_id_seq;
create table public.pp_admins (user_id uuid, created_at timestamp with time zone default now());
create table public.pp_ai_checks (id uuid default gen_random_uuid(), user_id uuid, past_question_id integer, status text default 'pending', marks_awarded numeric, created_at timestamptz default now());
create table public.pp_attempts (id bigint default nextval('pp_attempts_id_seq'::regclass) primary key, user_id uuid default auth.uid(), session_id uuid, past_question_id integer, code text, subject_code text, topic_id integer, unit_id integer, difficulty smallint, question_type text, marks_awarded numeric default 0, marks_max numeric default 0, correct boolean default false, answer jsonb, time_ms integer, created_at timestamp with time zone default now(), marking_method text default 'self'::text, ai_check_id uuid, skipped boolean default false);
create table public.pp_profiles (user_id uuid primary key default auth.uid(), display_name text, xp integer default 0, streak integer default 0, best_streak integer default 0, last_active date, daily_goal_xp integer default 30, created_at timestamp with time zone default now(), updated_at timestamp with time zone default now(), timezone text default 'Asia/Karachi'::text, tz_changed_at timestamp with time zone, level text, subjects text[] default '{}'::text[], goal text, struggles text[] default '{}'::text[], onboarded_at timestamp with time zone, prefs jsonb default '{}'::jsonb, invite_code text);
create table public.pp_served (user_id uuid, past_question_id integer, served_at timestamp with time zone default now(), source text default 'lesson'::text, paper_code text, primary key (user_id, past_question_id));
create table public.pp_sessions (id uuid primary key default gen_random_uuid(), user_id uuid default auth.uid(), mode text, subject_code text, unit_id integer, topic_id integer, difficulty_min smallint, difficulty_max smallint, paper_code text, started_at timestamp with time zone default now(), finished_at timestamp with time zone default now(), local_date date default CURRENT_DATE, marks_awarded numeric default 0, marks_max numeric default 0, xp_earned integer default 0);
create table public.pp_settings (key text primary key, value jsonb, is_public boolean default false, updated_at timestamp with time zone default now(), updated_by uuid);
create table public.pp_wallets (user_id uuid, balance integer default 0);
create table public.qb_components (id integer default nextval('qb_components_id_seq'::regclass), subject_code text, component smallint, name text, level text, duration_min integer, total_marks integer);
create table public.qb_papers (id integer primary key default nextval('qb_papers_id_seq'::regclass), subject_code text, component smallint, variant smallint, session text, year integer, paper_code text, qp_url text, ms_url text, source text, question_count integer, total_marks integer, indexed_at timestamptz default now(), session_label text, cie_code text, er_url text);
create table public.qb_past_questions (id integer primary key default nextval('qb_past_questions_id_seq'::regclass), paper_id integer, question_no text, part text default ''::text, marks integer, page integer, topic_id integer, secondary_topic_ids integer[] default '{}'::integer[], difficulty smallint, difficulty_basis text, descriptor text, question_type text, subject_code text, session text, year integer, component smallint, variant smallint, code text);
create table public.qb_question_content (id uuid default gen_random_uuid(), owner_id uuid, past_question_id integer, code text, answer_type text, stem_blocks jsonb default '[]'::jsonb, options jsonb, correct_answer jsonb, mark_scheme_blocks jsonb default '[]'::jsonb, marks integer);
create table public.qb_topics (id integer primary key default nextval('qb_topics_id_seq'::regclass), subject_code text, code text, parent_id integer, title text, level text, description text, sort integer default 0);
-- helpers that exist live (simplified)
create function public.pp__setting(p_key text) returns jsonb language sql stable as $$ select value from pp_settings where key = p_key $$;
create function public.pp__setting_int(p_key text, p_def int) returns int language sql stable as $$ select coalesce((select (value #>> '{}')::int from pp_settings where key = p_key), p_def) $$;
create function public.pp_is_admin(p uuid) returns boolean language sql stable as $$ select exists (select 1 from pp_admins where user_id = p) $$;
create function public.pp__require_admin() returns uuid language plpgsql stable as $$ begin if not pp_is_admin(auth.uid()) then raise exception 'Admins only' using errcode='42501'; end if; return auth.uid(); end $$;
create function public.pp__today(p_uid uuid) returns date language sql stable as $$ select (now() at time zone coalesce((select timezone from pp_profiles where user_id = p_uid), 'Asia/Karachi'))::date $$;
create function public.pp__setup_user(p_uid uuid, p_name text) returns void language sql as $$ insert into pp_profiles(user_id, display_name) values (p_uid, p_name) on conflict do nothing $$;
create function public.pp__bank_owner_ok(p uuid) returns boolean language sql stable as $$ select true $$;
create function public.pp__open_subjects(p_uid uuid default null) returns text[] language sql stable as $$ select array['9702','9701','9709','4024'] $$;
create function public.pp__subject_open(p_code text, p_uid uuid default null) returns boolean language sql stable as $$ select p_code = any(pp__open_subjects(p_uid)) $$;
create function public.app__part_json(p_pq integer) returns jsonb language sql stable as $$ select jsonb_build_object('past_question_id', p_pq, 'stem_blocks', '[{"type":"text"}]'::jsonb) $$;
create function public.pp__grant_scans(p_uid uuid, p_ids int[], p_count boolean default true, p_all_or_none boolean default false) returns int[] language sql as $$ select p_ids $$;
create function public.pp__mark_served(p_uid uuid, p_ids integer[], p_source text default 'lesson', p_paper text default null) returns void language sql as $$
  insert into pp_served(user_id, past_question_id, source, paper_code) select p_uid, x, p_source, p_paper from unnest(p_ids) x
  on conflict (user_id, past_question_id) do update set served_at = now(), source = excluded.source $$;
-- simplified original session saver: inserts a finished session from attempts and bumps streak
create function public.pp_complete_session(p_mode text, p_subject text, p_attempts jsonb, p_unit_id integer DEFAULT NULL, p_topic_id integer DEFAULT NULL, p_dmin integer DEFAULT NULL, p_dmax integer DEFAULT NULL, p_paper_code text DEFAULT NULL, p_started_at timestamptz DEFAULT NULL, p_local_date date DEFAULT NULL)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); sid uuid; tot numeric; mx numeric;
begin
  insert into pp_sessions(user_id, mode, subject_code, paper_code, local_date, finished_at) values (uid, p_mode, p_subject, p_paper_code, pp__today(uid), null) returning id into sid;
  insert into pp_attempts(user_id, session_id, past_question_id, subject_code, topic_id, marks_awarded, marks_max, correct, time_ms, marking_method, skipped)
  select uid, sid, pq.id, pq.subject_code, pq.topic_id, (x->>'marks_awarded')::numeric, coalesce(pq.marks,1), (x->>'marks_awarded')::numeric >= coalesce(pq.marks,1),
         (x->>'time_ms')::int, coalesce(x->>'method','auto'), false
  from jsonb_array_elements(p_attempts) x join qb_past_questions pq on pq.id = (x->>'past_question_id')::int;
  select sum(marks_awarded), sum(marks_max) into tot, mx from pp_attempts where session_id = sid;
  update pp_sessions set marks_awarded = tot, marks_max = mx, finished_at = now() where id = sid;
  update pp_profiles set streak = case when last_active = pp__today(uid) - 1 then streak + 1 when last_active = pp__today(uid) then greatest(streak,1) else 1 end,
    last_active = pp__today(uid) where user_id = uid;
  update pp_profiles set best_streak = greatest(best_streak, streak) where user_id = uid;
  return jsonb_build_object('session_id', sid, 'marks_awarded', tot, 'marks_max', mx);
end $$;
grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
grant select on pp_profiles, pp_sessions, pp_attempts, qb_papers, qb_past_questions, qb_topics to authenticated;
