-- Engine part 4: the Me payload (C1, C2, C3+C4, C5, C12), the batched event log (C11), the nightly job with
-- pg_cron (C11, C9, C10, C1), the parent report link (C15) and Admin stats (C16).

-- ---------- Me (me_v1): week stats, predicted grades, 5-week grid, subject grids, badges ----------
create or replace function public.app_me_engine()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); pr pp_profiles; today date; wk date; m jsonb; grids jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__setup_user(uid, null);
  select * into pr from pp_profiles where user_id = uid;
  today := pp__today(uid);
  wk := date_trunc('week', today)::date;
  m := pp__badge_metrics(uid);
  perform pp__eval_badges(uid, m);
  -- one compact row per subject: every syllabus point's colour in order, and how many are green
  select coalesce(jsonb_agg(jsonb_build_object('subject', c, 'cells', cells, 'green', green, 'total', total) order by ord), '[]'::jsonb) into grids
  from (
    select c, ord, coalesce(jsonb_agg(coalesce(st.status, 'untouched') order by u.sort, u.id, t.sort, t.id) filter (where t.id is not null), '[]'::jsonb) cells,
           count(*) filter (where st.status in ('green', 'mastered'))::int green, count(t.id)::int total
    from unnest(pp__my_subjects(uid)) with ordinality s(c, ord)
    left join qb_topics u on u.subject_code = s.c and u.parent_id is null
    left join qb_topics t on t.parent_id = u.id
    left join pp__topic_status(uid, null) st on st.topic_id = t.id
    group by c, ord) g;
  return jsonb_build_object('v', 1,
    'week', jsonb_build_object(
      'minutes', pp__study_minutes(uid, wk, today),
      'streak', case when pr.last_active >= today - 1 then coalesce(pr.streak, 0) else 0 end,
      'best_streak', coalesce(pr.best_streak, 0),
      'marks', coalesce((select sum(a.marks_awarded) from pp_sessions s join pp_attempts a on a.session_id = s.id
                         where s.user_id = uid and s.local_date between wk and today and not a.skipped), 0)),
    'predicted', app_predicted_grades(),
    'grid', app_progress_grid(35),
    'subject_grids', grids,
    'badges', pp__badges(uid, m), 'next_badge', pp__next_badge(uid, m),
    'badges_earned', (select count(*) from pp_user_badges where user_id = uid),
    'settings', jsonb_build_object('daily_goal_min', pr.daily_goal_min, 'exam_series', pr.exam_series, 'exam_year', pr.exam_year,
                                   'school_year', pr.school_year, 'target_grades', pr.target_grades, 'nudges_off', pr.nudges_off,
                                   'under16', pr.under16),
    'parent_links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'created_at', l.created_at, 'expires_at', l.expires_at,
                                       'views', l.views, 'last_viewed_at', l.last_viewed_at) order by l.created_at desc), '[]'::jsonb)
                     from pp_parent_links l where l.user_id = uid and l.revoked_at is null and l.expires_at > now()),
    'updated_at', now());
end $$;

-- ---------- event log (C11): one call every 30 s or on leaving, at most 50 events a call ----------
create or replace function public.app_log_events(p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); today date; n int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if jsonb_typeof(p_events) <> 'array' then raise exception 'events must be a list'; end if;
  if jsonb_array_length(p_events) > 50 then raise exception 'At most 50 events a call'; end if;
  -- at most 1,500 a day per student; extra events are dropped quietly
  if (select count(*) from pp_events where user_id = uid and at > now() - interval '1 day') >= 1500 then
    return jsonb_build_object('saved', 0);
  end if;
  today := pp__today(uid);
  insert into pp_events(user_id, at, day, kind, screen, props)
  select uid,
         least(now(), greatest(now() - interval '1 hour', coalesce(case when (e->>'at') ~ '^\d{4}-\d\d-\d\dT' then (e->>'at')::timestamptz end, now()))),
         today, e->>'kind', nullif(left(e->>'screen', 30), ''),
         case when jsonb_typeof(e->'props') = 'object' and length((e->'props')::text) <= 600 then e->'props' else '{}'::jsonb end
  from jsonb_array_elements(p_events) e
  where jsonb_typeof(e) = 'object' and (e->>'kind') ~ '^[a-z][a-z0-9_]{1,39}$';
  get diagnostics n = row_count;
  return jsonb_build_object('saved', n);
end $$;

-- Rolls the last few days of raw events into daily totals (safe to run again) and keeps raw rows 30 days.
create or replace function public.pp__rollup_events() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_d int;
begin
  delete from pp_event_daily where day >= current_date - 3;
  insert into pp_event_daily(day, kind, screen, n, users)
  select day, kind, coalesce(screen, ''), count(*)::int, count(distinct user_id)::int
  from pp_events where day >= current_date - 3 and day < current_date group by 1, 2, 3;
  get diagnostics v_n = row_count;
  delete from pp_events where at < now() - interval '30 days';
  get diagnostics v_d = row_count;
  return jsonb_build_object('rolled', v_n, 'deleted', v_d);
end $$;

-- ---------- nightly job ----------
create or replace function public.pp__engine_nightly() returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb := '{}'::jsonb; r record; n int := 0;
begin
  out := out || jsonb_build_object('events', pp__rollup_events());
  out := out || jsonb_build_object('seg_freq', pp__refresh_seg_freq());
  -- the narrow parts index from A05 (skipped if that migration is not in yet)
  if to_regprocedure('public.pp__refresh_part_index()') is not null then
    execute 'select public.pp__refresh_part_index()' into n;
    out := out || jsonb_build_object('part_index', n);
  end if;
  n := 0;
  out := out || jsonb_build_object('segment_stats', pp__refresh_segment_stats());
  -- badges for everyone who studied in the last two days
  for r in select distinct s.user_id from pp_sessions s join pp_profiles p on p.user_id = s.user_id
           where s.finished_at > now() - interval '2 days' and not coalesce(p.is_bot, false) loop
    perform pp__eval_badges(r.user_id);
    n := n + 1;
  end loop;
  out := out || jsonb_build_object('badge_users', n);
  delete from pp_session_engine where created_at < now() - interval '30 days';
  delete from pp_nudge_log where day < current_date - 90;
  delete from pp_parent_links where expires_at < now() - interval '30 days';
  delete from pp_drill_runs where created_at < now() - interval '365 days';
  insert into pp_settings(key, value, is_public) values ('engine_nightly_last', jsonb_build_object('at', now(), 'result', out), false)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return out;
end $$;

-- pg_cron is free on Supabase. If it cannot be turned on here, Admin > Engine has a "Run nightly job now" button.
do $$ begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron not available: %', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 21:15 UTC = 02:15 in Pakistan, when almost nobody is studying
    perform cron.schedule('pp-engine-nightly', '15 21 * * *', 'select public.pp__engine_nightly()');
  end if;
end $$;

-- ---------- parent report (C15): a read-only link the student shares and can revoke ----------
create or replace function public.app_parent_link_create()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); tok text; v_id uuid;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if (select count(*) from pp_parent_links where user_id = uid and revoked_at is null and expires_at > now()) >= 3 then
    raise exception 'You already have 3 report links. Turn one off first.';
  end if;
  if (select count(*) from pp_parent_links where user_id = uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You have made 5 links today. Try again tomorrow.';
  end if;
  tok := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  insert into pp_parent_links(user_id, token_hash) values (uid, extensions.digest(tok, 'sha256')) returning id into v_id;
  -- the token is shown once; only its hash is kept
  return jsonb_build_object('id', v_id, 'token', tok, 'expires_at', now() + interval '90 days');
end $$;

create or replace function public.app_parent_link_revoke(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  update pp_parent_links set revoked_at = now() where id = p_id and user_id = uid and revoked_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- What a parent sees: first name, this week's time, days and parts, what got better, badges and predicted grades.
-- Never: email, school, location, friends or answers. Anyone with the link can open it until it is turned off.
create or replace function public.pp__parent_report(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr pp_profiles; today date := pp__today(p_uid); wk date := today - 6;
begin
  select * into pr from pp_profiles where user_id = p_uid;
  return jsonb_build_object(
    'name', split_part(coalesce(nullif(btrim(pr.display_name), ''), 'Your child'), ' ', 1),
    'from', wk, 'to', today,
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', g.d::date, 'minutes', coalesce((s.ms / 60000)::int, 0)) order by g.d), '[]'::jsonb)
             from generate_series(wk, today, interval '1 day') g(d) left join pp__study_days(p_uid, wk, today) s on s.day = g.d::date),
    'minutes', pp__study_minutes(p_uid, wk, today),
    'prev_minutes', pp__study_minutes(p_uid, wk - 7, wk - 1),
    'parts', (select count(*) from pp_sessions s join pp_attempts a on a.session_id = s.id
              where s.user_id = p_uid and s.local_date between wk and today and not a.skipped),
    'checked_accuracy', (select round(100 * sum(a.marks_awarded) / nullif(sum(a.marks_max), 0))::int
                         from pp_sessions s join pp_attempts a on a.session_id = s.id
                         where s.user_id = p_uid and s.local_date between wk and today and not a.skipped and a.marking_method in ('auto', 'ai')),
    'streak', case when pr.last_active >= today - 1 then coalesce(pr.streak, 0) else 0 end,
    'improved', (select coalesce(jsonb_agg(jsonb_build_object('label', pp__seg_label(b.seg), 'best_pct', round(b.best_pct)::int)
                                           order by b.best_at desc), '[]'::jsonb)
                 from (select * from pp_segment_best where user_id = p_uid and seg like 't:%' and n > 1 and best_at > now() - interval '7 days'
                       order by best_at desc limit 8) b),
    'badges', (select coalesce(jsonb_agg(jsonb_build_object('name', b.name, 'icon', b.icon) order by ub.earned_at desc), '[]'::jsonb)
               from pp_user_badges ub join pp_badges b on b.id = ub.badge_id where ub.user_id = p_uid and ub.earned_at > now() - interval '7 days'),
    'predicted', (select coalesce(jsonb_agg(jsonb_build_object('subject', c, 'grade', pp__subject_grade(p_uid, c, 0)->>'grade')), '[]'::jsonb)
                  from unnest(pp__my_subjects(p_uid)) c where pp__subject_grade(p_uid, c, 0) is not null));
end $$;

create or replace function public.app_parent_report(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l pp_parent_links;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32}$' then return jsonb_build_object('status', 'not_found'); end if;
  select * into l from pp_parent_links where token_hash = extensions.digest(p_token, 'sha256');
  if l.id is null or l.revoked_at is not null or l.expires_at < now() then return jsonb_build_object('status', 'not_found'); end if;
  update pp_parent_links set views = views + 1, last_viewed_at = now() where id = l.id;
  return jsonb_build_object('status', 'ok', 'report', pp__parent_report(l.user_id));
end $$;

-- The student's own preview of what the link shows.
create or replace function public.app_parent_report_preview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return pp__parent_report(uid);
end $$;

-- ---------- Admin stats (C16): what SQL can read, plus the onboarding funnel ----------
create or replace function public.admin_engine_stats(p_days int default 14)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_days int := least(greatest(coalesce(p_days, 14), 1), 30); storage_bytes bigint; cron jsonb;
begin
  perform pp__require_admin();
  begin
    execute 'select coalesce(sum((metadata->>''size'')::bigint), 0) from storage.objects' into storage_bytes;
  exception when others then storage_bytes := null; end;
  begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
      execute $q$select coalesce(jsonb_agg(jsonb_build_object('job', j.jobname, 'schedule', j.schedule, 'active', j.active,
                   'last_status', (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
                   'last_run', (select d.start_time from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1))), '[]'::jsonb)
                 from cron.job j where j.jobname like 'pp-%'$q$ into cron;
    end if;
  exception when others then cron := null; end;
  return jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'database_limit_bytes', 500 * 1024 * 1024,
    'storage_bytes', storage_bytes, 'storage_limit_bytes', 1024 * 1024 * 1024,
    'tables', (select coalesce(jsonb_agg(jsonb_build_object('table', c.relname, 'rows', greatest(c.reltuples, 0)::bigint,
                       'bytes', pg_total_relation_size(c.oid)) order by pg_total_relation_size(c.oid) desc), '[]'::jsonb)
               from (select * from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
                     order by pg_total_relation_size(c.oid) desc limit 15) c),
    'active', jsonb_build_object(
      'day', (select count(distinct s.user_id) from pp_sessions s join pp_profiles p on p.user_id = s.user_id where s.finished_at > now() - interval '1 day' and not coalesce(p.is_bot, false)),
      'week', (select count(distinct s.user_id) from pp_sessions s join pp_profiles p on p.user_id = s.user_id where s.finished_at > now() - interval '7 days' and not coalesce(p.is_bot, false)),
      'month', (select count(distinct s.user_id) from pp_sessions s join pp_profiles p on p.user_id = s.user_id where s.finished_at > now() - interval '30 days' and not coalesce(p.is_bot, false))),
    'students', (select count(*) from pp_profiles where not coalesce(is_bot, false)),
    'events_raw', (select count(*) from pp_events),
    'events_by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'n', n) order by day), '[]'::jsonb)
                      from (select day, sum(n)::int n from pp_event_daily where day > current_date - v_days group by day) x),
    -- distinct students reaching each step, from raw events (kept 30 days)
    'funnel', (select coalesce(jsonb_agg(jsonb_build_object('step', st.k, 'users', (select count(distinct e.user_id) from pp_events e
                 where e.kind = split_part(st.k, ':', 1) and (split_part(st.k, ':', 2) = '' or e.screen = split_part(st.k, ':', 2))
                   and e.at > now() - make_interval(days => v_days))) order by st.o), '[]'::jsonb)
               from unnest(array['signup_done','onb_step:1','onb_step:2','onb_step:3','onb_done','first_quiz_start','first_quiz_done','first_result_action'])
                    with ordinality st(k, o)),
    'nudges', jsonb_build_object(
      'shown', (select count(*) from pp_nudge_log where day > current_date - v_days),
      'tapped', (select count(*) from pp_nudge_log where day > current_date - v_days and tapped_at is not null),
      'dismissed', (select count(*) from pp_nudge_log where day > current_date - v_days and dismissed_at is not null)),
    'badges_earned', (select count(*) from pp_user_badges where earned_at > now() - make_interval(days => v_days)),
    'parent_links_active', (select count(*) from pp_parent_links where revoked_at is null and expires_at > now()),
    'thresholds', (select count(*) from pp_grade_thresholds),
    'exam_dates', (select count(*) from pp_exam_dates),
    'nightly_last', pp__setting('engine_nightly_last'),
    'cron', cron);
end $$;

create or replace function public.admin_run_nightly()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return pp__engine_nightly();
end $$;

-- ---------- grants ----------
do $$ declare f text; begin
  foreach f in array array['pp__rollup_events()','pp__engine_nightly()','pp__parent_report(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_me_engine()','app_log_events(jsonb)','app_parent_link_create()','app_parent_link_revoke(uuid)',
      'app_parent_report_preview()','admin_engine_stats(integer)','admin_run_nightly()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
-- The parent link works without signing in: the token is the key (192 random bits, only its hash is stored).
revoke execute on function public.app_parent_report(text) from public;
grant execute on function public.app_parent_report(text) to anon, authenticated;
