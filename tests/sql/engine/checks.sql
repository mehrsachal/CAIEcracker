-- Assertions over the engine functions. Each line prints "ok ..." or the run stops with the failing check.
create function pg_temp.ok(c boolean, msg text) returns text language plpgsql as $$
begin if c is not true then raise exception 'FAIL %', msg; end if; return 'ok ' || msg; end $$;
create temp table r (k text primary key, v jsonb);
grant all on r to authenticated, anon;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select pg_temp.ok((select count(*) from app_first_quiz('9702')) = 5, 'first quiz gives 5 parts');
select pg_temp.ok((select count(*) filter (where (j->>'past_question_id')::int <= 40) from app_first_quiz('9702') j) >= 3, 'first quiz has at least 3 multiple choice');
select pg_temp.ok((select count(*) from app_first_quiz('9709')) = 5, 'subjects without multiple choice still get 5 short parts');
insert into r select 's1', pp_complete_session('lesson','9702',
  '[{"past_question_id":1,"marks_awarded":1,"time_ms":40000},{"past_question_id":2,"marks_awarded":0,"time_ms":50000},{"past_question_id":3,"marks_awarded":1,"time_ms":30000},{"past_question_id":4,"marks_awarded":1,"time_ms":30000},{"past_question_id":101,"marks_awarded":1,"time_ms":90000,"method":"ai"}]');
select pg_temp.ok((select v ? 'engine' and v->'engine'->>'first_quiz' = 'true' from r where k = 's1'), 'pp_complete_session returns the engine payload');
select pg_temp.ok((select v->'engine'->'badges_earned' @> '[{"id":"first_steps"}]' from r where k = 's1'), 'First steps earned on the first quiz');
select pg_temp.ok((select v->'engine'->'peer' = 'null'::jsonb from r where k = 's1'), 'no peer line on the first quiz');
select pg_temp.ok((select (v->'engine'->>'today_minutes')::int = 4 from r where k = 's1'), 'study minutes from time_ms (capped per part)');
select pg_temp.ok((app_home()->>'state') = 'today' and (app_home()->'focus_next') = '[]'::jsonb, 'Home: Focus next hidden before 20 answers');
select pg_temp.ok((app_home()->'nudge'->>'id') = 'badge_close', 'Home: one nudge picked');
select pg_temp.ok((app_nudge_action('dismiss')->>'ok')::boolean and app_home()->'nudge' = 'null'::jsonb, 'dismissed nudge gone for the day');
reset role;
select pg_temp.ok((select count(*) from pp_nudge_log) = 1, 'nudge logged once a day');
insert into r select 'csv', admin_import_thresholds(E'subject,year,series,component,variant,grade,raw_mark,max_mark\n9702,2024,May/June,2,,A,45,60\n9702,2024,s,2,,B,38,60\nbad,row');
select pg_temp.ok((select (v->>'imported')::int = 2 and jsonb_array_length(v->'errors') = 1 from r where k = 'csv'), 'threshold CSV import reports the bad row');
update pp_profiles set exam_series = 's', exam_year = 2027, daily_goal_min = 20, target_grades = '{"9702":"A"}' where user_id = auth.uid();
select admin_save_exam_date(jsonb_build_object('series', 'May/June', 'year', 2027, 'subject_code', '9702', 'component', 2, 'exam_date', pp__today(auth.uid()) + 10));
select pg_temp.ok((pp__crash(auth.uid())->>'on')::boolean, 'crash mode on by itself within 14 days');
set role authenticated;
insert into r select 'paper', pp_complete_session('paper','9702',
  (select jsonb_agg(jsonb_build_object('past_question_id', id, 'marks_awarded', marks - (id % 2), 'time_ms', 60000, 'method', 'ai')) from qb_past_questions where paper_id = 2),
  null, null, null, null, '9702_s24_qp_22');
select pg_temp.ok((select v->'engine'->'predicted'->>'grade' = 'A' from r where k = 'paper'), 'timed paper mapped to its thresholds');
select pg_temp.ok((app_predicted_grades()->0->'current'->>'grade') = 'A' and (app_predicted_grades()->1->>'status') = 'no_papers', 'predicted grades with honest empty state');
select pg_temp.ok((app_today_set()->>'crash')::boolean and jsonb_array_length(app_today_set()->'questions') >= 4, 'Today''s practice shifts to crash mode');
select pg_temp.ok(jsonb_array_length(app_progress_grid()->'days') = 35, 'progress grid has 35 days');
select pg_temp.ok((app_me_engine()->'subject_grids'->0->>'total')::int = 4, 'Me: subject grid summary');
select pg_temp.ok((app_log_events('[{"kind":"home_view"},{"kind":"BAD"},{"kind":"onb_step","screen":"1"}]')->>'saved')::int = 2, 'events batched, bad kinds dropped');
select pg_temp.ok((app_drill_finish('9701','tests',15,20,60000)->'badges_earned') @> '[{"id":"drill_first"}]', 'warm-up saved and badge earned');
select pg_temp.ok(jsonb_array_length(app_drill_deck('9702')) = 20, 'warm-up deck of 20 cards');
insert into r select 'link', app_parent_link_create();
reset role;
set role anon;
select pg_temp.ok((app_parent_report((select v->>'token' from r where k = 'link'))->>'status') = 'ok', 'parent link opens without signing in');
select pg_temp.ok((app_parent_report('xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')->>'status') = 'not_found', 'a wrong token finds nothing');
reset role;
set role authenticated;
select app_parent_link_revoke((select (v->>'id')::uuid from r where k = 'link'));
reset role;
set role anon;
select pg_temp.ok((app_parent_report((select v->>'token' from r where k = 'link'))->>'status') = 'not_found', 'a turned-off link stops working');
reset role;
-- peer line: 25 real students and 3 bots on Projectiles
insert into auth.users select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, null from generate_series(1, 28) g;
insert into pp_profiles(user_id, display_name, is_bot) select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'S' || g, g > 25 from generate_series(1, 28) g;
insert into pp_segment_best(user_id, seg, best_pct, best_marks, best_max, best_at, last_pct, last_marks, last_max, last_at)
select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 't:6', least(100, g * 3), g * 3, 100, now() - interval '2 days', g * 3, g * 3, 100, now() - interval '2 days' from generate_series(1, 28) g;
select pp__refresh_segment_stats();
select pg_temp.ok((select students from pp_segment_stats where seg = 't:6') = 26, 'bots never count in peer stats (25 others plus this student)');
set role authenticated;
insert into r select 'peer', pp_complete_session('lesson','9702',
  '[{"past_question_id":3,"marks_awarded":1,"time_ms":40000},{"past_question_id":7,"marks_awarded":1,"time_ms":50000},{"past_question_id":11,"marks_awarded":1,"time_ms":30000},{"past_question_id":15,"marks_awarded":1,"time_ms":30000}]');
select pg_temp.ok((select v->'engine'->'peer'->>'text' = 'Better than 99% of students on Projectiles' from r where k = 'peer'), 'peer line with 20+ real students, capped at 99%');
insert into r select 'low', pp_complete_session('lesson','9702',
  '[{"past_question_id":19,"marks_awarded":0,"time_ms":40000},{"past_question_id":23,"marks_awarded":0,"time_ms":50000},{"past_question_id":27,"marks_awarded":0,"time_ms":30000},{"past_question_id":31,"marks_awarded":1,"time_ms":30000}]');
select pg_temp.ok((select v->'engine'->'peer'->>'kind' = 'behind' and v->'engine'->'peer' ? 'action' from r where k = 'low'), 'behind: a next step, never a rank');
select pg_temp.ok((admin_engine_stats(14)->>'students')::int = 27, 'admin stats count real students only (bots left out)');
select pg_temp.ok((admin_run_nightly() ? 'events'), 'nightly job runs');
reset role;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
set role authenticated;
select pg_temp.ok((app_home()->>'state') = 'setup' and app_home()->'nudge' = 'null'::jsonb, 'new student: setup state and no nudge on day 1');
do $$ begin perform admin_badges(); raise exception 'admin check missing'; exception when insufficient_privilege then null; end $$;
select 'ok non-admins are refused admin functions';
reset role;
select pg_temp.ok(not has_function_privilege('authenticated', 'public.pp__complete_session_core(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date)', 'execute'), 'the renamed core is not callable by students');
select pg_temp.ok(not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like 'pp\_\_%' and proname not in ('pp__valid_targets','pp__badge_metric_ok','pp__nudge_cond_ok')
  and has_function_privilege('anon', oid, 'execute') and pg_get_functiondef(oid) like '%pp_%' and proname in
  (select proname from pg_proc p2 where p2.prosrc like '%pp_badges%' or p2.prosrc like '%pp_segment%' or p2.prosrc like '%pp_nudge%')), 'engine helpers closed to anon');
