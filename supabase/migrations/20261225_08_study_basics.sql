-- Study basics: onboarding answers and practice preferences on the profile, session history and review.
alter table public.pp_profiles
  add column if not exists level text,
  add column if not exists subjects text[] not null default '{}',
  add column if not exists goal text,
  add column if not exists struggles text[] not null default '{}',
  add column if not exists onboarded_at timestamptz,
  add column if not exists prefs jsonb not null default '{}'::jsonb;

do $$ begin
  alter table public.pp_profiles add constraint pp_profiles_level_chk check (level is null or level in ('O','A','both'));
  alter table public.pp_profiles add constraint pp_profiles_subjects_chk check (cardinality(subjects) <= 20 and array_to_string(subjects, ',') ~ '^([0-9]{4}(,[0-9]{4})*)?$');
  alter table public.pp_profiles add constraint pp_profiles_goal_chk check (goal is null or length(goal) <= 60);
  alter table public.pp_profiles add constraint pp_profiles_struggles_chk check (cardinality(struggles) <= 12 and length(array_to_string(struggles, '|')) <= 600);
  alter table public.pp_profiles add constraint pp_profiles_prefs_chk check (jsonb_typeof(prefs) = 'object' and length(prefs::text) <= 2000);
exception when duplicate_object then null; end $$;

grant update (level, subjects, goal, struggles, onboarded_at, prefs) on public.pp_profiles to authenticated;

-- A user's finished sessions, newest first.
create or replace function public.app_my_sessions(p_limit int default 30, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(s) order by s.finished_at desc), '[]'::jsonb) from (
    select s.id, s.mode, s.subject_code, s.paper_code, s.unit_id, s.topic_id, s.finished_at, s.marks_awarded, s.marks_max, s.xp_earned,
           (select count(*) from pp_attempts a where a.session_id = s.id)::int as questions,
           (select count(*) from pp_attempts a where a.session_id = s.id and a.skipped)::int as skipped
    from pp_sessions s where s.user_id = auth.uid() and s.finished_at is not null
    order by s.finished_at desc limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) s
$$;

-- One finished session with each question, the user's answer and marks, for review and revisit.
create or replace function public.app_review(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_open text[]; s pp_sessions;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into s from pp_sessions where id = p_session and user_id = uid;
  if s.id is null then return null; end if;
  v_open := pp__open_subjects(uid);
  return jsonb_build_object('session', to_jsonb(s) - 'user_id', 'items', coalesce((
    select jsonb_agg(jsonb_build_object(
      'past_question_id', a.past_question_id, 'code', a.code, 'answer', a.answer,
      'marks_awarded', a.marks_awarded, 'marks_max', a.marks_max, 'correct', a.correct, 'skipped', a.skipped,
      'marking_method', a.marking_method,
      'q', case when a.subject_code = any(v_open) then app__part_json(a.past_question_id) end) order by a.id)
    from pp_attempts a where a.session_id = s.id and a.user_id = uid), '[]'::jsonb));
end $$;

revoke all on function public.app_my_sessions(int, int) from public, anon;
revoke all on function public.app_review(uuid) from public, anon;
grant execute on function public.app_my_sessions(int, int) to authenticated;
grant execute on function public.app_review(uuid) to authenticated;
