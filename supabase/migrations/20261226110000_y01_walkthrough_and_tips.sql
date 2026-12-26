-- Y01: the first walkthrough and the tip engine (Sachal, 26 Dec: "Create a recommendation engine that suggests new
-- features to new users and then follows up", "Implement it but initial app walkthrough should cover all features",
-- "Push initial engagement towards solving a quiz and adding friends/school", "Implement as soon as possible").
-- Plain rules, no AI. The phone picks at most one tip a day from what the server tells it (app_tips); the server keeps
-- one row per student and day, and each night works out which tips lead to real use. Only totals are kept for long.
-- Days inside the state are whole numbers since 1 Jan 2027. Students can't read any of these tables.

-- ---------- tables ----------
create table if not exists public.pp_tip_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object' and length(state::text) <= 4000),
  stage text not null default 'new', night_stage text not null default 'new',
  held boolean not null default false, created_on date not null default current_date, updated_at timestamptz not null default now());
create table if not exists public.pp_tip_daily (        -- anonymous totals, one row per day, tip, stage and group
  day date not null, tip text not null, stage text not null, held boolean not null, first boolean not null,
  seen int not null default 0, opened int not null default 0, closed int not null default 0, helped int not null default 0,
  primary key (day, tip, stage, held, first));
create table if not exists public.pp_tip_cohort (       -- did students come back, by sign-up day
  day date not null, held boolean not null, n int not null, back7 int, back28 int,
  quiz1 int, school7 int, friend7 int,                  -- the two goals: first quiz on day one; school and a friend (counted 14 days in)
  primary key (day, held));
create table if not exists public.pp_tour_daily (       -- where the first walkthrough ends, 'end' = finished. Totals only
  day date not null, stop text not null, n int not null default 0, secs bigint not null default 0, primary key (day, stop));
alter table public.pp_tip_state add column if not exists tour_left text;
create table if not exists public.pp_stage_daily (day date not null, was text not null, now text not null, n int not null, primary key (day, was, now));
alter table public.pp_nudge_log add column if not exists stage text, add column if not exists step smallint, add column if not exists held boolean not null default false;
alter table public.pp_nudge_log alter column text drop not null, alter column action drop not null, alter column action_label drop not null;
create index if not exists pp_nudge_log_day_idx on public.pp_nudge_log (day);
do $$ declare t text; begin
  foreach t in array array['pp_tip_state','pp_tip_daily','pp_tip_cohort','pp_stage_daily','pp_tour_daily'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $$;


create table if not exists public.pp_tour (             -- one row per student: the practice round and the starter chest
  user_id uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  round_ids int[] not null default '{}', round_bot jsonb, round_at timestamptz,
  round_mine int, round_theirs int, round_done_at timestamptz,
  no_round boolean not null default false,              -- none of their subjects has multiple choice (Maths)
  chest_at timestamptz, chest_credits int not null default 0);
alter table public.pp_tour enable row level security;
revoke all on public.pp_tour from anon, authenticated;

-- ---------- settings: limits, tips and their words (Admin edits these) ----------
insert into public.pp_settings(key, value, is_public) values ('tip_config', $cfg${"v": 1,
 "limits": {"on": true, "learning": true, "per_day": 1, "tips_per_week": 3, "banners_per_week": 2, "shows": 3, "gaps": [4, 10], "opened_gap": 3, "tour_gap": 4, "tour_gap_soon": 1, "goal_days": 14, "lapsed_after": 14, "lapsed_every": 30, "lapsed_max": 2, "quiet_from": 23, "quiet_to": 6, "low_score_pct": 40, "min_score": 0.9, "tired": [1, 0.75, 0.55], "explore_1_in": 10, "holdback_pct": 10, "holdback_days": 60, "min_shown": 200, "min_held": 20, "min_total": 500, "learn_low": 0.6, "learn_high": 1.6, "learn_step": 0.1, "pair_min": 50, "exam_from": 45, "exam_hush": 0, "auto_pause_close_pct": 40, "under18_basic": false},
 "features": [
  {"id": "friend_add", "order": 1, "group": "friends", "where": "Friends › People", "button": "Add friend", "fit": {"day2": 3, "week1": 3, "steady": 2, "heavy": 2, "exam": 0, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": true, "says": [{"bold": "Study with a friend", "line": "Add someone you know and cheer each other on."}, {"bold": "Know someone taking {subject}?", "line": "Send them your private invite link."}, {"bold": "Add one friend", "line": "Show your code in class, or search their username."}], "active": true},
  {"id": "school_add", "order": 2, "group": "friends", "where": "Friends › School", "button": "Add school", "fit": {"day2": 3, "week1": 3, "steady": 2, "heavy": 1, "exam": 0, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": true, "says": [{"bold": "Find your classmates", "line": "Add your school to see who else is here."}, {"bold": "Which school are you at?", "line": "Add it to see your school page."}, {"bold": "Search for your school", "line": "Two letters are enough. You can add a missing one."}], "active": true},
  {"id": "exam_date", "order": 3, "group": "habit", "where": "Learn › Today", "button": "Set date", "fit": {"day2": 3, "week1": 3, "steady": 2, "heavy": 1, "exam": 0, "back": 1}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "When are your exams?", "line": "Set the date and see the days left."}, {"bold": "Get a study plan", "line": "Add your exam date and the plan builds itself."}, {"bold": "One tap: exam date", "line": "Pick May/June or Oct/Nov. Change it any time."}], "active": true},
  {"id": "mistakes", "order": 4, "group": "study", "where": "Practice › Mistakes", "button": "Fix them", "fit": {"day2": 2, "week1": 3, "steady": 3, "heavy": 3, "exam": 3, "back": 1}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Wrong answers count too", "line": "Your missed questions are saved to try again."}, {"bold": "{mistakes_open} to try again", "line": "A short set brings them back."}, {"bold": "Try five you missed", "line": "Five questions, then the mark scheme."}], "active": true},
  {"id": "topics", "order": 5, "group": "study", "where": "Learn › Path", "button": "See path", "fit": {"day2": 3, "week1": 3, "steady": 2, "heavy": 1, "exam": 1, "back": 2}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Pick your own topic", "line": "Every topic is open. Start with any one."}, {"bold": "See how strong you are", "line": "Each topic shows new, getting there or strong."}, {"bold": "Five questions, one topic", "line": "Choose the one your class is doing now."}], "active": true},
  {"id": "quests", "order": 6, "group": "habit", "where": "Learn › Quests", "button": "See quests", "fit": {"day2": 2, "week1": 3, "steady": 2, "heavy": 1, "exam": 0, "back": 1}, "regular": true, "under16": true, "flag": "quests", "goal": false, "says": [{"bold": "Three small quests a day", "line": "Finish all three for 2 credits."}, {"bold": "Today's quests are quick", "line": "Most finish while you practise anyway."}, {"bold": "Start with one quest", "line": "Open Quests and pick the shortest."}], "active": true},
  {"id": "drills", "order": 7, "group": "study", "where": "Practice › Drills", "button": "Try a drill", "fit": {"day2": 0, "week1": 2, "steady": 2, "heavy": 2, "exam": 2, "back": 1}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Only got a minute?", "line": "Quick drills cover units, graphs and definitions."}, {"bold": "Warm up before a set", "line": "One short drill, then your questions."}, {"bold": "Try the units drill", "line": "It takes about a minute."}], "active": true},
  {"id": "timed_paper", "order": 8, "group": "papers", "where": "Practice › Papers", "button": "See papers", "fit": {"day2": 0, "week1": 1, "steady": 2, "heavy": 3, "exam": 3, "back": 0}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Ready for a timed paper?", "line": "A full paper, with answers at the end."}, {"bold": "Practise the timing too", "line": "A timed paper shows where the minutes go."}, {"bold": "Pick a paper you know", "line": "Your topics are warm, so try one paper."}], "active": true},
  {"id": "ai_check", "order": 9, "group": "study", "where": "a written answer", "button": "Try it", "fit": {"day2": 0, "week1": 2, "steady": 2, "heavy": 2, "exam": 2, "back": 0}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Get a written answer checked", "line": "See which marks you earned and which you missed."}, {"bold": "Not sure of your marks?", "line": "Ask for a check on your next written answer."}, {"bold": "Check one answer", "line": "You have enough credits for one now."}], "active": true},
  {"id": "duel_friend", "order": 10, "group": "compete", "where": "Compete › Duels", "button": "New duel", "fit": {"day2": 0, "week1": 2, "steady": 2, "heavy": 2, "exam": 0, "back": 0}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Duel a friend", "line": "Same questions for both. Play when it suits you."}, {"bold": "Same ten questions, two players", "line": "Send a duel and compare answers after."}, {"bold": "Start one duel", "line": "Pick a friend and a topic."}], "active": true},
  {"id": "vs_bot", "order": 11, "group": "compete", "where": "Compete › Arena", "button": "Play a bot", "fit": {"day2": 0, "week1": 1, "steady": 2, "heavy": 1, "exam": 0, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Try a practice match", "line": "Play a bot. No rank, no rewards, no pressure."}, {"bold": "Ten quick questions", "line": "A bot match is a gentle way to start."}, {"bold": "One round with a bot", "line": "Leave whenever you like."}], "active": true},
  {"id": "arena", "order": 12, "group": "compete", "where": "Compete › Arena", "button": "See Arena", "fit": {"day2": 0, "week1": 1, "steady": 2, "heavy": 2, "exam": 0, "back": 0}, "regular": true, "under16": false, "flag": null, "goal": false, "says": [{"bold": "Play a live match", "line": "Ten quick questions against another student."}, {"bold": "Fancy a live round?", "line": "If nobody is free, you can play a labelled bot."}, {"bold": "One live round", "line": "Pick your best subject first."}], "active": true},
  {"id": "boss", "order": 13, "group": "compete", "where": "Compete › Boss", "button": "See it", "fit": {"day2": 0, "week1": 0, "steady": 2, "heavy": 3, "exam": 0, "back": 0}, "regular": true, "under16": true, "flag": "boss", "goal": false, "says": [{"bold": "Meet the boss question", "line": "The one fewest students got right. One try."}, {"bold": "This week's boss is in {subject}", "line": "One question, no hints, 5 credits if right."}, {"bold": "Got two minutes?", "line": "Take one try at the boss question."}], "active": true},
  {"id": "study_plan", "order": 14, "group": "habit", "where": "Learn › Today, countdown", "button": "See plan", "fit": {"day2": 0, "week1": 1, "steady": 2, "heavy": 2, "exam": 3, "back": 1}, "regular": true, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Your study plan is ready", "line": "It spreads your topics up to the exam."}, {"bold": "Not sure what comes next?", "line": "Your plan picks the next topic for you."}, {"bold": "Do one item from your plan", "line": "Start with the first on the list."}], "active": true},
  {"id": "focus_timer", "order": 15, "group": "habit", "where": "Learn › Today", "button": "Set timer", "fit": {"day2": 0, "week1": 1, "steady": 2, "heavy": 2, "exam": 2, "back": 0}, "regular": true, "under16": true, "flag": "focus_timer", "goal": false, "says": [{"bold": "Try a focus timer", "line": "25 minutes on, 5 minutes off."}, {"bold": "Studying from a book today?", "line": "The timer counts that time too."}, {"bold": "Start with ten minutes", "line": "Pick Custom and set a short one."}], "active": true},
  {"id": "daily_goal", "order": 16, "group": "habit", "where": "Me › Settings", "button": "Change goal", "fit": {"day2": 0, "week1": 0, "steady": 2, "heavy": 2, "exam": 1, "back": 1}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Make the goal yours", "line": "Pick the minutes that fit your day."}, {"bold": "Is {goal} minutes right?", "line": "Go up or down. You can change it any time."}, {"bold": "Set a goal you like", "line": "Five minutes counts."}], "active": true},
  {"id": "leaderboard", "order": 17, "group": "compete", "where": "Compete › Leaderboard", "button": "See my group", "fit": {"day2": 0, "week1": 1, "steady": 1, "heavy": 2, "exam": 0, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "See your weekly group", "line": "Practice moves you up. Bots are marked."}, {"bold": "A new week, a new group", "line": "See where you stand among real students."}, {"bold": "Take a look at your group", "line": "It starts fresh each week."}], "active": true},
  {"id": "grade", "order": 18, "group": "papers", "where": "Practice", "button": "See grade", "fit": {"day2": 0, "week1": 1, "steady": 2, "heavy": 2, "exam": 3, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "See your predicted grade", "line": "It uses your paper and past grade boundaries."}, {"bold": "One paper gives a first guess", "line": "Two or more make it steadier."}, {"bold": "Check one subject", "line": "Open the grade beside its name."}], "active": true},
  {"id": "share_card", "order": 19, "group": "me", "where": "Me › Stats", "button": "See card", "fit": {"day2": 0, "week1": 0, "steady": 1, "heavy": 2, "exam": 0, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Your progress, as a picture", "line": "Your study grid and badges on one card."}, {"bold": "Pick your three best badges", "line": "They show on your profile and card."}, {"bold": "Make one card", "line": "You choose what to do with it."}], "active": true},
  {"id": "parent_report", "order": 20, "group": "habit", "where": "Me › Settings", "button": "See report", "fit": {"day2": 0, "week1": 0, "steady": 1, "heavy": 1, "exam": 1, "back": 0}, "regular": false, "under16": true, "flag": null, "goal": false, "says": [{"bold": "Show a parent your progress", "line": "A private weekly page. You can turn it off."}, {"bold": "Someone asking how it goes?", "line": "Send them your weekly report."}, {"bold": "Look at your report first", "line": "Then decide if you want to share it."}], "active": true},
  {"id": "school_page", "order": 21, "group": "friends", "where": "Friends › School", "button": "See school", "fit": {"day2": 0, "week1": 1, "steady": 1, "heavy": 1, "exam": 0, "back": 0}, "regular": false, "under16": false, "flag": null, "goal": false, "says": [{"bold": "Your school is here", "line": "See how your school did this week."}, {"bold": "Your school has a page", "line": "Students from it practised this week."}, {"bold": "Take a look at your school", "line": "Your own privacy settings stay as they are."}], "active": true},
  {"id": "share_earn", "order": 22, "group": "me", "where": "Me › Credits", "button": "See how", "fit": {"day2": 0, "week1": 0, "steady": 1, "heavy": 2, "exam": 0, "back": 0}, "regular": false, "under16": false, "flag": "share_earn", "goal": false, "says": [{"bold": "Earn credits by sharing", "line": "Post an app card, paste the link, get 3 credits."}, {"bold": "Like making stories?", "line": "Our templates take a minute."}, {"bold": "Share one post", "line": "Only if you want to. It is optional."}], "active": true},
  {"id": "photo_left", "order": 23, "group": "me", "where": "a written answer", "button": "How it works", "fit": {"day2": 0, "week1": 2, "steady": 3, "heavy": 3, "exam": 2, "back": 0}, "regular": true, "under16": false, "flag": null, "goal": false, "says": [{"bold": "Snap your written answer", "line": "{photo_left} picture answers are left in your plan."}, {"bold": "Your plan includes picture answers", "line": "Take a photo of your working to get it checked."}, {"bold": "Try one photo", "line": "Use your next written question."}], "active": true},
  {"id": "downloads", "order": 24, "group": "me", "where": "Practice › Papers", "button": "See papers", "fit": {"day2": 0, "week1": 1, "steady": 1, "heavy": 2, "exam": 2, "back": 0}, "regular": false, "under16": false, "flag": "cambridge_written_ok", "goal": false, "says": [{"bold": "Take a paper offline", "line": "Downloads are part of your plan."}, {"bold": "No signal where you study?", "line": "Save a paper before you go."}, {"bold": "Save one paper", "line": "Open any paper and press download."}], "active": true}],
 "reminders": [
  {"id": "streak_due", "tier": 1, "on_open": true, "every_days": 3, "stages": "any", "under16": true, "bold": "Keep your {streak}-day streak", "line": "Five minutes today does it.", "button": "Start 5 min", "helped": "another set is finished within 36 hours", "active": true},
  {"id": "exam_soon", "tier": 1, "on_open": true, "every_days": 10, "stages": "any", "under16": true, "bold": "{exam_days} days to {exam_name}", "line": "Your plan shows what to do next.", "button": "See plan", "helped": "another set is finished within 36 hours", "active": true},
  {"id": "idle_topic", "tier": 2, "score": 3.2, "every_days": 7, "stages": "steady heavy exam", "under16": true, "bold": "Back to {idle_topic}?", "line": "There are marks to pick up. Try five questions.", "button": "Practise", "helped": "another set is finished within 36 hours", "active": true},
  {"id": "badge_close", "tier": 2, "score": 2.4, "every_days": 10, "stages": "week1 steady heavy", "under16": true, "bold": "Nearly there: {badge_name}", "line": "{badge_value} of {badge_target} {badge_unit}.", "button": "See badge", "helped": "another set is finished within 36 hours", "active": true},
  {"id": "friend_passed", "tier": 2, "score": 1.6, "every_days": 14, "stages": "steady heavy", "under16": false, "bold": "{friend_passed} studied more this week", "line": "Fancy a duel?", "button": "New duel", "helped": "another set is finished within 36 hours", "active": true}]}$cfg$::jsonb, false),
  ('tour_config', '{"on": true, "off": [], "reward": 2, "invite_contacts": false, "exam_soon_days": 45}'::jsonb, false)
on conflict (key) do nothing;

-- ---------- the old five reminders move into the engine ----------
-- app_home still calls pp__nudge; it now stays silent, so the day's one slot belongs to the engine.
create or replace function public.pp__nudge(p_uid uuid, p_ctx jsonb) returns jsonb
language sql stable security definer set search_path = public as $$ select null::jsonb $$;
revoke execute on function public.pp__nudge(uuid, jsonb) from public, anon, authenticated;

-- ---------- helpers ----------
-- What a phone sends is only trusted after this: known shapes, whole numbers, no days in the future.
create or replace function public.pp__tip_clean(p jsonb, p_today int) returns jsonb
language sql stable security definer set search_path = public as $$
  with ids as (select e->>'id' id from jsonb_array_elements(coalesce(pp__setting('tip_config')->'features', '[]') || coalesce(pp__setting('tip_config')->'reminders', '[]')) e)
  select jsonb_build_object(
    'f', coalesce((select jsonb_object_agg(k, jsonb_build_array(greatest(least((v->>0)::int, p_today + 1), -60), greatest(least((v->>1)::int, p_today + 1), -60), least((v->>2)::int, 99)))
          from jsonb_each(case when jsonb_typeof(p->'f') = 'object' then p->'f' else '{}' end) x(k, v)
          where k in (select id from ids) and v::text ~ '^\[-?\d{1,5}, -?\d{1,5}, \d{1,4}\]$'), '{}'),
    't', coalesce((select jsonb_object_agg(k, jsonb_build_array(least((v->>0)::int, 9), greatest(least((v->>1)::int, p_today + 1), -60), v->>2, least((v->>3)::int, 9), least((v->>4)::int, 1)))
          from jsonb_each(case when jsonb_typeof(p->'t') = 'object' then p->'t' else '{}' end) x(k, v)
          where k in (select id from ids) and v::text ~ '^\[\d{1,3}, -?\d{1,5}, "[ioxul]", \d{1,3}, \d{1,3}\]$'), '{}'),
    'r', coalesce((select jsonb_object_agg(k, greatest(least((v #>> '{}')::int, p_today + 1), -60))
          from jsonb_each(case when jsonb_typeof(p->'r') = 'object' then p->'r' else '{}' end) x(k, v)
          where k in (select id from ids) and v::text ~ '^-?\d{1,5}$'), '{}'),
    'h', coalesce((select jsonb_agg(v order by n) from (select v, n from jsonb_array_elements(case when jsonb_typeof(p->'h') = 'array' then p->'h' else '[]' end) with ordinality x(v, n)
          where v::text ~ '^\[-?\d{1,5}, "[a-z_]{1,24}", "[a-z]{1,12}", "[ioxul]"\]$' and (v->>0)::int <= p_today + 1 and v->>1 in (select id from ids) order by n desc limit 12) y), '[]'))
$$;

create or replace function public.pp__tip_day(p date) returns int language sql immutable as $$ select p - date '2027-01-01' $$;

-- Who is held back: fixed per student, decided once here, not on the phone.
create or replace function public.pp__tip_state(p_uid uuid) returns pp_tip_state
language plpgsql security definer set search_path = public as $$
declare s pp_tip_state; pct int := coalesce((pp__setting('tip_config') #>> '{limits,holdback_pct}')::int, 10);
begin
  select * into s from pp_tip_state where user_id = p_uid;
  if s.user_id is null then
    insert into pp_tip_state(user_id, held, created_on)
    select p_uid, ('x' || substr(md5(p_uid::text || 'hold'), 1, 7))::bit(28)::int % 100 < pct, p.created_at::date from pp_profiles p where p.user_id = p_uid
    on conflict (user_id) do nothing;
    select * into s from pp_tip_state where user_id = p_uid;
  end if;
  return s;
end $$;

-- Merge two phones: earliest first use, latest last use, a closed tip stays closed.
create or replace function public.pp__tip_merge(a jsonb, b jsonb) returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'f', coalesce((select jsonb_object_agg(k, case when x is null then y when y is null then x else
           jsonb_build_array(least((x->>0)::int, (y->>0)::int), greatest((x->>1)::int, (y->>1)::int), greatest((x->>2)::int, (y->>2)::int)) end)
         from (select k, a->'f'->k x, b->'f'->k y from (select jsonb_object_keys(coalesce(a->'f','{}')) union select jsonb_object_keys(coalesce(b->'f','{}'))) q(k)) z), '{}'::jsonb),
    't', coalesce((select jsonb_object_agg(k, case when x is null then y when y is null then x when x->>2 = 'x' then x when y->>2 = 'x' then y
           when (y->>1)::int >= (x->>1)::int then y else x end)
         from (select k, a->'t'->k x, b->'t'->k y from (select jsonb_object_keys(coalesce(a->'t','{}')) union select jsonb_object_keys(coalesce(b->'t','{}'))) q(k)) z), '{}'::jsonb),
    'r', coalesce(b->'r', '{}'::jsonb) || coalesce(a->'r', '{}'::jsonb),
    'h', case when coalesce((b #>> '{h,-1,0}')::int, -1) >= coalesce((a #>> '{h,-1,0}')::int, -1) then coalesce(b->'h', '[]') else a->'h' end)
$$;

-- One call from the phone, sent with the event batch: {state, stage, tip:{id, step, held, what:'i'|'o'|'x'}}.
create or replace function public.app_tip_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s pp_tip_state; t jsonb := p->'tip'; cfg jsonb; d date; lg pp_nudge_log; st text := p->>'stage'; m jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if length(p::text) > 6000 then raise exception 'Too large'; end if;
  s := pp__tip_state(uid);
  if s.user_id is null then return jsonb_build_object('ok', false); end if;
  if st not in ('new','day1','day2','week1','steady','heavy','exam','back') then st := s.stage; end if;
  m := s.state;
  if jsonb_typeof(p->'state') = 'object' then
    begin m := pp__tip_merge(s.state, pp__tip_clean(p->'state', pp__tip_day(pp__today(uid)))); exception when others then m := s.state; end;
    if length(m::text) > 4000 then m := s.state; end if;
  end if;
  -- Nothing new, no write: a phone that repeats itself can't churn the table.
  update pp_tip_state set state = m, stage = coalesce(st, stage), updated_at = now()
  where user_id = uid and (state is distinct from m or stage is distinct from coalesce(st, stage) or updated_at < now() - interval '1 day');
  -- The walkthrough reports once per student: where they left and how long it took. {tour:{stop, secs}}
  if s.tour_left is null and p #>> '{tour,stop}' in ('first_q','set_done','classmates','invite','avatar','round','chest','group','compete','practice','learn','me','friends','help','end') then
    update pp_tip_state set tour_left = p #>> '{tour,stop}' where user_id = uid and tour_left is null;
    if found then
      insert into pp_tour_daily(day, stop, n, secs) values (current_date, p #>> '{tour,stop}', 1, least(greatest(coalesce((p #>> '{tour,secs}')::int, 0), 0), 1800))
      on conflict (day, stop) do update set n = pp_tour_daily.n + 1, secs = pp_tour_daily.secs + excluded.secs;
    end if;
  end if;
  if t is not null then
    cfg := pp__setting('tip_config'); d := pp__today(uid);
    if not exists (select 1 from jsonb_array_elements((cfg->'features') || (cfg->'reminders')) e where e->>'id' = t->>'id') then return jsonb_build_object('ok', false, 'why', 'unknown tip'); end if;
    if pp__is_minor(uid) and exists (select 1 from jsonb_array_elements((cfg->'features') || (cfg->'reminders')) e where e->>'id' = t->>'id' and e->>'under16' = 'false') then return jsonb_build_object('ok', false, 'why', 'not for under 16s'); end if;
    insert into pp_nudge_log(user_id, day, rule_id, kind, stage, step, held)
    values (uid, d, t->>'id', 'tip', coalesce(st, s.stage), least(greatest(coalesce((t->>'step')::int, 1), 1), 9),
            s.held and s.created_on > current_date - coalesce((cfg #>> '{limits,holdback_days}')::int, 60)) on conflict (user_id, day) do nothing;
    select * into lg from pp_nudge_log where user_id = uid and day = d;
    if lg.rule_id is distinct from t->>'id' then return jsonb_build_object('ok', false, 'why', 'one a day'); end if;
    update pp_nudge_log set tapped_at = case when t->>'what' = 'o' then coalesce(tapped_at, now()) else tapped_at end,
                            dismissed_at = case when t->>'what' = 'x' then coalesce(dismissed_at, now()) else dismissed_at end
    where user_id = uid and day = d;
  end if;
  return jsonb_build_object('ok', true, 'state', m);
end $$;

create or replace function public.pp__tip_nightly() returns jsonb
language plpgsql security definer set search_path = public as $$
declare lim jsonb := coalesce(pp__setting('tip_config')->'limits', '{}'); old jsonb := coalesce(pp__setting('tip_weights'), '{}'); d date := current_date - 9;
  n1 numeric; k1 numeric; n0 numeric; k0 numeric; p1 numeric; p0 numeric; avg_gain numeric; w jsonb := '{}'; pr jsonb := '{}'; r record; g numeric;
  lo numeric := coalesce((lim->>'learn_low')::numeric, 0.6); hi numeric := coalesce((lim->>'learn_high')::numeric, 1.6); stp numeric := coalesce((lim->>'learn_step')::numeric, 0.1);
begin
  -- 0. Refresh what active students have used, from what the server itself saw.
  for r in select s.user_id from pp_tip_state s join pp_profiles p on p.user_id = s.user_id where p.last_active >= current_date - 2 and not coalesce(p.is_bot, false) loop
    perform pp__tip_refresh(r.user_id);
  end loop;
  -- 1. Anonymous totals for days whose 7-day wait is over (3 nights redone, so one missed night heals). Real students only.
  delete from pp_tip_daily where day between d - 2 and d;
  insert into pp_tip_daily(day, tip, stage, held, first, seen, opened, closed, helped)
  select l.day, l.rule_id, coalesce(l.stage, 'steady'), l.held, coalesce(l.step, 1) = 1, count(*), count(l.tapped_at), count(l.dismissed_at),
         count(*) filter (where case when s.state->'f' ? l.rule_id
             then (s.state #>> array['f', l.rule_id, '0'])::int between pp__tip_day(l.day) and pp__tip_day(l.day) + 7
               or (s.state #>> array['f', l.rule_id, '1'])::int between pp__tip_day(l.day) and pp__tip_day(l.day) + 7
             when l.rule_id in ('streak_due','exam_soon','idle_topic','badge_close','friend_passed')
             then exists (select 1 from pp_sessions x where x.user_id = l.user_id and x.finished_at > l.shown_at and x.finished_at < l.shown_at + interval '36 hours') else false end)
  from pp_nudge_log l join pp_tip_state s on s.user_id = l.user_id join pp_profiles p on p.user_id = l.user_id
  where l.day between d - 2 and d and l.kind = 'tip' and not coalesce(p.is_bot, false) and not exists (select 1 from pp_admins a where a.user_id = l.user_id) and not exists (select 1 from pp_teachers a where a.user_id = l.user_id)
  group by 1, 2, 3, 4, 5;
  -- 2. Did they come back? Any finished set 7 to 13 days, and 28 to 34 days, after sign-up.
  insert into pp_tip_cohort(day, held, n, back7, back28, quiz1, school7, friend7)
  select s.created_on, s.held, count(*), count(*) filter (where exists (select 1 from pp_sessions x where x.user_id = s.user_id and x.finished_at is not null and x.local_date between s.created_on + 7 and s.created_on + 13)),
         case when s.created_on = current_date - 35 then count(*) filter (where exists (select 1 from pp_sessions x where x.user_id = s.user_id and x.finished_at is not null and x.local_date between s.created_on + 28 and s.created_on + 34)) end,
         count(*) filter (where exists (select 1 from pp_sessions x where x.user_id = s.user_id and x.finished_at is not null and x.local_date <= s.created_on + 1)),
         count(*) filter (where p.school_id is not null),
         count(*) filter (where exists (select 1 from pp_friend_links f where f.status = 'accepted' and (f.a = s.user_id or f.b = s.user_id)))
  from pp_tip_state s join pp_profiles p on p.user_id = s.user_id
  where s.created_on in (current_date - 14, current_date - 35) and not coalesce(p.is_bot, false) and not exists (select 1 from pp_admins a where a.user_id = s.user_id) and not exists (select 1 from pp_teachers a where a.user_id = s.user_id)
  group by 1, 2
  on conflict (day, held) do update set back28 = coalesce(excluded.back28, pp_tip_cohort.back28);
  -- 3. How students moved between stages since last night. "quiet" is decided here: nobody studied for 3 days.
  insert into pp_stage_daily(day, was, now, n)
  select current_date, s.night_stage, x.st, count(*) from pp_tip_state s join pp_profiles p on p.user_id = s.user_id
  cross join lateral (select case when s.stage <> 'new' and coalesce(p.last_active, s.created_on) <= current_date - 3 then 'quiet' else s.stage end st) x
  where not coalesce(p.is_bot, false) group by 2, 3
  on conflict (day, was, now) do update set n = excluded.n;
  update pp_tip_state s set night_stage = case when s.stage <> 'new' and coalesce(p.last_active, s.created_on) <= current_date - 3 then 'quiet' else s.stage end
  from pp_profiles p where p.user_id = s.user_id
    and s.night_stage is distinct from case when s.stage <> 'new' and coalesce(p.last_active, s.created_on) <= current_date - 3 then 'quiet' else s.stage end;
  -- 4. What to favour: gain over the held-back group, pulled towards the average while numbers are small, at most 0.1 a night.
  select coalesce(sum(seen) filter (where not held), 0), coalesce(sum(helped) filter (where not held), 0), coalesce(sum(seen) filter (where held), 0), coalesce(sum(helped) filter (where held), 0)
    into n1, k1, n0, k0 from pp_tip_daily where first and day > current_date - 100 and tip not in ('streak_due','exam_soon','idle_topic','badge_close','friend_passed');
  if n1 >= coalesce((lim->>'min_total')::int, 500) and n0 > 0 and coalesce((lim->>'learning')::boolean, true) then
    p1 := k1 / n1; p0 := k0 / n0; avg_gain := greatest(p1 - p0, 0.01);
    for r in select case when stage is null then tip else tip || '|' || stage end key,
               coalesce(sum(seen) filter (where not held), 0) a1, coalesce(sum(helped) filter (where not held), 0) b1, coalesce(sum(seen) filter (where held), 0) a0, coalesce(sum(helped) filter (where held), 0) b0
             from pp_tip_daily where first and day > current_date - 100 and tip not in ('streak_due','exam_soon','idle_topic','badge_close','friend_passed')
             group by grouping sets ((tip), (tip, stage)) loop
      continue when r.a1 < coalesce((lim->>'min_shown')::int, 200) or r.a0 < coalesce((lim->>'min_held')::int, 20);
      g := (r.b1 + 50 * p1) / (r.a1 + 50) - (r.b0 + 50 * p0) / (r.a0 + 50);
      g := least(hi, greatest(lo, g / avg_gain));
      g := coalesce((old #>> array['tip', r.key])::numeric, 1) + least(stp, greatest(-stp, g - coalesce((old #>> array['tip', r.key])::numeric, 1)));
      w := w || jsonb_build_object(r.key, round(g, 2));
    end loop;
  end if;
  -- 5. What students used next: of those who first used A, how many first used B within 14 days, against the average A. At most 5,000 recent students.
  for r in
    with u as (select s.user_id, e.key k, (e.value->>0)::int first from (select * from pp_tip_state order by updated_at desc limit 5000) s, jsonb_each(coalesce(s.state->'f', '{}')) e),
         a as (select k, count(*) n from u where first <= pp__tip_day(current_date) - 14 group by k having count(*) >= coalesce((lim->>'pair_min')::int, 50)),
         p as (select x.k ka, y.k kb, count(*)::numeric n from u x join u y on y.user_id = x.user_id and y.k <> x.k and y.first between x.first and x.first + 14 where x.first <= pp__tip_day(current_date) - 14 group by 1, 2),
         q as (select p.ka, p.kb, p.n / a.n share from p join a on a.k = p.ka)
    select ka, kb, least(1.25, greatest(0.8, share / nullif(avg(share) over (partition by kb), 0))) v from q loop
    if abs(r.v - 1) >= 0.05 then pr := pr || jsonb_build_object(r.ka || '>' || r.kb, round(r.v, 2)); end if;
  end loop;
  insert into pp_settings(key, value, is_public) values ('tip_weights', jsonb_build_object('at', now(), 'tip', w, 'pair', pr), false)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  -- 6. Keep it small.
  delete from pp_nudge_log where day < current_date - 40;
  delete from pp_tip_daily where day < current_date - 400;
  delete from pp_stage_daily where day < current_date - 400;
  insert into pp_settings(key, value, is_public) values ('tip_night', jsonb_build_object('at', now(), 'weights', (select count(*) from jsonb_object_keys(w)), 'pairs', (select count(*) from jsonb_object_keys(pr))), false)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return pp__setting('tip_night');
end $$;

create or replace function public.admin_tips(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_n int := least(greatest(coalesce(p_days, 30), 7), 180);
begin
  perform pp__require_admin();
  return jsonb_build_object('config', pp__setting('tip_config'), 'weights', pp__setting('tip_weights'), 'tour_config', pp__setting('tour_config'),
    'undo', (select value->>'at' from pp_settings where key = 'tip_config_prev'), 'night', pp__setting('tip_night'),
    'tips', (select coalesce(jsonb_agg(x), '[]') from (select tip, sum(seen) filter (where not held) shown, sum(opened) filter (where not held) opened, sum(closed) filter (where not held) closed,
        sum(helped) filter (where not held and first) used_first, sum(seen) filter (where not held and first) shown_first, sum(helped) filter (where held and first) used_without, sum(seen) filter (where held and first) held_back
        from pp_tip_daily where day > current_date - v_n - 9 group by tip having sum(seen) >= 10 order by 2 desc nulls last) x),
    'back', (select coalesce(jsonb_agg(x), '[]') from (select held, sum(n) students, sum(back7) back7, sum(n) filter (where back28 is not null) students28, sum(back28) back28, sum(quiz1) first_quiz, sum(school7) with_school, sum(friend7) with_friend from pp_tip_cohort group by held) x),
    'tour', (select coalesce(jsonb_agg(x), '[]') from (select stop, sum(n) n, round(sum(secs)::numeric / nullif(sum(n), 0)) avg_secs from pp_tour_daily where day > current_date - v_n group by stop) x),
    'stages', (select coalesce(jsonb_object_agg(now, c), '{}') from (select now, sum(n) c from pp_stage_daily where day = (select max(day) from pp_stage_daily) group by now) x),
    'moves', (select coalesce(jsonb_agg(x), '[]') from (select was, now, sum(n) n from pp_stage_daily where day > current_date - v_n and was <> now group by 1, 2 having sum(n) >= 10 order by 3 desc) x));
end $$;

-- What the student has really used, read from what the server already stores. The phone adds the few things only it sees
-- (opening the leaderboard, the predicted grade and so on). {feature: [first day, last day, number of days]}
create or replace function public.pp__tip_used(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with d as (
    select case when mode = 'review' then 'mistakes' else 'timed_paper' end k, local_date dy from pp_sessions where user_id = p_uid and finished_at is not null and mode in ('review', 'paper')
    union all select 'drills', local_date from pp_drill_runs where user_id = p_uid
    union all select 'drills', local_date from pp_drill_attempts where user_id = p_uid
    union all select 'ai_check', created_at::date from pp_ai_checks where user_id = p_uid and status = 'done'
    union all select 'photo_left', created_at::date from pp_ai_checks where user_id = p_uid and status = 'done' and had_photo
    union all select case when x.has_bot then 'vs_bot' when x.kind = 'live' then 'arena' else 'duel_friend' end, l.done_at::date
      from pp_duel_players l join pp_duels x on x.id = l.duel_id where l.user_id = p_uid and l.done_at is not null
    union all select 'boss', answered_at::date from pp_boss_tries where user_id = p_uid and answered_at is not null
    union all select 'focus_timer', day from pp_active_days where user_id = p_uid and focus_min >= 10
    union all select 'parent_report', created_at::date from pp_parent_links where user_id = p_uid
    union all select 'share_earn', created_at::date from pp_share_posts where user_id = p_uid
    union all select 'friend_add', coalesce(responded_at, created_at)::date from pp_friend_links where (a = p_uid or b = p_uid) and status = 'accepted'
    union all select 'school_add', coalesce(school_changed_at, updated_at)::date from pp_profiles where user_id = p_uid and school_id is not null
    union all select 'exam_date', coalesce(onboarded_at, updated_at)::date from pp_profiles where user_id = p_uid and exam_series is not null
    union all select 'vs_bot', round_done_at::date from pp_tour where user_id = p_uid and round_done_at is not null
    union all select 'quests', created_at::date from pp_credit_ledger where user_id = p_uid and kind = 'reward' and source_ref like 'quest:%'
    union all select 'quests', chest_at::date from pp_tour where user_id = p_uid and chest_at is not null)
  select coalesce(jsonb_object_agg(k, jsonb_build_array(a, b, least(n, 99))), '{}')
  from (select k, pp__tip_day(min(dy)) a, pp__tip_day(max(dy)) b, count(distinct dy) n from d where dy is not null group by k) x
$$;

create or replace function public.pp__tip_refresh(p_uid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m jsonb;
begin
  update pp_tip_state set state = pp__tip_merge(state, jsonb_build_object('f', pp__tip_used(p_uid))) where user_id = p_uid returning state into m;
  return m;
exception when check_violation then return (select state from pp_tip_state where user_id = p_uid);
end $$;

-- Everything the picker needs to know about one student. Read at most once a day per phone.
create or replace function public.pp__tip_facts(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr pp_profiles; d date := pp__today(p_uid); tz text; m jsonb; nb jsonb; cd jsonb; subs text[] := pp__my_subjects(p_uid);
  s record; a record; w record; t record; idle record; prevday date; fr int; paid boolean; acct int; goal int; avgmin numeric;
begin
  select * into pr from pp_profiles where user_id = p_uid;
  if pr.user_id is null then return null; end if;
  tz := coalesce(pr.timezone, 'Asia/Karachi'); goal := coalesce(pr.daily_goal_min, 15);
  begin acct := d - (pr.created_at at time zone tz)::date; exception when others then acct := 99; end;
  select count(*)::int n, count(*) filter (where mode = 'paper')::int papers, count(distinct local_date)::int days, coalesce(bool_or(local_date = d), false) today, max(local_date) filter (where local_date < d) prev
    into s from pp_sessions where user_id = p_uid and finished_at is not null;
  prevday := s.prev;
  select count(*) filter (where not skipped)::int n, count(*) filter (where marking_method = 'self' and not skipped and created_at > now() - interval '60 days')::int self
    into a from pp_attempts where user_id = p_uid;
  select round(sum(marks_awarded) / nullif(sum(marks_max), 0), 2) acc into t from (select marks_awarded, marks_max from pp_attempts where user_id = p_uid and not skipped and marking_method in ('auto', 'ai') order by created_at desc limit 100) x;
  select count(*) filter (where day > d - 7 and ms > 0)::int active7, coalesce((sum(ms) filter (where day > d - 7) / 60000)::int, 0) minutes7,
         count(*) filter (where ms > 0)::int days14, coalesce(avg(ms) filter (where ms > 0) / 60000, 0) avg14 into w from pp__study_days(p_uid, d - 13, d);
  select count(*)::int into fr from pp_friend_links where (pp_friend_links.a = p_uid or pp_friend_links.b = p_uid) and status = 'accepted';
  cd := pp__countdown(p_uid); m := pp__badge_metrics(p_uid); nb := pp__next_badge(p_uid, m);
  select q.title, x.topic_id, x.subject_code into idle from pp__topic_status(p_uid, null) x join qb_topics q on q.id = x.topic_id
    where x.status = 'red' and x.subject_code = any(subs) and x.last_at < now() - interval '14 days' order by x.last_at limit 1;
  paid := exists (select 1 from pp_subscriptions where user_id = p_uid and status in ('active', 'trialing', 'past_due'))
       or exists (select 1 from pp_payments where user_id = p_uid and kind in ('pack', 'subscription') and created_at > now() - interval '30 days' and coalesce(status, 'paid') not in ('refunded', 'disputed', 'failed'));
  return jsonb_build_object(
    'uid', md5(p_uid::text), 'tips_off', coalesce(pr.nudges_off, false) or coalesce(pr.is_bot, false) or pr.onboarded_at is null or exists (select 1 from pp_teachers where user_id = p_uid),
    'under16', coalesce(pr.under16, true), 'under18', coalesce(pr.age_range, 'na') <> '18_plus',
    'account_days', acct, 'sets', s.n, 'papers', s.papers, 'study_days', s.days, 'set_done_today', s.today, 'answers', a.n, 'written_self', a.self,
    'last_set_pct', (select round(100 * marks_awarded / nullif(marks_max, 0)) from pp_sessions where user_id = p_uid and finished_at is not null and local_date = d order by finished_at desc limit 1),
    'accuracy', coalesce(t.acc, 0), 'away', case when prevday is null then 0 else d - prevday end,
    'active7', w.active7, 'minutes7', w.minutes7, 'goal', goal, 'goal_misfit', w.days14 >= 5 and (w.avg14 < goal * 0.5 or w.avg14 > goal * 1.5),
    'mistakes_open', (select coalesce(sum(open_mistakes), 0) from pp__topic_status(p_uid, null) x where x.subject_code = any(subs)),
    'friends', fr, 'school_set', pr.school_id is not null,
    'school_mates', case when pr.school_id is null then 0 else (select count(*) from (select 1 from pp_profiles x where x.school_id = pr.school_id and x.user_id <> p_uid and not coalesce(x.is_bot, false) limit 3) y) end,
    'exam_set', pr.exam_series is not null, 'exam_days', case when cd->>'status' = 'ok' then (cd->>'days')::int end,
    'exam_name', case when cd->>'status' = 'ok' then (cd->>'series_label') || ' ' || (cd->>'year') end,
    'exam_today', cd->>'status' = 'ok' and (cd->>'days')::int = 0 and not (cd->>'approx')::boolean,
    'streak', case when pr.last_active >= d - 1 then coalesce(pr.streak, 0) else 0 end, 'streak_due', coalesce(pr.last_active = d - 1, false),
    'badges', (select count(*) from pp_user_badges where user_id = p_uid),
    'badge_name', nb->>'name', 'badge_progress', coalesce((nb->>'progress')::numeric, 0), 'badge_value', nb->'value', 'badge_target', nb->'target', 'badge_unit', nb->>'unit',
    'idle_topic', idle.title, 'idle_topic_id', idle.topic_id, 'idle_subject', idle.subject_code,
    'friend_passed', case when fr > 0 then pp__friend_passed(p_uid)->>'name' end,
    'has_drills', exists (select 1 from pp_drill_cards where active and subject_code = any(subs)),
    'papers_open', cardinality(pp__open_subjects(p_uid)) > 0,
    'checks_left', case when pp__setting('ai_enabled') = 'true'::jsonb then coalesce((select balance from pp_wallets where user_id = p_uid), 0) else 0 end,
    'boss_open', exists (select 1 from pp_boss b where b.week_start = date_trunc('week', current_date)::date and b.subject_code = any(subs)
                         and not exists (select 1 from pp_boss_tries y where y.user_id = p_uid and y.week_start = b.week_start and y.subject_code = b.subject_code)),
    'paid', paid, 'photo_left', case when paid then coalesce((select sum(left_n) from pp__photo_grants_left(p_uid)), 0) else 0 end, 'downloads_left', 0,
    'slot_used_today', exists (select 1 from pp_nudge_log where user_id = p_uid and day = d),
    'flags', jsonb_build_object('quests', to_regprocedure('public.app_quests()') is not null, 'boss', coalesce((pp__setting('arena')->>'enabled')::boolean, true), 'focus_timer', true,
      'share_earn', coalesce((pp__setting('share_earn')->>'enabled')::boolean, false), 'cambridge_written_ok', pp__cambridge_on()));
end $$;

-- The one read the phone makes. p_v is the version of the limits and words it already holds.
create or replace function public.app_tips(p_v int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s pp_tip_state; cfg jsonb := pp__setting('tip_config'); st jsonb; f jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if cfg is null or not coalesce((cfg #>> '{limits,on}')::boolean, false) then return jsonb_build_object('on', false); end if;
  if not pp__rate_ok(uid, 'tips', 40, interval '1 day') then return jsonb_build_object('on', false); end if;
  s := pp__tip_state(uid);
  if s.user_id is null then return jsonb_build_object('on', false); end if;
  st := pp__tip_refresh(uid);
  f := pp__tip_facts(uid) || jsonb_build_object('held', s.held and s.created_on > current_date - coalesce((cfg #>> '{limits,holdback_days}')::int, 60));
  return jsonb_build_object('on', true, 'v', (cfg->>'v')::int, 'config', case when (cfg->>'v')::int is distinct from p_v then cfg end,
    'weights', coalesce(pp__setting('tip_weights'), '{}') - 'at', 'state', st, 'facts', f);
end $$;

-- "Show hidden tips again" in Settings: tips closed with the × may come back. Nothing else is forgotten.
create or replace function public.app_tips_unhide() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n int; m jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select count(*) into n from pp_tip_state s, jsonb_each(coalesce(s.state->'t', '{}')) e where s.user_id = uid and e.value->>2 = 'x';
  update pp_tip_state set state = jsonb_set(state, '{t}', coalesce((select jsonb_object_agg(k, v) from jsonb_each(coalesce(state->'t', '{}')) x(k, v) where v->>2 <> 'x'), '{}')), updated_at = now()
  where user_id = uid returning state into m;
  return jsonb_build_object('ok', true, 'back', n, 'state', m);
end $$;

-- ---------- the first walkthrough ----------
create or replace function public.pp__tour_row(p_uid uuid) returns pp_tour
language plpgsql security definer set search_path = public as $$
declare t pp_tour;
begin
  insert into pp_tour(user_id) values (p_uid) on conflict (user_id) do nothing;
  select * into t from pp_tour where user_id = p_uid;
  return t;
end $$;

-- The three starter quests: a finished set, an avatar, a practice round. Never a school or a friend.
create or replace function public.pp__tour_quests(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'set', exists (select 1 from pp_sessions where user_id = p_uid and finished_at is not null),
    'avatar', coalesce((select avatar_key is not null from pp_profiles where user_id = p_uid), false),
    'round', coalesce((select round_done_at is not null from pp_tour where user_id = p_uid), false),
    'no_round', coalesce((select no_round from pp_tour where user_id = p_uid), false),
    'chest', coalesce((select chest_at is not null from pp_tour where user_id = p_uid), false),
    'credits', coalesce((select chest_credits from pp_tour where user_id = p_uid), 0))
$$;

create or replace function public.app_tour() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c jsonb := coalesce(pp__setting('tour_config'), '{}'); pr pp_profiles;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__tour_row(uid);
  select * into pr from pp_profiles where user_id = uid;
  return jsonb_build_object('on', coalesce((c->>'on')::boolean, true), 'off', coalesce(c->'off', '[]'), 'reward', coalesce((c->>'reward')::int, 2),
    'contacts', coalesce((c->>'invite_contacts')::boolean, false) and not coalesce(pr.under16, true),
    'exam_soon_days', coalesce((c->>'exam_soon_days')::int, 45),
    'exam_days', case when pp__countdown(uid)->>'status' = 'ok' then (pp__countdown(uid)->>'days')::int end,
    'school', pr.school_id is not null, 'avatar', pr.avatar_key, 'under16', coalesce(pr.under16, true), 'age', pr.age_range,
    'quests', pp__tour_quests(uid));
end $$;

-- The first three questions: the easiest multiple choice in the first subject that has it. With none, up to two short
-- written parts from the usual first quiz. Asked for before the profile is saved, so the subjects come from the screen.
create or replace function public.app_tour_quiz(p_subjects text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s text; ids int[]; n int := 0; q jsonb;
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  foreach s in array coalesce(p_subjects[1:8], '{}') loop
    continue when s is null or not pp__subject_open(s, uid);
    select array_agg(id order by difficulty, rnd) into ids from (
      select r.id, r.difficulty, random() rnd from pp__ready_parts(uid, array[s]) r where r.is_mcq and not r.tried order by r.difficulty, random() limit 3) x;
    if coalesce(cardinality(ids), 0) = 3 then
      ids := pp__grant_scans(uid, ids, true, false);
      perform pp__mark_served(uid, ids, 'lesson', null);
      return jsonb_build_object('kind', 'mcq', 'subject', s, 'questions', (select jsonb_agg(public.app__part_json(x.id) order by x.n) from unnest(ids) with ordinality x(id, n)));
    end if;
  end loop;
  foreach s in array coalesce(p_subjects[1:8], '{}') loop
    select jsonb_agg(j) into q from (select j from public.app_first_quiz(s) j limit 2) x;
    if q is not null then return jsonb_build_object('kind', 'written', 'subject', s, 'questions', q); end if;
  end loop;
  return jsonb_build_object('kind', 'none');
end $$;

-- A 3-question practice round against the gentlest bot. The bot is always labelled, is not told to lose, and nothing
-- from the round reaches the boards, the feed or the student's record.
create or replace function public.app_tour_round() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s text; ids int[]; b record; plan jsonb;
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  perform pp__tour_row(uid);
  if not pp__rate_ok(uid, 'tour_round', 5, interval '1 day') then raise exception 'That is enough practice rounds for today.'; end if;
  foreach s in array pp__my_subjects(uid) loop
    select array_agg(id) into ids from (select r.id from pp__ready_parts(uid, array[s]) r where r.is_mcq and not r.tried and r.difficulty <= 3 order by r.difficulty, random() limit 3) x;
    exit when coalesce(cardinality(ids), 0) = 3;
  end loop;
  if coalesce(cardinality(ids), 0) < 3 then
    update pp_tour set no_round = true where user_id = uid;
    return jsonb_build_object('ok', false, 'quests', pp__tour_quests(uid));
  end if;
  ids := pp__grant_scans(uid, ids, true, true);
  select p.display_name as name, x.avatar, coalesce((x.skill->>s)::numeric, (x.skill->>'default')::numeric, 60) skill, x.speed_min_s, x.speed_max_s into b
    from pp_bots x join pp_profiles p on p.user_id = x.user_id where not x.paused order by coalesce((x.skill->>'default')::numeric, 60), x.created_at limit 1;
  select jsonb_agg(jsonb_build_object('ok', random() < least(0.9, greatest(0.2, coalesce(b.skill, 55) / 100.0)),
           'ms', round(1000 * (greatest(coalesce(b.speed_min_s, 8), 6) + random() * greatest(coalesce(b.speed_max_s, 20) - greatest(coalesce(b.speed_min_s, 8), 6), 2)))) order by g) into plan from generate_series(1, 3) g;
  update pp_tour set round_ids = ids, round_bot = plan, round_at = now(), no_round = false where user_id = uid;
  return jsonb_build_object('ok', true, 'subject', s, 'bot', jsonb_build_object('name', coalesce(b.name, 'Practice bot'), 'avatar', coalesce(b.avatar, '🤖'), 'is_bot', true), 'plan', plan,
    'questions', (select jsonb_agg(public.app__part_json(x.id) order by x.n) from unnest(ids) with ordinality x(id, n)));
end $$;

create or replace function public.app_tour_round_done(p_choices text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_tour; mine int;
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  select * into t from pp_tour where user_id = uid for update;
  if t.user_id is null or cardinality(t.round_ids) <> 3 or t.round_at < now() - interval '1 hour' then raise exception 'Start a round first'; end if;
  if coalesce(cardinality(p_choices), 0) <> 3 then raise exception 'Answer all three'; end if;
  select count(*)::int into mine from unnest(t.round_ids) with ordinality q(id, n) where pp__duel_key(q.id) = p_choices[q.n::int];
  update pp_tour set round_mine = mine, round_theirs = (select count(*) from jsonb_array_elements(t.round_bot) x where (x->>'ok')::boolean), round_ids = '{}',
         round_done_at = coalesce(round_done_at, now()) where user_id = uid returning * into t;
  return jsonb_build_object('mine', t.round_mine, 'theirs', t.round_theirs, 'quests', pp__tour_quests(uid));
end $$;

-- Opens the starter chest once per account, inside the monthly reward cap. Subjects with no multiple choice need two quests.
create or replace function public.app_tour_chest() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q jsonb; n int; amt int := least(greatest(coalesce((pp__setting('tour_config')->>'reward')::int, 2), 0), 5);
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform 1 from pp_tour where user_id = uid for update;
  if not found then perform pp__tour_row(uid); perform 1 from pp_tour where user_id = uid for update; end if;
  q := pp__tour_quests(uid);
  if (q->>'chest')::boolean then return jsonb_build_object('ok', true, 'again', true, 'credits', 0, 'quests', q); end if;
  if not ((q->>'set')::boolean and (q->>'avatar')::boolean and ((q->>'round')::boolean or (q->>'no_round')::boolean)) then
    return jsonb_build_object('ok', false, 'quests', q);
  end if;
  n := pp__grant_reward(uid, 'starter:1', amt, 'Starter quests');
  update pp_tour set chest_at = now(), chest_credits = n where user_id = uid;
  return jsonb_build_object('ok', true, 'credits', n, 'balance', (select balance from pp_wallets where user_id = uid), 'quests', pp__tour_quests(uid));
end $$;

-- ---------- Admin ----------
create or replace function public.pp__tip_text_ok(p text, p_max int) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(char_length(btrim(p)) between 2 and p_max and p !~* '(https?:|www\.|[<>]|\mrs\.? ?\d|[$£€]|\w\.(com|pk|net|org|io|me|app)\M)', false)
$$;

-- p = {limits:{...}} or {tip:{id, active, fit, says, button}} or {tour:{...}} or {undo:true}. Every number has a range,
-- one tip a day can't be changed, and the version before the last change is kept.
create or replace function public.admin_save_tips(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg jsonb; prev jsonb; k text; v jsonb; r numeric[]; i int; id text := p #>> '{tip,id}'; list text; x jsonb; t jsonb := p->'tip';
  ranges jsonb := '{"tips_per_week":[0,3],"banners_per_week":[0,2],"shows":[1,3],"opened_gap":[2,14],"tour_gap":[2,14],"tour_gap_soon":[1,7],"goal_days":[0,30],"lapsed_after":[7,60],"lapsed_every":[14,90],"lapsed_max":[0,2],"quiet_from":[20,23],"quiet_to":[5,9],"low_score_pct":[0,60],"min_score":[0.5,3],"explore_1_in":[4,50],"holdback_pct":[0,30],"holdback_days":[14,90],"exam_from":[14,90],"exam_hush":[0,30]}';
begin
  perform pp__require_admin();
  select value into cfg from pp_settings where key = 'tip_config' for update;
  if p ? 'tour' then
    if jsonb_typeof(p #> '{tour,off}') is distinct from 'array' or exists (select 1 from jsonb_array_elements_text(p #> '{tour,off}') o where o not in ('classmates','invite','avatar','round','chest','group','compete','practice','learn','me','friends','help')) then raise exception 'Unknown stop'; end if;
    update pp_settings set value = jsonb_build_object('on', (p #>> '{tour,on}')::boolean, 'off', p #> '{tour,off}', 'reward', least(greatest((p #>> '{tour,reward}')::int, 0), 5),
      'invite_contacts', (p #>> '{tour,invite_contacts}')::boolean, 'exam_soon_days', least(greatest((p #>> '{tour,exam_soon_days}')::int, 14), 90)), updated_at = now() where key = 'tour_config';
    return admin_tips(30);
  end if;
  if (p->>'undo')::boolean then
    select value->'config' into prev from pp_settings where key = 'tip_config_prev';
    if prev is null then raise exception 'Nothing to undo'; end if;
    prev := jsonb_set(prev, '{v}', to_jsonb((cfg->>'v')::int + 1));
  elsif p ? 'limits' then
    prev := cfg;
    for k, v in select * from jsonb_each(p->'limits') loop
      if k in ('on', 'learning', 'under18_basic') then
        if jsonb_typeof(v) <> 'boolean' then raise exception '% is on or off', k; end if;
      elsif ranges ? k then
        r := array[(ranges #>> array[k, '0'])::numeric, (ranges #>> array[k, '1'])::numeric];
        if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between r[1] and r[2] then raise exception '% must be between % and %', k, r[1], r[2]; end if;
        if k <> 'min_score' and (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) then raise exception '% must be a whole number', k; end if;
      elsif k = 'gaps' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) <> 2 or (v->>0)::int not between 2 and 14 or (v->>1)::int not between (v->>0)::int and 60 then raise exception 'The gaps are 2 to 14 days, then longer, up to 60'; end if;
      else raise exception 'Unknown setting %', left(k, 30); end if;
      prev := jsonb_set(prev, array['limits', k], v);
    end loop;
    prev := jsonb_set(prev, '{v}', to_jsonb((cfg->>'v')::int + 1));
  elsif id is not null then
    foreach list in array array['features', 'reminders'] loop
      select ord - 1, e into i, x from jsonb_array_elements(cfg->list) with ordinality q(e, ord) where e->>'id' = id;
      exit when x is not null;
    end loop;
    if x is null then raise exception 'Unknown tip'; end if;
    if t ? 'active' then x := jsonb_set(x, '{active}', to_jsonb((t->>'active')::boolean)); end if;
    if t ? 'button' then if not pp__tip_text_ok(t->>'button', 16) then raise exception 'Button: 2 to 16 letters, no links or prices'; end if; x := jsonb_set(x, '{button}', to_jsonb(btrim(t->>'button'))); end if;
    if list = 'features' then
      if t ? 'says' then
        if jsonb_typeof(t->'says') <> 'array' or jsonb_array_length(t->'says') <> 3 or exists (select 1 from jsonb_array_elements(t->'says') s where not pp__tip_text_ok(s->>'bold', 44) or not pp__tip_text_ok(s->>'line', 70)) then
          raise exception 'Three wordings: a title of up to 44 letters and a line of up to 70, no links or prices'; end if;
        x := jsonb_set(x, '{says}', (select jsonb_agg(jsonb_build_object('bold', btrim(s->>'bold'), 'line', btrim(s->>'line')) order by n) from jsonb_array_elements(t->'says') with ordinality y(s, n)));
      end if;
      if t ? 'fit' then
        if exists (select 1 from jsonb_each(t->'fit') f where f.key not in ('day2','week1','steady','heavy','exam','back') or f.value::text !~ '^[0-3]$') then raise exception 'Fit is 0 to 3 for each stage'; end if;
        x := jsonb_set(x, '{fit}', (x->'fit') || (t->'fit'));
      end if;
    else
      if t ? 'bold' then if not pp__tip_text_ok(t->>'bold', 44) then raise exception 'Title: up to 44 letters, no links or prices'; end if; x := jsonb_set(x, '{bold}', to_jsonb(btrim(t->>'bold'))); end if;
      if t ? 'line' then if not pp__tip_text_ok(t->>'line', 70) then raise exception 'Line: up to 70 letters, no links or prices'; end if; x := jsonb_set(x, '{line}', to_jsonb(btrim(t->>'line'))); end if;
    end if;
    prev := jsonb_set(jsonb_set(cfg, array[list, i::text], x), '{v}', to_jsonb((cfg->>'v')::int + 1));
  else raise exception 'Nothing to save'; end if;
  insert into pp_settings(key, value, is_public) values ('tip_config_prev', jsonb_build_object('at', now(), 'config', cfg), false)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  update pp_settings set value = prev, updated_at = now() where key = 'tip_config';
  return admin_tips(30);
end $$;

-- ---------- who may call what ----------
do $$ declare f text; begin
  foreach f in array array['pp__tip_day(date)','pp__tip_state(uuid)','pp__tip_clean(jsonb, int)','pp__tip_merge(jsonb, jsonb)','pp__tip_used(uuid)','pp__tip_refresh(uuid)','pp__tip_facts(uuid)','pp__tip_nightly()',
                           'pp__tour_row(uuid)','pp__tour_quests(uuid)','pp__tip_text_ok(text, int)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f); end loop;
  foreach f in array array['app_tips(int)','app_tip_sync(jsonb)','app_tips_unhide()','app_tour()','app_tour_quiz(text[])','app_tour_round()','app_tour_round_done(text[])','app_tour_chest()','admin_tips(int)','admin_save_tips(jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
end $$;

-- Nightly at 02:30 PKT, after the engine's own job.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-tip-nightly', '30 21 * * *', 'select public.pp__tip_nightly()');
  end if;
end $$;
