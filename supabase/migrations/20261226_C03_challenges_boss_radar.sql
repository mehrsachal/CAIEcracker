-- C03 Monthly challenges (E13), weekly boss question (E14), pre-exam radar (E15), ghost compare on the
-- paper result screen (E12, no live dots), and the nightly clean-up of arena rows.
-- Rewards go through pp__grant_reward, so the monthly and lifetime free-credit caps (Admin > Credits) apply.
-- Competitive numbers use auto-marked and AI-checked marks only. Bots never take part (they have no attempts).

-- ---------- helpers ----------
-- Monday of this week in Pakistan time (boss weeks run Monday to Sunday).
create or replace function public.pp__week_start() returns date
language sql stable as $$ select date_trunc('week', now() at time zone 'Asia/Karachi')::date $$;

-- The student's school, if the schools feature has given profiles one (school_id), else null.
create or replace function public.pp__school_of(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select nullif(to_jsonb(p) ->> 'school_id', '') from pp_profiles p where p.user_id = p_uid
$$;

create or replace function public.pp__arena_friends(p_x uuid, p_y uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r boolean := false;
begin
  if p_x = p_y then return false; end if;
  if to_regprocedure('public.pp__are_friends(uuid,uuid)') is not null then
    execute 'select public.pp__are_friends($1, $2)' into r using p_x, p_y;
  end if;
  return coalesce(r, false) and not pp__arena_blocked(p_x, p_y);
end $$;

-- Verified marks of one session: auto-marked and AI-checked parts only (never self-marked).
create or replace function public.pp__verified_marks(p_session uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('marks', coalesce(sum(a.marks_awarded), 0), 'max', coalesce(sum(a.marks_max), 0), 'parts', count(*))
  from pp_attempts a where a.session_id = p_session and coalesce(a.skipped, false) = false
    and (a.marking_method = 'auto' or a.ai_check_id is not null)
$$;

revoke execute on function public.pp__week_start(), public.pp__school_of(uuid), public.pp__arena_friends(uuid, uuid),
  public.pp__verified_marks(uuid) from public, anon, authenticated;

-- =====================================================================
-- Monthly challenges (E13)
-- =====================================================================
create table if not exists public.pp_challenges (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 3 and 60),
  description text not null default '' check (char_length(description) <= 300),
  -- papers: timed papers finished · questions: auto-marked or AI-checked questions · study_days: days practised
  -- duel_wins: wins against real students · boss: boss questions beaten
  kind text not null check (kind in ('papers', 'questions', 'study_days', 'duel_wins', 'boss')),
  target int not null check (target between 1 and 1000),
  subject_code text,
  starts_on date not null,
  ends_on date not null,
  reward int not null default 0 check (reward between 0 and 10),
  active boolean not null default false,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create table if not exists public.pp_challenge_claims (
  challenge_id bigint not null references public.pp_challenges(id) on delete cascade,
  user_id uuid not null references public.pp_profiles(user_id) on delete cascade,
  claimed_at timestamptz not null default now(),
  credited int not null default 0,
  primary key (challenge_id, user_id)
);
alter table public.pp_challenges enable row level security;
alter table public.pp_challenge_claims enable row level security;
revoke all on public.pp_challenges, public.pp_challenge_claims from anon, authenticated;

-- Suggested challenges, switched off until an admin checks dates and rewards and turns them on.
insert into public.pp_challenges(title, description, kind, target, starts_on, ends_on, reward, active, sort)
select * from (values
  ('March mock challenge', 'Finish 5 timed papers in March.', 'papers', 5, date '2027-03-01', date '2027-03-31', 3, false, 1),
  ('April weak spot fix', 'Answer 100 auto-marked or AI-checked questions in April.', 'questions', 100, date '2027-04-01', date '2027-04-30', 2, false, 2),
  ('Streak club', 'Practise on 20 different days this month.', 'study_days', 20, date '2027-02-01', date '2027-02-28', 2, false, 3)
) v(title, description, kind, target, starts_on, ends_on, reward, active, sort)
where not exists (select 1 from public.pp_challenges);

create or replace function public.pp__challenge_progress(p_uid uuid, c public.pp_challenges) returns int
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz := (c.starts_on::timestamp at time zone 'Asia/Karachi');
        b timestamptz := ((c.ends_on + 1)::timestamp at time zone 'Asia/Karachi'); r int;
begin
  if c.kind = 'papers' then
    select count(*) into r from pp_sessions s
    where s.user_id = p_uid and s.mode = 'paper' and s.paper_code is not null and s.finished_at >= a and s.finished_at < b
      and (c.subject_code is null or s.subject_code = c.subject_code)
      and extract(epoch from s.finished_at - s.started_at) >= 0.4 * pp__paper_seconds(s.paper_code, pp__paper_parts(s.paper_code));
  elsif c.kind = 'questions' then
    select count(*) into r from pp_attempts x
    where x.user_id = p_uid and x.created_at >= a and x.created_at < b and coalesce(x.skipped, false) = false
      and (x.marking_method = 'auto' or x.ai_check_id is not null)
      and (c.subject_code is null or x.subject_code = c.subject_code);
  elsif c.kind = 'study_days' then
    select count(distinct s.local_date) into r from pp_sessions s
    where s.user_id = p_uid and s.finished_at >= a and s.finished_at < b
      and (c.subject_code is null or s.subject_code = c.subject_code);
  elsif c.kind = 'duel_wins' then
    -- Wins against a real student who answered at least half the questions (no walkover wins).
    select count(*) into r from pp_duel_players pl join pp_duels d on d.id = pl.duel_id
    where pl.user_id = p_uid and pl.result = 'win' and not d.has_bot and d.finished_at >= a and d.finished_at < b
      and (c.subject_code is null or d.subject_code = c.subject_code)
      and exists (select 1 from pp_duel_players o where o.duel_id = d.id and o.id <> pl.id and not o.is_bot
                  and o.answered * 2 >= cardinality(d.question_ids));
  elsif c.kind = 'boss' then
    select count(*) into r from pp_boss_tries t
    where t.user_id = p_uid and t.correct and t.answered_at >= a and t.answered_at < b
      and (c.subject_code is null or t.subject_code = c.subject_code);
  end if;
  return coalesce(r, 0);
end $$;

-- Running and upcoming challenges (and ones that ended in the last 7 days, to claim), with my progress.
create or replace function public.app_challenges() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); today date := (now() at time zone 'Asia/Karachi')::date;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__arena_on('challenges_enabled', true) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'description', c.description, 'kind', c.kind, 'target', c.target,
      'subject_code', c.subject_code, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'reward', c.reward,
      'state', case when today < c.starts_on then 'upcoming' when today > c.ends_on then 'ended' else 'running' end,
      'days_left', greatest(c.ends_on - today, 0),
      'progress', case when today >= c.starts_on then least(pp__challenge_progress(uid, c), c.target) else 0 end,
      'claimed', cl.challenge_id is not null, 'credited', cl.credited)
    order by (today > c.ends_on), c.starts_on, c.sort)
    from pp_challenges c left join pp_challenge_claims cl on cl.challenge_id = c.id and cl.user_id = uid
    where c.active and c.ends_on >= today - 7 and c.starts_on <= today + 31), '[]'::jsonb);
end $$;

create or replace function public.app_challenge_claim(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c pp_challenges; today date := (now() at time zone 'Asia/Karachi')::date; got int := 0; prog int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into c from pp_challenges where id = p_id and active;
  if c.id is null or today < c.starts_on or today > c.ends_on + 7 then raise exception 'This challenge is not open.' using errcode = 'P0001'; end if;
  if exists (select 1 from pp_challenge_claims where challenge_id = p_id and user_id = uid) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  prog := pp__challenge_progress(uid, c);
  if prog < c.target then raise exception 'Not done yet: % of %.', prog, c.target using errcode = 'P0001'; end if;
  if c.reward > 0 then got := pp__grant_reward(uid, 'challenge:' || c.id, c.reward, c.title); end if;
  insert into pp_challenge_claims(challenge_id, user_id, credited) values (c.id, uid, got) on conflict do nothing;
  return jsonb_build_object('ok', true, 'credited', got, 'capped', c.reward > 0 and got < c.reward);
end $$;

create or replace function public.admin_challenges() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object(
      'claims', (select count(*) from pp_challenge_claims cl where cl.challenge_id = c.id),
      'credited', (select coalesce(sum(credited), 0) from pp_challenge_claims cl where cl.challenge_id = c.id))
    order by c.starts_on desc, c.sort) from pp_challenges c), '[]'::jsonb);
end $$;

-- Creates (p_id null) or edits a challenge.
create or replace function public.admin_save_challenge(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_subject text := nullif(btrim(coalesce(p ->> 'subject_code', '')), '');
begin
  perform pp__require_admin();
  if char_length(btrim(coalesce(p ->> 'title', ''))) not between 3 and 60 then raise exception 'Give the challenge a title of 3 to 60 letters'; end if;
  if char_length(coalesce(p ->> 'description', '')) > 300 then raise exception 'Keep the description under 300 letters'; end if;
  if coalesce(p ->> 'kind', '') not in ('papers', 'questions', 'study_days', 'duel_wins', 'boss') then
    raise exception 'Pick what counts: papers, questions, study_days, duel_wins or boss';
  end if;
  if coalesce(p ->> 'target', '') !~ '^[0-9]{1,4}$' or (p ->> 'target')::int not between 1 and 1000 then raise exception 'Target must be 1 to 1000'; end if;
  if coalesce(p ->> 'reward', '0') !~ '^[0-9]{1,2}$' or coalesce((p ->> 'reward')::int, 0) > 10 then
    raise exception 'Reward must be 0 to 10 credits (the monthly free credit cap still applies)';
  end if;
  if (p ->> 'starts_on') is null or (p ->> 'ends_on') is null or (p ->> 'ends_on')::date < (p ->> 'starts_on')::date then
    raise exception 'Set a start date and an end date on or after it';
  end if;
  if v_subject is not null and not exists (select 1 from pp_subject_access where subject_code = v_subject) then
    raise exception 'Unknown subject %', v_subject;
  end if;
  if p_id is null then
    insert into pp_challenges(title, description, kind, target, subject_code, starts_on, ends_on, reward, active, sort)
    values (btrim(p ->> 'title'), coalesce(btrim(p ->> 'description'), ''), p ->> 'kind', (p ->> 'target')::int, v_subject,
            (p ->> 'starts_on')::date, (p ->> 'ends_on')::date, coalesce((p ->> 'reward')::int, 0),
            coalesce((p ->> 'active')::boolean, false), coalesce((p ->> 'sort')::int, 0));
  else
    update pp_challenges set title = btrim(p ->> 'title'), description = coalesce(btrim(p ->> 'description'), ''), kind = p ->> 'kind',
      target = (p ->> 'target')::int, subject_code = v_subject, starts_on = (p ->> 'starts_on')::date, ends_on = (p ->> 'ends_on')::date,
      reward = coalesce((p ->> 'reward')::int, 0), active = coalesce((p ->> 'active')::boolean, false),
      sort = coalesce((p ->> 'sort')::int, 0), updated_at = now()
    where id = p_id;
    if not found then raise exception 'No such challenge'; end if;
  end if;
  return admin_challenges();
end $$;

create or replace function public.admin_delete_challenge(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_challenges where id = p_id;
  return admin_challenges();
end $$;

-- =====================================================================
-- Weekly boss question (E14): one multiple-choice question a subject a week, one try each.
-- =====================================================================
create table if not exists public.pp_boss (
  week_start date not null,
  subject_code text not null,
  past_question_id int not null,
  accuracy numeric,               -- share right in past auto-marked attempts when picked (null if picked by difficulty)
  picked_by text not null default 'auto' check (picked_by in ('auto', 'admin')),
  created_at timestamptz not null default now(),
  primary key (week_start, subject_code)
);
create table if not exists public.pp_boss_tries (
  week_start date not null,
  subject_code text not null,
  user_id uuid not null references public.pp_profiles(user_id) on delete cascade,
  past_question_id int not null,
  school text,
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  choice text,
  correct boolean,
  credited int not null default 0,
  school_bonus_at timestamptz,
  school_bonus int not null default 0,
  primary key (week_start, subject_code, user_id)
);
create index if not exists pp_boss_tries_school on public.pp_boss_tries (week_start, subject_code, school) where school is not null;
create index if not exists pp_boss_tries_user on public.pp_boss_tries (user_id, answered_at);
alter table public.pp_boss enable row level security;
alter table public.pp_boss_tries enable row level security;
revoke all on public.pp_boss, public.pp_boss_tries from anon, authenticated;

-- This week's boss for a subject, picked on first use: the multiple-choice question with the lowest share
-- right among auto-marked attempts (at least boss_min_attempts students), else a hard one, never repeated
-- within 26 weeks.
create or replace function public.pp__boss_get(p_subject text) returns public.pp_boss
language plpgsql security definer set search_path = public as $$
declare b pp_boss; wk date := pp__week_start(); pick int; acc numeric;
begin
  select * into b from pp_boss where week_start = wk and subject_code = p_subject;
  if b.week_start is not null then return b; end if;
  select a.past_question_id, avg(a.correct::int) into pick, acc
  from pp_attempts a
  join qb_question_content c on c.past_question_id = a.past_question_id and public.pp__bank_owner_ok(c.owner_id)
    and c.answer_type = 'mcq' and coalesce(c.correct_answer ->> 'option', '') ~ '^[A-H]$'
  where a.subject_code = p_subject and a.marking_method = 'auto' and coalesce(a.skipped, false) = false
    and a.created_at > now() - interval '180 days'
    and not exists (select 1 from pp_boss o where o.subject_code = p_subject and o.past_question_id = a.past_question_id and o.week_start > wk - 182)
  group by a.past_question_id
  having count(distinct a.user_id) >= pp__arena_int('boss_min_attempts', 20)
  order by avg(a.correct::int), count(*) desc limit 1;
  if pick is null then
    acc := null;
    if not exists (select 1 from pp_duel_pool where subject_code = p_subject) then perform pp__duel_pool_fill(p_subject); end if;
    select x.past_question_id into pick from pp_duel_pool x
    where x.subject_code = p_subject and pp__duel_key(x.past_question_id) is not null
      and not exists (select 1 from pp_boss o where o.subject_code = p_subject and o.past_question_id = x.past_question_id and o.week_start > wk - 182)
    order by coalesce(x.difficulty, 3) desc, random() limit 1;
  end if;
  if pick is null then return null; end if;
  insert into pp_boss(week_start, subject_code, past_question_id, accuracy) values (wk, p_subject, pick, acc)
  on conflict (week_start, subject_code) do nothing;
  select * into b from pp_boss where week_start = wk and subject_code = p_subject;
  return b;
end $$;

-- Pays the school bonus to everyone at the school who tried, once the school reaches the target.
create or replace function public.pp__boss_school_bonus(p_week date, p_subject text, p_school text) returns void
language plpgsql security definer set search_path = public as $$
declare r record; got int; bonus int := pp__arena_int('boss_school_bonus', 1);
begin
  if p_school is null or bonus <= 0 then return; end if;
  if (select count(*) from pp_boss_tries where week_start = p_week and subject_code = p_subject and school = p_school and answered_at is not null)
     < pp__arena_int('boss_school_target', 5) then return; end if;
  for r in select user_id from pp_boss_tries
           where week_start = p_week and subject_code = p_subject and school = p_school and answered_at is not null and school_bonus_at is null
           limit 500 for update skip locked loop
    got := pp__grant_reward(r.user_id, 'boss_school:' || p_week || ':' || p_subject, bonus, 'Your school unlocked the boss bonus');
    update pp_boss_tries set school_bonus_at = now(), school_bonus = got
    where week_start = p_week and subject_code = p_subject and user_id = r.user_id;
  end loop;
end $$;

-- The boss card for each of my subjects: counts, my try and my school's progress. No question content here.
create or replace function public.app_boss() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); subs text[]; s text; b pp_boss; out jsonb := '[]'::jsonb; t pp_boss_tries; sch text;
  tried int; solved int; sch_tried int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__arena_on('boss_enabled', true) then return out; end if;
  sch := pp__school_of(uid);
  select array(select x from unnest(pp__open_subjects(uid)) x
               where coalesce(cardinality(p.subjects), 0) = 0 or x = any(p.subjects)) into subs
  from pp_profiles p where p.user_id = uid;
  foreach s in array coalesce(subs, '{}') loop
    b := pp__boss_get(s);
    continue when b.week_start is null;
    select count(*) filter (where answered_at is not null), count(*) filter (where correct)
      into tried, solved from pp_boss_tries where week_start = b.week_start and subject_code = s;
    select * into t from pp_boss_tries where week_start = b.week_start and subject_code = s and user_id = uid;
    if sch is not null then
      select count(*) into sch_tried from pp_boss_tries where week_start = b.week_start and subject_code = s and school = sch and answered_at is not null;
      if t.answered_at is not null and t.school_bonus_at is null and sch_tried >= pp__arena_int('boss_school_target', 5) then
        perform pp__boss_school_bonus(b.week_start, s, sch);
        select * into t from pp_boss_tries where week_start = b.week_start and subject_code = s and user_id = uid;
      end if;
    end if;
    out := out || jsonb_build_array(jsonb_build_object(
      'subject_code', s, 'week_start', b.week_start, 'ends_on', b.week_start + 6,
      'tried', tried, 'solved_pct', case when tried >= 10 then round(100.0 * solved / tried) end,
      'reward', pp__arena_int('boss_reward', 1),
      'mine', case when t.user_id is not null then jsonb_build_object('started', true, 'done', t.answered_at is not null,
                 'correct', t.correct, 'credited', t.credited, 'school_bonus', t.school_bonus) end,
      'school', case when sch is not null then jsonb_build_object('tried', sch_tried, 'target', pp__arena_int('boss_school_target', 5),
                 'bonus', pp__arena_int('boss_school_bonus', 1), 'unlocked', sch_tried >= pp__arena_int('boss_school_target', 5)) end));
  end loop;
  return out;
end $$;

-- Starts my one try at this week's boss (uses the daily question limit like any question).
create or replace function public.app_boss_start(p_subject text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); b pp_boss; t pp_boss_tries;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__arena_on('boss_enabled', true) then raise exception 'The boss question is off this week.' using errcode = 'P0001'; end if;
  if not pp__subject_open(p_subject, uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  b := pp__boss_get(p_subject);
  if b.week_start is null then raise exception 'No boss question for this subject yet.' using errcode = 'P0001'; end if;
  select * into t from pp_boss_tries where week_start = b.week_start and subject_code = p_subject and user_id = uid;
  if t.answered_at is not null then
    return jsonb_build_object('done', true, 'correct', t.correct, 'answer', pp__duel_key(t.past_question_id), 'choice', t.choice);
  end if;
  if t.user_id is null then
    perform pp__grant_scans(uid, array[b.past_question_id], true, true);
    perform pp__mark_served(uid, array[b.past_question_id], 'boss', null);
    insert into pp_boss_tries(week_start, subject_code, user_id, past_question_id, school)
    values (b.week_start, p_subject, uid, b.past_question_id, pp__school_of(uid));
  else
    perform pp__grant_scans(uid, array[b.past_question_id], false, false);
  end if;
  return jsonb_build_object('done', false, 'q', pp__duel_question(b.past_question_id));
end $$;

create or replace function public.app_boss_answer(p_subject text, p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); wk date := pp__week_start(); t pp_boss_tries; v_key text; ok boolean; got int := 0;
  v_choice text := upper(left(btrim(coalesce(p_choice, '')), 1));
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if v_choice !~ '^[A-H]$' then raise exception 'Pick one of the options' using errcode = '22023'; end if;
  select * into t from pp_boss_tries where week_start = wk and subject_code = p_subject and user_id = uid for update;
  if t.user_id is null then raise exception 'Start the boss question first.' using errcode = 'P0001'; end if;
  if t.answered_at is not null then raise exception 'You have already tried this week''s boss.' using errcode = 'P0001', hint = 'stale'; end if;
  v_key := pp__duel_key(t.past_question_id);
  ok := v_choice = v_key;
  if ok then got := pp__grant_reward(uid, 'boss:' || wk || ':' || p_subject, pp__arena_int('boss_reward', 1), 'Beat the boss question'); end if;
  update pp_boss_tries set answered_at = now(), choice = v_choice, correct = ok, credited = got
  where week_start = wk and subject_code = p_subject and user_id = uid;
  perform pp__boss_school_bonus(wk, p_subject, t.school);
  return jsonb_build_object('done', true, 'correct', ok, 'answer', v_key, 'choice', v_choice, 'credited', got);
end $$;

create or replace function public.admin_boss() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('week_start', b.week_start, 'subject_code', b.subject_code,
      'past_question_id', b.past_question_id, 'code', pq.code, 'accuracy', b.accuracy, 'picked_by', b.picked_by,
      'tried', (select count(*) from pp_boss_tries t where t.week_start = b.week_start and t.subject_code = b.subject_code and t.answered_at is not null),
      'solved', (select count(*) from pp_boss_tries t where t.week_start = b.week_start and t.subject_code = b.subject_code and t.correct))
    order by b.week_start desc, b.subject_code)
    from pp_boss b left join qb_past_questions pq on pq.id = b.past_question_id
    where b.week_start > pp__week_start() - 56), '[]'::jsonb);
end $$;

-- Sets this week's boss for a subject by hand (only before anyone has tried it).
create or replace function public.admin_set_boss(p_subject text, p_past_question_id int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare wk date := pp__week_start();
begin
  perform pp__require_admin();
  if not exists (select 1 from qb_past_questions pq join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id)
                 where pq.id = p_past_question_id and pq.subject_code = p_subject and c.answer_type = 'mcq'
                   and coalesce(c.correct_answer ->> 'option', '') ~ '^[A-H]$') then
    raise exception 'Pick a multiple choice question from that subject';
  end if;
  if exists (select 1 from pp_boss_tries where week_start = wk and subject_code = p_subject) then
    raise exception 'Students have already tried this week''s boss. Change it next week.';
  end if;
  insert into pp_boss(week_start, subject_code, past_question_id, picked_by) values (wk, p_subject, p_past_question_id, 'admin')
  on conflict (week_start, subject_code) do update set past_question_id = excluded.past_question_id, picked_by = 'admin', accuracy = null, created_at = now();
  return admin_boss();
end $$;

-- =====================================================================
-- Pre-exam radar (E15): anonymous counts, worked out at most every 5 minutes.
-- =====================================================================
create or replace function public.pp__radar() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c pp_arena_cache; v jsonb; day0 timestamptz := date_trunc('day', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi';
begin
  select * into c from pp_arena_cache where key = 'radar';
  if c.key is not null and c.at > now() - interval '5 minutes' then return c.data; end if;
  v := jsonb_build_object(
    'practising_now', (select count(distinct user_id) from pp_attempts where created_at > now() - interval '15 minutes'),
    'practising_today', (select count(distinct user_id) from pp_attempts where created_at >= day0),
    -- Per subject, the topic with the lowest share right today (auto-marked, at least 10 answers from 3 students).
    'most_missed', (select coalesce(jsonb_object_agg(subject_code, jsonb_build_object('topic', title, 'pct_right', pct, 'answers', n)), '{}'::jsonb)
      from (select distinct on (a.subject_code) a.subject_code, t.title, round(100.0 * avg(a.correct::int)) pct, count(*) n
            from pp_attempts a join qb_topics t on t.id = a.topic_id
            where a.created_at >= day0 and a.marking_method = 'auto' and coalesce(a.skipped, false) = false
            group by a.subject_code, t.title having count(*) >= 10 and count(distinct a.user_id) >= 3
            order by a.subject_code, avg(a.correct::int), count(*) desc) x),
    'at', now());
  insert into pp_arena_cache(key, data, at) values ('radar', v, now())
  on conflict (key) do update set data = excluded.data, at = now();
  return v;
end $$;

create or replace function public.app_radar() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__arena_on('radar_enabled', true) then return null; end if;
  return pp__radar();
end $$;

-- =====================================================================
-- Ghost compare (E12): after a paper, how I did against friends' earlier runs of the same paper,
-- or against the average student. Verified marks only; no live dots during the paper.
-- =====================================================================
create or replace function public.app_ghost(p_paper_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); me pp_sessions; mv jsonb; friends jsonb; avg_ jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_paper_code is null then return null; end if;
  select * into me from pp_sessions where user_id = uid and paper_code = p_paper_code and mode = 'paper' and finished_at is not null
  order by finished_at desc limit 1;
  if me.id is null then return null; end if;
  if not pp__subject_open(me.subject_code, uid) then return null; end if;
  mv := pp__verified_marks(me.id) || jsonb_build_object('minutes', round(extract(epoch from me.finished_at - me.started_at) / 60.0));

  select coalesce(jsonb_agg(f order by f ->> 'finished_at' desc), '[]'::jsonb) into friends from (
    select pp__verified_marks(s.id) || jsonb_build_object('name', pp__arena_name(s.user_id),
             'minutes', round(extract(epoch from s.finished_at - s.started_at) / 60.0), 'finished_at', s.finished_at) f
    from (select distinct on (s2.user_id) s2.* from pp_sessions s2
          where s2.paper_code = p_paper_code and s2.mode = 'paper' and s2.finished_at is not null and s2.user_id <> uid
            and s2.finished_at < me.finished_at + interval '1 day'
          order by s2.user_id, s2.finished_at desc limit 500) s
    where pp__arena_friends(uid, s.user_id)
    limit 3) x;

  select case when count(distinct s.user_id) >= 5 then jsonb_build_object('n', count(distinct s.user_id),
           'marks', round(avg((pp__verified_marks(s.id) ->> 'marks')::numeric), 1),
           'max', round(avg((pp__verified_marks(s.id) ->> 'max')::numeric), 1),
           'minutes', round(avg(extract(epoch from s.finished_at - s.started_at) / 60.0))) end
    into avg_
  from (select * from pp_sessions where paper_code = p_paper_code and mode = 'paper' and finished_at is not null and user_id <> uid
        order by finished_at desc limit 300) s;

  return jsonb_build_object('paper_code', p_paper_code, 'me', mv, 'friends', friends, 'average', avg_);
end $$;

-- =====================================================================
-- Nightly clean-up: per-question duel rows and reactions kept 30 days (the duel summary stays).
-- =====================================================================
create or replace function public.pp__arena_cleanup() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pp__duel_sweep();
  perform pp__duel_pool_fill(null);
  delete from pp_duel_answers x using pp_duel_players pl, pp_duels d
  where pl.id = x.player_id and d.id = pl.duel_id and d.status <> 'active' and d.finished_at < now() - interval '30 days';
  delete from pp_duel_reactions where created_at < now() - interval '30 days';
  delete from pp_duels where status = 'expired' and finished_at < now() - interval '30 days';
  delete from pp_arena_presence where seen_at < now() - interval '1 day';
  delete from pp_arena_peaks where day < current_date - 180;
  delete from pp_arena_cache where at < now() - interval '1 day';
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if exists (select 1 from cron.job where jobname = 'cc-arena-cleanup') then
      perform cron.unschedule('cc-arena-cleanup');
    end if;
    -- 02:20 Pakistan time
    perform cron.schedule('cc-arena-cleanup', '20 21 * * *', 'select public.pp__arena_cleanup()');
  end if;
end $$;

-- ---------- grants ----------
revoke all on function public.pp__challenge_progress(uuid, public.pp_challenges), public.pp__boss_get(text),
  public.pp__boss_school_bonus(date, text, text), public.pp__radar(), public.pp__arena_cleanup() from public, anon, authenticated;
revoke all on function public.app_challenges(), public.app_challenge_claim(bigint), public.admin_challenges(),
  public.admin_save_challenge(bigint, jsonb), public.admin_delete_challenge(bigint), public.app_boss(), public.app_boss_start(text),
  public.app_boss_answer(text, text), public.admin_boss(), public.admin_set_boss(text, int), public.app_radar(), public.app_ghost(text)
  from public, anon;
grant execute on function public.app_challenges(), public.app_challenge_claim(bigint), public.admin_challenges(),
  public.admin_save_challenge(bigint, jsonb), public.admin_delete_challenge(bigint), public.app_boss(), public.app_boss_start(text),
  public.app_boss_answer(text, text), public.admin_boss(), public.admin_set_boss(text, int), public.app_radar(), public.app_ghost(text)
  to authenticated;
