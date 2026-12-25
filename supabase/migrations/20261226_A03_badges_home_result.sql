-- Engine part 3: badges in place of XP (C1), the Home payload with one ring of today's minutes (A5, C7, C8,
-- C13), fixed nudges (C11), and the result-screen lines (C1, C5, C9, C10) returned by pp_complete_session.
-- XP columns stay in the database; nothing here shows XP to students.

-- ---------- badges (C1) ----------
-- Criteria are {"metric": <one of the list below>, "gte": <whole number>}. Admin can edit them.
create or replace function public.pp__badge_metric_ok(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p) = 'object'
     and (p->>'metric') in ('sessions','streak_best','parts','checked','correct_checked','ai_checks','papers','perfect',
                            'subjects','topics_green','topics_mastered','minutes_total','goal_days','drills')
     and jsonb_typeof(p->'gte') = 'number' and (p->>'gte')::numeric between 1 and 100000
     and (p->>'gte')::numeric = floor((p->>'gte')::numeric)
$$;
do $$ begin
  alter table public.pp_badges add constraint pp_badges_criteria_chk check (public.pp__badge_metric_ok(criteria));
exception when duplicate_object then null; end $$;

create or replace function public.pp__badge_unit(p_metric text, p_n numeric) returns text
language sql immutable set search_path = public as $$
  select case p_metric
    when 'sessions' then 'quizzes' when 'streak_best' then 'days' when 'goal_days' then 'days'
    when 'parts' then 'parts' when 'checked' then 'checked parts' when 'correct_checked' then 'right answers'
    when 'ai_checks' then 'AI checks' when 'papers' then 'timed papers' when 'perfect' then 'perfect quizzes'
    when 'subjects' then 'subjects' when 'topics_green' then 'green topics' when 'topics_mastered' then 'mastered topics'
    when 'minutes_total' then 'minutes' when 'drills' then 'warm-ups' else '' end
$$;

insert into public.pp_badges(id, name, description, icon, category, criteria, sort) values
  ('first_steps',    'First steps',     'Finish your first quiz.',                                  '👣', 'start',    '{"metric":"sessions","gte":1}', 10),
  ('streak_3',       'Three in a row',  'Practise three days in a row.',                            '🔥', 'streak',   '{"metric":"streak_best","gte":3}', 20),
  ('week_warrior',   'Week warrior',    'Practise seven days in a row.',                            '🗓️', 'streak',   '{"metric":"streak_best","gte":7}', 21),
  ('streak_14',      'Fortnight focus', 'Practise fourteen days in a row.',                         '⚡', 'streak',   '{"metric":"streak_best","gte":14}', 22),
  ('streak_30',      'Month of grit',   'Practise thirty days in a row.',                           '🏔️', 'streak',   '{"metric":"streak_best","gte":30}', 23),
  ('goal_7',         'Goal getter',     'Reach your daily minutes goal on seven days.',             '🎯', 'time',     '{"metric":"goal_days","gte":7}', 30),
  ('hours_10',       'Ten hours in',    'Spend ten hours answering questions.',                     '⏱️', 'time',     '{"metric":"minutes_total","gte":600}', 31),
  ('parts_50',       'Fifty parts',     'Answer fifty question parts.',                             '✏️', 'practice', '{"metric":"parts","gte":50}', 40),
  ('parts_250',      'Steady hand',     'Answer 250 question parts.',                               '📝', 'practice', '{"metric":"parts","gte":250}', 41),
  ('parts_1000',     'Thousand club',   'Answer 1,000 question parts.',                             '🏛️', 'practice', '{"metric":"parts","gte":1000}', 42),
  ('correct_100',    'Century',         'Get 100 checked answers fully right.',                     '💯', 'practice', '{"metric":"correct_checked","gte":100}', 43),
  ('perfect_1',      'Clean sheet',     'Get every mark in a quiz of five or more parts.',          '✨', 'practice', '{"metric":"perfect","gte":1}', 44),
  ('two_subjects',   'All rounder',     'Practise two or more subjects.',                           '🧭', 'practice', '{"metric":"subjects","gte":2}', 45),
  ('first_paper',    'Full paper',      'Finish your first timed paper.',                           '📄', 'papers',   '{"metric":"papers","gte":1}', 50),
  ('papers_5',       'Paper trail',     'Finish five timed papers.',                                '🗂️', 'papers',   '{"metric":"papers","gte":5}', 51),
  ('papers_20',      'Exam ready',      'Finish twenty timed papers.',                              '🎓', 'papers',   '{"metric":"papers","gte":20}', 52),
  ('first_green',    'Into the green',  'Turn your first topic green.',                             '🟢', 'mastery',  '{"metric":"topics_green","gte":1}', 60),
  ('green_10',       'Green fingers',   'Turn ten topics green.',                                   '🌿', 'mastery',  '{"metric":"topics_green","gte":10}', 61),
  ('mastered_5',     'Topic master',    'Master five topics (85% or more over ten checked parts).', '🏆', 'mastery',  '{"metric":"topics_mastered","gte":5}', 62),
  ('ai_first',       'Second opinion',  'Get your first written answer checked by AI.',             '🤖', 'checked',  '{"metric":"ai_checks","gte":1}', 70),
  ('ai_25',          'Examiner''s eye', 'Get 25 written answers checked by AI.',                    '🔍', 'checked',  '{"metric":"ai_checks","gte":25}', 71),
  ('drill_first',    'Warmed up',       'Finish your first 60-second warm-up.',                     '🌅', 'drills',   '{"metric":"drills","gte":1}', 80),
  ('drills_20',      'Quick draw',      'Finish twenty warm-ups.',                                  '⚡', 'drills',   '{"metric":"drills","gte":20}', 81)
on conflict (id) do nothing;

-- Every badge metric for one student, in one pass.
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
    'minutes_total', v_min, 'goal_days', v_goal_days, 'drills', v_drills);
end $$;

-- Gives every badge the student now meets. Returns the ones newly earned. Bots never earn badges.
create or replace function public.pp__eval_badges(p_uid uuid, p_metrics jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m jsonb; out jsonb;
begin
  if coalesce((select is_bot from pp_profiles where user_id = p_uid), true) then return '[]'::jsonb; end if;
  m := coalesce(p_metrics, pp__badge_metrics(p_uid));
  with ins as (
    insert into pp_user_badges(user_id, badge_id)
    select p_uid, b.id from pp_badges b
    where b.active and coalesce((m->>(b.criteria->>'metric'))::numeric, 0) >= (b.criteria->>'gte')::numeric
    on conflict do nothing returning badge_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'icon', b.icon, 'description', b.description,
                                               'category', b.category) order by b.sort), '[]'::jsonb)
    into out from ins join pp_badges b on b.id = ins.badge_id;
  return out;
end $$;

create or replace function public.pp__badge_json(b pp_badges, m jsonb, p_earned_at timestamptz) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', b.id, 'name', b.name, 'description', b.description, 'icon', b.icon, 'category', b.category,
    'state', case when p_earned_at is not null then 'earned'
                  when coalesce((m->>(b.criteria->>'metric'))::numeric, 0) > 0 then 'progress' else 'locked' end,
    'value', least(coalesce((m->>(b.criteria->>'metric'))::numeric, 0), (b.criteria->>'gte')::numeric),
    'target', (b.criteria->>'gte')::numeric, 'unit', pp__badge_unit(b.criteria->>'metric', (b.criteria->>'gte')::numeric),
    'progress', case when p_earned_at is not null then 1
                     else round(least(1, coalesce((m->>(b.criteria->>'metric'))::numeric, 0) / (b.criteria->>'gte')::numeric), 3) end,
    'earned_at', p_earned_at)
$$;

-- All badges: earned, in progress (nearest first) and locked.
create or replace function public.pp__badges(p_uid uuid, p_metrics jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(j order by case j->>'state' when 'progress' then 0 when 'earned' then 1 else 2 end,
                            case when j->>'state' = 'progress' then -(j->>'progress')::numeric else 0 end, srt), '[]'::jsonb)
  from (select pp__badge_json(b, p_metrics, ub.earned_at) j, b.sort srt
        from pp_badges b left join pp_user_badges ub on ub.badge_id = b.id and ub.user_id = p_uid
        where b.active or ub.user_id is not null) x
$$;

-- The next badge: the unearned one nearest to done (ties: the earlier one in the list).
create or replace function public.pp__next_badge(p_uid uuid, p_metrics jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select j from (
    select pp__badge_json(b, p_metrics, null) j, b.sort from pp_badges b
    where b.active and not exists (select 1 from pp_user_badges ub where ub.user_id = p_uid and ub.badge_id = b.id)) x
  order by (j->>'progress')::numeric desc, sort limit 1
$$;

create or replace function public.app_badges()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); m jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  m := pp__badge_metrics(uid);
  perform pp__eval_badges(uid, m);
  return jsonb_build_object('badges', pp__badges(uid, m), 'next', pp__next_badge(uid, m),
                            'earned', (select count(*) from pp_user_badges where user_id = uid));
end $$;

-- Admin: badge list and editor. Criteria use the fixed metric list; removing a badge keeps nothing earned.
create or replace function public.admin_badges()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'metrics', jsonb_build_array('sessions','streak_best','parts','checked','correct_checked','ai_checks','papers','perfect',
                                 'subjects','topics_green','topics_mastered','minutes_total','goal_days','drills'),
    'badges', coalesce((select jsonb_agg(to_jsonb(b) || jsonb_build_object(
        'earned_by', (select count(*) from pp_user_badges ub where ub.badge_id = b.id)) order by b.sort, b.id) from pp_badges b), '[]'::jsonb));
end $$;

create or replace function public.admin_save_badge(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if not pp__badge_metric_ok(p->'criteria') then raise exception 'Criteria must be a metric from the list and a whole number target'; end if;
  insert into pp_badges(id, name, description, icon, category, criteria, sort, active, updated_at)
  values (lower(btrim(p->>'id')), btrim(p->>'name'), btrim(p->>'description'), coalesce(nullif(btrim(p->>'icon'), ''), '🏅'),
          coalesce(nullif(p->>'category', ''), 'practice'), p->'criteria', coalesce((p->>'sort')::int, 100),
          coalesce((p->>'active')::boolean, true), now())
  on conflict (id) do update set name = excluded.name, description = excluded.description, icon = excluded.icon,
    category = excluded.category, criteria = excluded.criteria, sort = excluded.sort, active = excluded.active, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Nib's moods (C13) ----------
-- Home: celebrate when today's goal is met, sleepy after 3+ days away, happy in the first 3 days, else none.
-- Result: celebrate at 70%+, happy at 40%+, keepgoing below.
create or replace function public.pp__nib(p_where text, p jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case
    when p_where = 'result' then
      case when coalesce((p->>'pct')::numeric, 0) >= 70 then jsonb_build_object('mood', 'celebrate', 'line', 'That was strong. Keep it rolling.')
           when coalesce((p->>'pct')::numeric, 0) >= 40 then jsonb_build_object('mood', 'happy', 'line', 'Good work. A few more and it clicks.')
           else jsonb_build_object('mood', 'keepgoing', 'line', 'Every mistake you fix is a mark later.') end
    when coalesce((p->>'goal_done')::boolean, false) then jsonb_build_object('mood', 'celebrate', 'line', 'Today''s goal is done. Nice one.')
    when coalesce((p->>'away_days')::int, 0) >= 3 then jsonb_build_object('mood', 'sleepy', 'line', 'Welcome back. Let''s warm up with five minutes.')
    when coalesce((p->>'account_days')::int, 99) < 3 then jsonb_build_object('mood', 'happy', 'line', 'Hi, I''m Nib. Let''s do today''s practice.')
    else null end
$$;

-- ---------- nudges (C11): fixed rules, one a day, never in a quiz, dismissed kinds rest 7 days ----------
insert into public.pp_nudge_rules(id, kind, message, action, action_label, cond, priority) values
  ('streak_risk', 'streak', 'Your {streak} day streak ends at midnight. 5 minutes keeps it.', 'today', 'Start 5 min',
     '{"type":"streak_risk","after_hour":20}', 10),
  ('exam_30', 'exam', '{days} days to your exams. Your study plan is ready.', 'plan', 'See plan',
     '{"type":"exam_soon","min_days":15,"max_days":30,"every_days":7}', 20),
  ('idle_red', 'topic', 'You haven''t touched {topic} in {idle} days.', 'focus', 'Practise',
     '{"type":"idle_red_topic","days":14,"every_days":3}', 30),
  ('friend_passed', 'friend', '{name} passed you in study time this week.', 'friends', 'See Friends',
     '{"type":"friend_passed","every_days":7}', 40),
  ('badge_close', 'badge', 'You''re close to {badge}: {value} of {target} {unit}.', 'badges', 'See badges',
     '{"type":"badge_close","min_progress":0.8,"every_days":3}', 50)
on conflict (id) do nothing;

create or replace function public.pp__nudge_cond_ok(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p) = 'object' and (p->>'type') in ('streak_risk','exam_soon','idle_red_topic','friend_passed','badge_close')
     and coalesce((p->>'every_days')::numeric, 1) between 1 and 60
     and coalesce((p->>'after_hour')::numeric, 20) between 0 and 23
     and coalesce((p->>'days')::numeric, 14) between 1 and 120
     and coalesce((p->>'min_days')::numeric, 0) between 0 and 365 and coalesce((p->>'max_days')::numeric, 30) between 0 and 365
     and coalesce((p->>'min_progress')::numeric, 0.8) between 0 and 1
$$;
do $$ begin
  alter table public.pp_nudge_rules add constraint pp_nudge_rules_cond_chk check (public.pp__nudge_cond_ok(cond));
exception when duplicate_object then null; end $$;

create or replace function public.pp__fill(p_text text, p jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare k text; v text; out text := p_text;
begin
  for k, v in select key, value #>> '{}' from jsonb_each(p) loop
    out := replace(out, '{' || k || '}', coalesce(v, ''));
  end loop;
  return left(out, 160);
end $$;

-- A friend (16+ only, friends who share study time) who studied more than the student this week after being behind
-- last week. Needs the social helper's tables; returns null without them.
create or replace function public.pp__friend_passed(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := pp__today(p_uid); wk date; r record; mine int; mine_prev int; res jsonb;
begin
  if to_regclass('public.pp_friend_links') is null then return null; end if;
  if coalesce((select under16 from pp_profiles where user_id = p_uid), true) then return null; end if;
  wk := date_trunc('week', today)::date;
  mine := pp__study_minutes(p_uid, wk, today);
  mine_prev := pp__study_minutes(p_uid, wk - 7, wk - 1);
  for r in execute
    'select p.user_id, p.display_name from pp_friend_links f
       join pp_profiles p on p.user_id = case when f.a = $1 then f.b else f.a end
      where (f.a = $1 or f.b = $1) and f.status = ''accepted'' and not coalesce(p.is_bot, false)
        and coalesce((to_jsonb(p)->>''show_study_time'')::boolean, true)
      limit 50' using p_uid
  loop
    if pp__study_minutes(r.user_id, wk, today) > mine and pp__study_minutes(r.user_id, wk - 7, wk - 1) <= mine_prev then
      res := jsonb_build_object('name', split_part(coalesce(nullif(btrim(r.display_name), ''), 'A friend'), ' ', 1));
      exit;
    end if;
  end loop;
  return res;
end $$;

-- Picks today's nudge (or returns the one already picked). Nothing on the first day, nothing when switched off.
create or replace function public.pp__nudge(p_uid uuid, p_ctx jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pr pp_profiles; today date := pp__today(p_uid); lg pp_nudge_log; r pp_nudge_rules; v jsonb; hr int; x record; tz text;
begin
  select * into pr from pp_profiles where user_id = p_uid;
  if pr.user_id is null or coalesce(pr.nudges_off, false) or coalesce(pr.is_bot, false) then return null; end if;
  tz := coalesce(pr.timezone, 'Asia/Karachi');
  begin hr := extract(hour from now() at time zone tz)::int; exception when others then hr := extract(hour from now() at time zone 'Asia/Karachi')::int; end;
  begin
    if (pr.created_at at time zone tz)::date >= today then return null; end if;
  exception when others then null; end;
  select * into lg from pp_nudge_log where user_id = p_uid and day = today;
  if lg.user_id is not null then
    if lg.dismissed_at is not null or lg.tapped_at is not null then return null; end if;
    return jsonb_build_object('id', lg.rule_id, 'kind', lg.kind, 'text', lg.text, 'action', lg.action, 'action_label', lg.action_label, 'props', lg.props);
  end if;
  for r in select * from pp_nudge_rules n where n.active
             and not exists (select 1 from pp_nudge_log l where l.user_id = p_uid and l.kind = n.kind and l.dismissed_at > now() - interval '7 days')
             and not exists (select 1 from pp_nudge_log l where l.user_id = p_uid and l.rule_id = n.id
                             and l.day > today - coalesce((n.cond->>'every_days')::int, 1))
           order by n.priority, n.id loop
    v := null;
    case r.cond->>'type'
      when 'streak_risk' then
        if coalesce((p_ctx->>'streak')::int, 0) >= 1 and pr.last_active = today - 1 and hr >= coalesce((r.cond->>'after_hour')::int, 20) then
          v := jsonb_build_object('streak', p_ctx->>'streak');
        end if;
      when 'exam_soon' then
        if p_ctx #>> '{countdown,status}' = 'ok' and (p_ctx #>> '{countdown,days}')::int
             between coalesce((r.cond->>'min_days')::int, 15) and coalesce((r.cond->>'max_days')::int, 30) then
          v := jsonb_build_object('days', p_ctx #>> '{countdown,days}', 'subject', p_ctx #>> '{countdown,subject}');
        end if;
      when 'idle_red_topic' then
        select t.topic_id, q.title, q.parent_id, t.subject_code, (today - (t.last_at at time zone tz)::date) idle into x
        from pp__topic_status(p_uid, null) t join qb_topics q on q.id = t.topic_id
        left join pp_seg_freq f on f.seg = 't:' || t.topic_id
        where t.status = 'red' and t.subject_code = any(pp__my_subjects(p_uid))
          and t.last_at < now() - make_interval(days => coalesce((r.cond->>'days')::int, 14))
        order by coalesce(f.avg_marks, 0) desc, t.last_at limit 1;
        if x.topic_id is not null then
          v := jsonb_build_object('topic', x.title, 'idle', x.idle, 'topic_id', x.topic_id, 'unit_id', x.parent_id, 'subject_code', x.subject_code);
        end if;
      when 'friend_passed' then
        v := pp__friend_passed(p_uid);
      when 'badge_close' then
        if (p_ctx #>> '{next_badge,progress}')::numeric >= coalesce((r.cond->>'min_progress')::numeric, 0.8) then
          v := jsonb_build_object('badge', p_ctx #>> '{next_badge,name}', 'badge_id', p_ctx #>> '{next_badge,id}',
                                  'value', p_ctx #>> '{next_badge,value}', 'target', p_ctx #>> '{next_badge,target}', 'unit', p_ctx #>> '{next_badge,unit}');
        end if;
      else null;
    end case;
    if v is not null then
      insert into pp_nudge_log(user_id, day, rule_id, kind, text, action, action_label, props)
      values (p_uid, today, r.id, r.kind, pp__fill(r.message, v), r.action, r.action_label, v)
      on conflict (user_id, day) do nothing;
      return jsonb_build_object('id', r.id, 'kind', r.kind, 'text', pp__fill(r.message, v), 'action', r.action,
                                'action_label', r.action_label, 'props', v);
    end if;
  end loop;
  return null;
end $$;

-- Dismiss or tap today's nudge. A dismissed kind stays quiet for 7 days.
create or replace function public.app_nudge_action(p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_action not in ('dismiss', 'tap') then raise exception 'Unknown action'; end if;
  update pp_nudge_log set dismissed_at = case when p_action = 'dismiss' then coalesce(dismissed_at, now()) else dismissed_at end,
                          tapped_at = case when p_action = 'tap' then coalesce(tapped_at, now()) else tapped_at end
  where user_id = uid and day = pp__today(uid);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_nudge_rules()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(to_jsonb(n) || jsonb_build_object(
      'shown_30d', (select count(*) from pp_nudge_log l where l.rule_id = n.id and l.day > current_date - 30),
      'tapped_30d', (select count(*) from pp_nudge_log l where l.rule_id = n.id and l.day > current_date - 30 and l.tapped_at is not null),
      'dismissed_30d', (select count(*) from pp_nudge_log l where l.rule_id = n.id and l.day > current_date - 30 and l.dismissed_at is not null))
    order by n.priority, n.id) from pp_nudge_rules n), '[]'::jsonb);
end $$;

-- Admin edits the wording, button, order, settings and on/off of the fixed rules (no new rule types).
create or replace function public.admin_save_nudge_rule(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cur pp_nudge_rules;
begin
  perform pp__require_admin();
  select * into cur from pp_nudge_rules where id = p->>'id';
  if cur.id is null then raise exception 'Unknown rule'; end if;
  if p ? 'cond' and (p->'cond'->>'type') is distinct from (cur.cond->>'type') then raise exception 'The rule type cannot change'; end if;
  update pp_nudge_rules set
    message = coalesce(nullif(btrim(p->>'message'), ''), message),
    action_label = coalesce(nullif(btrim(p->>'action_label'), ''), action_label),
    priority = coalesce((p->>'priority')::int, priority),
    active = coalesce((p->>'active')::boolean, active),
    cond = coalesce(p->'cond', cond), updated_at = now()
  where id = cur.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- today's minutes and the Home payload (home_v1) ----------
create or replace function public.pp__today_minutes(p_uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (ms / 60000)::int from pp__study_days(p_uid, pp__today(p_uid), pp__today(p_uid))), 0)
$$;

create or replace function public.app_home()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); pr pp_profiles; today date; mins int; goal int; m jsonb; nb jsonb; cd jsonb; crash boolean;
  answers int; short_sessions int; papers int; streak int; away int; acct int; state text; nudge jsonb; subs text[]; tz text;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__setup_user(uid, null);
  select * into pr from pp_profiles where user_id = uid;
  today := pp__today(uid);
  tz := coalesce(pr.timezone, 'Asia/Karachi');
  goal := coalesce(pr.daily_goal_min, 15);
  mins := pp__today_minutes(uid);
  m := pp__badge_metrics(uid);
  perform pp__eval_badges(uid, m);
  nb := pp__next_badge(uid, m);
  cd := pp__countdown(uid);
  crash := cd->>'status' = 'ok' and (cd->>'days')::int between 0 and 14;
  answers := (m->>'parts')::int;
  select count(*) filter (where mode <> 'paper')::int, count(*) filter (where mode = 'paper')::int into short_sessions, papers
    from pp_sessions where user_id = uid and finished_at is not null;
  streak := case when pr.last_active >= today - 1 then coalesce(pr.streak, 0) else 0 end;
  away := case when pr.last_active is null then 0 else today - pr.last_active end;
  begin acct := today - (pr.created_at at time zone tz)::date; exception when others then acct := 99; end;
  subs := pp__my_subjects(uid);
  state := case when pr.onboarded_at is null then 'setup'
                when mins >= goal then 'done'
                when away >= 3 then 'comeback'
                else 'today' end;
  nudge := case when pr.onboarded_at is null then null
                else pp__nudge(uid, jsonb_build_object('streak', streak, 'countdown', cd, 'next_badge', nb)) end;
  return jsonb_build_object(
    'v', 1, 'state', state, 'today_minutes', mins, 'goal_minutes', goal, 'streak', streak,
    'nib', pp__nib('home', jsonb_build_object('goal_done', mins >= goal, 'away_days', away, 'account_days', acct)),
    'set_preview', jsonb_build_object('minutes', case when state = 'comeback' then 5 else greatest(goal - mins, 5) end,
                                      'subjects', to_jsonb(subs[1:3]), 'crash', crash,
                                      'crash_subject', case when crash then cd->>'subject' end,
                                      'crash_component', case when crash then cd->'component' end),
    'nudge', nudge,
    'focus_next', case when answers >= 20 then pp__focus(uid, 3, null) else '[]'::jsonb end,
    'countdown', cd, 'crash', crash,
    'next_badge', nb, 'badges_earned', (select count(*) from pp_user_badges where user_id = uid),
    'answers', answers, 'sessions', short_sessions + papers,
    'first_paper_offer', short_sessions >= 3 and papers = 0,
    'updated_at', now());
end $$;

-- ---------- result-screen engine lines (one response, no extra calls) ----------
-- Picks the peer line (C10) from the segments this session touched: real students only, verified marks only,
-- at least 20 of them; otherwise the student's own past.
create or replace function public.pp__peer_line(p_uid uuid, p_segs jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s jsonb; lbl text; pc int; seg text; topic int; comp int; subj text;
begin
  -- topics first, then papers (components), then the exact paper; within a kind the one with the most marks
  select x into s from jsonb_array_elements(coalesce(p_segs, '[]'::jsonb)) x
  order by case split_part(x->>'seg', ':', 1) when 't' then 0 when 'c' then 1 else 2 end, (x->>'max')::numeric desc limit 1;
  if s is null then return null; end if;
  seg := s->>'seg';
  lbl := pp__seg_label(seg);
  if lbl is null then return null; end if;
  if split_part(seg, ':', 1) = 't' then
    topic := split_part(seg, ':', 2)::int;
    select subject_code into subj from qb_topics where id = topic;
  elsif split_part(seg, ':', 1) = 'c' then
    subj := split_part(seg, ':', 2); comp := split_part(seg, ':', 3)::int;
  end if;
  pc := pp__peer_percentile(p_uid, seg, (s->>'pct')::numeric, (s->>'prev_best_pct')::numeric, (s->>'prev_best_at')::timestamptz);
  pc := least(pc, 99);  -- never "better than 100%"
  if pc is not null and pc >= 50 then
    return jsonb_build_object('kind', 'peer', 'seg', seg, 'label', lbl, 'percentile', pc,
      'text', 'Better than ' || pc || '% of students on ' || lbl);
  elsif pc is not null then
    return jsonb_build_object('kind', 'behind', 'seg', seg, 'label', lbl,
      'text', 'Students who reach an A here usually redo the ' || lbl || ' questions',
      'action', jsonb_build_object('label', 'Practise ' || lbl, 'subject_code', subj, 'topic_id', topic, 'component', comp));
  elsif coalesce((s->>'pb')::boolean, false) then
    return jsonb_build_object('kind', 'pb', 'seg', seg, 'label', lbl,
      'text', 'New best on ' || lbl || ': ' || (s->>'marks')::numeric::float8 || '/' || (s->>'max')::numeric::float8 ||
              ', up from ' || (s->>'prev_best_marks')::numeric::float8 || '/' || (s->>'prev_best_max')::numeric::float8);
  elsif coalesce((s->>'first')::boolean, false) then
    return jsonb_build_object('kind', 'own', 'seg', seg, 'label', lbl,
      'text', 'First score on ' || lbl || ': ' || (s->>'marks')::numeric::float8 || '/' || (s->>'max')::numeric::float8 || '. Beat it next time.');
  elsif (s->>'pct')::numeric > (s->>'prev_last_pct')::numeric then
    return jsonb_build_object('kind', 'own', 'seg', seg, 'label', lbl,
      'text', 'Up from ' || (s->>'prev_last_marks')::numeric::float8 || '/' || (s->>'prev_last_max')::numeric::float8 || ' last time on ' || lbl);
  else
    return jsonb_build_object('kind', 'own', 'seg', seg, 'label', lbl,
      'text', 'Your best on ' || lbl || ' is ' || (s->>'prev_best_marks')::numeric::float8 || '/' || (s->>'prev_best_max')::numeric::float8 || '. You can get back there.',
      'action', jsonb_build_object('label', 'Practise ' || lbl, 'subject_code', subj, 'topic_id', topic, 'component', comp));
  end if;
end $$;

create or replace function public.pp__session_result(p_uid uuid, p_sid uuid, p_segs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s pp_sessions; m jsonb; earned jsonb; nb jsonb; peer jsonb; cd jsonb; grade jsonb; subj jsonb; pct numeric; n_sessions int;
  focus jsonb; lines jsonb := '[]'::jsonb; payload jsonb; mins int; goal int;
begin
  select * into s from pp_sessions where id = p_sid and user_id = p_uid;
  if s.id is null then return null; end if;
  m := pp__badge_metrics(p_uid);
  earned := pp__eval_badges(p_uid, m);
  nb := pp__next_badge(p_uid, m);
  n_sessions := (m->>'sessions')::int;
  pct := case when s.marks_max > 0 then 100 * s.marks_awarded / s.marks_max else 0 end;
  peer := case when n_sessions > 1 then pp__peer_line(p_uid, p_segs) end;
  cd := pp__countdown(p_uid);
  if s.mode = 'paper' then
    grade := pp__session_grade(p_sid);
    subj := jsonb_build_object('current', pp__subject_grade(p_uid, s.subject_code, 0), 'previous', pp__subject_grade(p_uid, s.subject_code, 1));
  end if;
  focus := pp__focus(p_uid, 1, null) -> 0;
  mins := pp__today_minutes(p_uid);
  goal := coalesce((select daily_goal_min from pp_profiles where user_id = p_uid), 15);
  -- line cards in priority order; the screen shows at most three (with its own pacing line)
  if jsonb_array_length(earned) > 0 then
    lines := lines || jsonb_build_object('kind', 'badge', 'badge', earned -> 0, 'text', (earned -> 0 ->> 'name') || ' earned');
  end if;
  if peer is not null then lines := lines || (peer || jsonb_build_object('kind_detail', peer->>'kind', 'kind', 'peer')); end if;
  if cd->>'status' = 'ok' then lines := lines || jsonb_build_object('kind', 'countdown', 'countdown', cd); end if;
  if nb is not null then
    lines := lines || jsonb_build_object('kind', 'next_badge', 'badge', nb,
      'text', (nb->>'name') || ' · ' || (nb->>'value')::numeric::float8 || ' of ' || (nb->>'target')::numeric::float8 || ' ' || (nb->>'unit'));
  end if;
  payload := jsonb_build_object(
    'first_quiz', n_sessions = 1,
    'nib', pp__nib('result', jsonb_build_object('pct', pct)),
    'badges_earned', earned, 'next_badge', nb, 'peer', peer, 'countdown', cd,
    'predicted', grade, 'subject_grade', subj,
    'today_minutes', mins, 'goal_minutes', goal,
    'next_action', case when focus is not null and (m->>'parts')::int >= 20 then
        jsonb_build_object('kind', 'focus', 'title', focus->>'title', 'subject_code', focus->>'subject_code',
                           'topic_id', focus->'topic_id', 'unit_id', focus->'unit_id', 'component', focus->'component', 'limit', 5)
        else jsonb_build_object('kind', 'more', 'subject_code', s.subject_code, 'limit', 5) end,
    'share_peak', jsonb_array_length(earned) > 0 or coalesce(peer->>'kind', '') = 'pb' or s.mode = 'paper',
    'lines', lines);
  insert into pp_session_engine(session_id, user_id, payload) values (p_sid, p_uid, payload)
  on conflict (session_id) do update set payload = excluded.payload;
  return payload;
end $$;

-- The result payload again (after a reload), for the student's own session only.
create or replace function public.app_session_result(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return (select payload from pp_session_engine where session_id = p_session and user_id = uid);
end $$;

-- pp_complete_session keeps its body (renamed pp__complete_session_core) and gains the engine lines:
-- segments and personal bests updated, badges checked, and one 'engine' object added to its response.
do $$ begin
  if to_regprocedure('public.pp__complete_session_core(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date)') is null then
    alter function public.pp_complete_session(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date)
      rename to pp__complete_session_core;
  end if;
end $$;
revoke execute on function public.pp__complete_session_core(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date)
  from public, anon, authenticated;

create or replace function public.pp_complete_session(p_mode text, p_subject text, p_attempts jsonb, p_unit_id integer default null,
  p_topic_id integer default null, p_dmin integer default null, p_dmax integer default null, p_paper_code text default null,
  p_started_at timestamptz default null, p_local_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); res jsonb; sid uuid; segs jsonb; eng jsonb;
begin
  res := pp__complete_session_core(p_mode, p_subject, p_attempts, p_unit_id, p_topic_id, p_dmin, p_dmax, p_paper_code, p_started_at, p_local_date);
  sid := (res->>'session_id')::uuid;
  begin
    segs := pp__update_segments(uid, sid);
    eng := pp__session_result(uid, sid, segs);
  exception when others then
    -- the engine never blocks saving a session
    raise warning 'engine result failed: %', sqlerrm;
    eng := null;
  end;
  return res || jsonb_build_object('engine', eng);
end $$;

-- ---------- grants ----------
do $$ declare f text; begin
  foreach f in array array['pp__badge_metric_ok(jsonb)','pp__badge_unit(text, numeric)','pp__badge_metrics(uuid)','pp__eval_badges(uuid, jsonb)',
      'pp__badge_json(pp_badges, jsonb, timestamp with time zone)','pp__badges(uuid, jsonb)','pp__next_badge(uuid, jsonb)','pp__nib(text, jsonb)',
      'pp__nudge_cond_ok(jsonb)','pp__fill(text, jsonb)','pp__friend_passed(uuid)','pp__nudge(uuid, jsonb)','pp__today_minutes(uuid)',
      'pp__peer_line(uuid, jsonb)','pp__session_result(uuid, uuid, jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_badges()','admin_badges()','admin_save_badge(jsonb)','app_nudge_action(text)','admin_nudge_rules()',
      'admin_save_nudge_rule(jsonb)','app_home()','app_session_result(uuid)',
      'pp_complete_session(text, text, jsonb, integer, integer, integer, integer, text, timestamp with time zone, date)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
