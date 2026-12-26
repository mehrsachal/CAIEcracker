-- W03: daily quests and the boss question's rules (design spec 11 sections 2 and 11; quests approved with "Build it as
-- shown": 2 credits for all three, inside the monthly cap). Quests are worked out from what the student already did
-- today (no new table): 3 of 5 picked per student per day. Finishing all three adds 2 credits once a day, as a reward,
-- so the monthly and lifetime caps apply. Boss: 5 credits inside the cap and a "Boss beaten" badge the first time.
-- Bots never take part in either (they have no attempts, sessions or boss tries).

insert into public.pp_settings(key, value) values ('quest_reward', '2') on conflict (key) do nothing;
update public.pp_settings set value = jsonb_set(value, '{boss_reward}', '5') where key = 'arena';

create or replace function public.pp__quests(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := coalesce(pp__today(p_uid), current_date); tz text; n_ans int; n_row int; n_arena int; n_fix int; n_topic int; picks text[];
begin
  select coalesce(timezone, 'Asia/Karachi') into tz from pp_profiles where user_id = p_uid;
  select count(*) filter (where not a.skipped), count(*) filter (where s.mode = 'review' and a.correct and not a.skipped)
    into n_ans, n_fix
  from pp_attempts a join pp_sessions s on s.id = a.session_id where a.user_id = p_uid and s.local_date = today;
  select coalesce(max(run), 0) into n_row from (
    select count(*) run from (
      select a.correct, sum(case when a.correct then 0 else 1 end) over (order by a.created_at, a.id) grp
      from pp_attempts a join pp_sessions s on s.id = a.session_id
      where a.user_id = p_uid and s.local_date = today and not a.skipped) x
    where x.correct group by grp) y;
  select count(*) into n_arena from pp_duel_players where user_id = p_uid and not is_bot and done_at is not null
    and (done_at at time zone tz)::date = today;
  select count(*) into n_topic from pp_sessions where user_id = p_uid and local_date = today and mode = 'lesson' and topic_id is not null;
  select array_agg(k order by md5(p_uid::text || today::text || k)) into picks
  from unnest(array['answer', 'row', 'arena', 'mistakes', 'topic']) k;
  picks := picks[1:3];
  return jsonb_build_object('day', today, 'reward', pp__setting_int('quest_reward', 2),
    'claimed', exists (select 1 from pp_credit_ledger where user_id = p_uid and kind = 'reward' and source_ref = 'quest:' || today),
    'quests', (select jsonb_agg(q order by array_position(picks, q->>'key')) from (
      select jsonb_build_object('key', k, 'label', l, 'icon', ic, 'target', t, 'progress', least(p, t), 'done', p >= t) q
      from (values ('answer', 'Answer 10 questions', 'pencil', 10, n_ans), ('row', 'Get 5 right in a row', 'flame', 5, n_row),
                   ('arena', 'Play 1 arena match', 'swords', 1, n_arena), ('mistakes', 'Fix 3 mistakes', 'review', 3, n_fix),
                   ('topic', 'Finish a topic set', 'target', 1, n_topic)) v(k, l, ic, t, p)
      where k = any(picks)) z));
end $$;
revoke execute on function public.pp__quests(uuid) from public, anon, authenticated;

create or replace function public.app_quests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  return pp__quests(auth.uid());
end $$;
revoke execute on function public.app_quests() from public, anon;
grant execute on function public.app_quests() to authenticated;

create or replace function public.app_quest_claim() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q jsonb; got int;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('quest:' || uid::text));
  q := pp__quests(uid);
  if (q->>'claimed')::boolean then return q || jsonb_build_object('credited', 0); end if;
  if exists (select 1 from jsonb_array_elements(q->'quests') x where not (x->>'done')::boolean) then raise exception 'Finish all three quests first.'; end if;
  got := pp__grant_reward(uid, 'quest:' || (q->>'day'), pp__setting_int('quest_reward', 2), 'Daily quests');
  -- Inside the cap a 0 still marks the day, so the chest can't be opened twice.
  if got = 0 then insert into pp_credit_ledger(user_id, delta, kind, source_ref, note) values (uid, 0, 'reward', 'quest:' || (q->>'day'), 'Daily quests (monthly cap reached)'); end if;
  return pp__quests(uid) || jsonb_build_object('credited', got);
end $$;
revoke execute on function public.app_quest_claim() from public, anon;
grant execute on function public.app_quest_claim() to authenticated;

-- Boss badge: a new badge metric, boss_wins.
create or replace function public.pp__badge_metric_ok(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p) = 'object'
     and (p->>'metric') in ('sessions','streak_best','parts','checked','correct_checked','ai_checks','papers','perfect',
                            'subjects','topics_green','topics_mastered','minutes_total','goal_days','drills','boss_wins')
     and jsonb_typeof(p->'gte') = 'number' and (p->>'gte')::numeric between 1 and 100000
     and (p->>'gte')::numeric = floor((p->>'gte')::numeric)
$$;
create or replace function public.pp__badge_metrics(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr pp_profiles; today date := pp__today(p_uid); goal int; a record; s record; t record; v_drills int := 0; v_min int; v_goal_days int;
begin
  select * into pr from pp_profiles where user_id = p_uid;
  goal := coalesce(pr.daily_goal_min, 15);
  select count(*) filter (where not skipped)::int parts,
         count(*) filter (where not skipped and marking_method in ('auto','ai'))::int checked,
         count(*) filter (where correct and not skipped and marking_method in ('auto','ai'))::int correct_checked,
         count(*) filter (where marking_method = 'ai' and not skipped)::int ai_checks,
         count(distinct subject_code) filter (where not skipped)::int subjects
    into a from pp_attempts where user_id = p_uid;
  select count(*)::int sessions, count(*) filter (where mode = 'paper')::int papers,
         count(*) filter (where marks_max > 0 and marks_awarded >= marks_max
                          and (select count(*) from pp_attempts x where x.session_id = ss.id and not x.skipped) >= 5)::int perfect
    into s from pp_sessions ss where user_id = p_uid and finished_at is not null;
  select count(*) filter (where status in ('green','mastered'))::int green, count(*) filter (where status = 'mastered')::int mastered
    into t from pp__topic_status(p_uid, null);
  select count(*)::int into v_drills from pp_drill_runs where user_id = p_uid;
  select coalesce((sum(ms) / 60000)::int, 0), count(*) filter (where ms >= goal * 60000)::int into v_min, v_goal_days
    from pp__study_days(p_uid, today - 365, today);
  return jsonb_build_object('sessions', s.sessions, 'streak_best', greatest(coalesce(pr.best_streak, 0), coalesce(pr.streak, 0)),
    'parts', a.parts, 'checked', a.checked, 'correct_checked', a.correct_checked, 'ai_checks', a.ai_checks,
    'papers', s.papers, 'perfect', s.perfect, 'subjects', a.subjects, 'topics_green', t.green, 'topics_mastered', t.mastered,
    'minutes_total', v_min, 'goal_days', v_goal_days, 'drills', v_drills,
    'boss_wins', (select count(*) from pp_boss_tries where user_id = p_uid and correct));
end $$;

insert into public.pp_badges(id, name, description, icon, category, criteria, sort)
values ('boss_beaten', 'Boss beaten', 'Get a weekly boss question right.', '👾', 'mastery', '{"metric":"boss_wins","gte":1}', 63)
on conflict (id) do nothing;

-- A right boss answer: credits inside the cap (now 5), then the badge check.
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
  if ok then perform pp__eval_badges(uid); end if;
  return jsonb_build_object('done', true, 'correct', ok, 'answer', v_key, 'choice', v_choice, 'credited', got);
end $$;
