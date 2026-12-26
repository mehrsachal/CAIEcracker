-- Walkthrough and tip engine (migration y01), on made-up students only. Run inside a rolled-back transaction by
-- integration/run.sh. Prints "ok ..." lines and stops at the first failure.
create function pg_temp.ok(c boolean, msg text) returns text language plpgsql as $$ begin if c is not true then raise exception 'FAIL %', msg; end if; return 'ok ' || msg; end $$;
create function pg_temp.fails(p_sql text, p_like text, msg text) returns text language plpgsql as $$
begin begin execute p_sql; exception when others then if sqlerrm ilike '%' || p_like || '%' then return 'ok ' || msg; end if; raise exception 'FAIL % (wrong error: %)', msg, sqlerrm; end;
  raise exception 'FAIL % (no error)', msg; end $$;
create function pg_temp.as_user(u uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', u::text, false), set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false) $$;
create temp table r (k text primary key, v jsonb); grant all on r to authenticated;
create function pg_temp.v(p text) returns jsonb language sql as $$ select v from r where k = p $$;

-- one Physics paper of 20 multiple choice, one Maths paper with written parts only
insert into qb_subjects(code, name, access) values ('9702', 'Physics', 'all'), ('9709', 'Maths', 'all') on conflict (code) do nothing;
insert into qb_topics(id, subject_code, code, parent_id, title, sort) values (9001,'9702','1',null,'Physical quantities',1),(9002,'9702','1.1',9001,'SI units',1),(9003,'9709','1',null,'Algebra',1);
insert into qb_papers(id, subject_code, component, variant, session, year, paper_code, total_marks) values (9001,'9702',1,2,'s',2024,'9702_s24_qp_12',40),(9002,'9709',1,2,'s',2024,'9709_s24_qp_12',40);
insert into qb_past_questions(id, paper_id, question_no, marks, topic_id, difficulty, subject_code, session, year, component, variant, code)
select 90000 + g, 9001, g::text, 1, 9002, 1 + g % 4, '9702','s',2024,1,2,'P'||g from generate_series(1,20) g union all
select 91000 + g, 9002, g::text, 2, 9003, 1 + g % 3, '9709','s',2024,1,2,'M'||g from generate_series(1,8) g;
insert into qb_question_content(past_question_id, code, answer_type, stem_blocks, correct_answer, marks)
select id, code, case when paper_id = 9001 then 'mcq' else 'short_text' end, '[{"type":"text","md":"q"}]', case when paper_id = 9001 then '{"option":"A"}'::jsonb end, marks from qb_past_questions where paper_id in (9001, 9002);
insert into pp_subject_access(subject_code, level, name, short, restricted) values ('9702','A','Physics','Physics',false),('9709','A','Maths','Maths',false) on conflict (subject_code) do update set restricted = false;
insert into pp_settings(key, value) values ('papers_open', 'true') on conflict (key) do update set value = 'true';
select pp__refresh_part_index();

insert into auth.users(id, email) select ('dddddddd-0000-0000-0000-00000000000' || g)::uuid, 't' || g || '@test.invalid' from generate_series(1, 4) g;
select pp__setup_user(id, split_part(email, '@', 1)) from auth.users where email like 't_@test.invalid';
\set new '''dddddddd-0000-0000-0000-000000000001'''
\set young '''dddddddd-0000-0000-0000-000000000002'''
\set maths '''dddddddd-0000-0000-0000-000000000003'''
\set boss '''dddddddd-0000-0000-0000-000000000004'''
update pp_profiles set school_year = 12, level = 'A', age_range = '16_17', subjects = '{9702}', onboarded_at = now() where user_id in (:new, :boss);
update pp_profiles set school_year = 10, level = 'O', age_range = '13_15', subjects = '{9702}', onboarded_at = now() where user_id = :young;
update pp_profiles set school_year = 12, level = 'A', age_range = '16_17', subjects = '{9709}', onboarded_at = now() where user_id = :maths;
insert into pp_admins(user_id) values (:boss) on conflict do nothing;
update pp_tip_state set held = false;

-- ---------- walkthrough ----------
select pg_temp.as_user(:new); set role authenticated;
select pg_temp.ok((app_tour()->>'on')::boolean and not (app_tour()->>'contacts')::boolean, 'walkthrough is on, the contact picker is off until Admin turns it on');
insert into r select 'quiz', app_tour_quiz('{9709,9702}');
select pg_temp.ok(pg_temp.v('quiz')->>'kind' = 'mcq' and pg_temp.v('quiz')->>'subject' = '9702' and jsonb_array_length(pg_temp.v('quiz')->'questions') = 3, 'first quiz: three multiple choice from the first subject that has them');
select pg_temp.ok((select max((q->>'difficulty')::int) from jsonb_array_elements(pg_temp.v('quiz')->'questions') q) = 1, 'first quiz: the easiest ones');
select pg_temp.ok(not (app_tour_chest()->>'ok')::boolean, 'chest stays shut before the quests are done');
insert into r select 'done', pp_complete_session('lesson', '9702', (select jsonb_agg(jsonb_build_object('past_question_id', (q->>'past_question_id')::int, 'answer', '{"option":"A"}'::jsonb, 'marks_awarded', 1, 'time_ms', 9000)) from jsonb_array_elements(pg_temp.v('quiz')->'questions') q));
select pg_temp.ok((pg_temp.v('done')->>'marks_awarded')::numeric = 3, 'first quiz saves like any set');
select pg_temp.ok(jsonb_array_length(pg_temp.v('done')->'engine'->'badges_earned') >= 1, 'the first badge is really earned');
insert into r select 'round', app_tour_round();
select pg_temp.ok((pg_temp.v('round')->'bot'->>'is_bot')::boolean and jsonb_array_length(pg_temp.v('round')->'questions') = 3 and jsonb_array_length(pg_temp.v('round')->'plan') = 3, 'practice round: three questions, a labelled bot');
select pg_temp.fails($q$select app_tour_round_done('{A}')$q$, 'Answer all three', 'practice round: needs three answers');
insert into r select 'rd', app_tour_round_done('{A,B,A}');
select pg_temp.ok((pg_temp.v('rd')->>'mine')::int = 2 and (pg_temp.v('rd')->'quests'->>'round')::boolean, 'practice round: marked on the server');
select pg_temp.fails($q$select app_tour_round_done('{A,A,A}')$q$, 'Start a round first', 'practice round: can''t be sent twice');
select pg_temp.ok(not (app_tour_chest()->>'ok')::boolean, 'chest needs the avatar too');
select app_set_look(p_avatar => 3) is not null;
insert into r select 'chest', app_tour_chest();
select pg_temp.ok((pg_temp.v('chest')->>'credits')::int = 2, 'chest gives 2 credits');
select pg_temp.ok((app_tour_chest()->>'credits')::int = 0, 'chest pays once');
reset role;
select pg_temp.ok((select count(*) = 1 and sum(delta) = 2 from pp_credit_ledger where user_id = :new and source_ref = 'starter:1'), 'one ledger line for the chest');
delete from pp_tour where user_id = :new; insert into pp_tour(user_id, round_done_at) values (:new, now());
set role authenticated;
select pg_temp.ok((app_tour_chest()->>'credits')::int = 0, 'chest never pays the same account again, even with its row gone');
reset role;
select pg_temp.ok((select count(*) from pp_attempts where user_id = :new) = 3, 'the practice round leaves no marks on the record');
select pg_temp.ok(not exists (select 1 from pp_duels d join pp_duel_players p on p.duel_id = d.id where p.user_id = :new), 'the practice round makes no match');
select pg_temp.as_user(:maths); set role authenticated;
select pg_temp.ok(app_tour_quiz('{9709}')->>'kind' = 'written', 'Maths only: the first quiz falls back to short written parts');
select pg_temp.ok(not (app_tour_round()->>'ok')::boolean and (app_tour()->'quests'->>'no_round')::boolean, 'Maths only: no practice round, so the chest asks for two quests');
select pg_temp.as_user(:young);
select pg_temp.ok((app_tour()->>'under16')::boolean, 'under-16s are told apart');
reset role;

-- ---------- tips ----------
select pg_temp.as_user(:new); set role authenticated;
insert into r select 'tips', app_tips(0);
select pg_temp.ok((pg_temp.v('tips')->>'on')::boolean and jsonb_array_length(pg_temp.v('tips')->'config'->'features') = 24, 'the phone gets the limits and 24 features');
select pg_temp.ok(app_tips((pg_temp.v('tips')->>'v')::int)->'config' = 'null'::jsonb, 'and not again while nothing changed');
select pg_temp.ok((pg_temp.v('tips')->'facts'->>'sets')::int = 1 and (pg_temp.v('tips')->'facts'->>'set_done_today')::boolean and (pg_temp.v('tips')->'facts'->>'account_days')::int = 0, 'facts: one set today, first day');
select pg_temp.ok(pg_temp.v('tips')->'state'->'f' ? 'vs_bot', 'the practice round counts as trying a bot match');
select pg_temp.ok(not (pg_temp.v('tips')::text ~ 'dddddddd'), 'the student''s id never leaves in the payload');
select pg_temp.ok((app_tip_sync('{"stage":"week1","state":{},"tip":{"id":"mistakes","step":1,"what":"i"}}')->>'ok')::boolean, 'a tip is logged');
select pg_temp.ok(app_tip_sync('{"stage":"week1","tip":{"id":"drills","step":1,"what":"i"}}')->>'why' = 'one a day', 'never two tips in a day, whatever the phone says');
select pg_temp.ok((app_tips(0)->'facts'->>'slot_used_today')::boolean, 'a second phone knows today''s slot is used');
insert into r select 'x', app_tip_sync('{"state":{"t":{"drills":[1,5,"x",0,0],"evil":[1,1,"i",0,0],"topics":["a",1,"i",0,0]},"f":{"quests":[1,99999,3],"nope":[1,1,1]},"h":[[1,"drills","study","x"],["bad"]],"r":{"topics":1}}}');
select pg_temp.ok(pg_temp.v('x')->'state'->'t' ? 'drills' and not pg_temp.v('x')->'state'->'t' ? 'evil' and not pg_temp.v('x')->'state'->'t' ? 'topics' and not pg_temp.v('x')->'state'->'f' ? 'nope', 'odd values from a phone are dropped');
select pg_temp.ok((pg_temp.v('x') #>> '{state,f,quests,1}')::int < 5000, 'days in the future are cut to today');
select pg_temp.ok((app_tip_sync('{"state":{"f":{"photo_left":[-99999,-99999,1]}}}') #>> '{state,f,photo_left,0}')::int = -60, 'absurdly old days are cut too');
select pg_temp.ok(app_tip_sync('{"state":{"t":{"drills":[1,9,"i",0,0]}}}') #>> '{state,t,drills,2}' = 'x', 'a closed tip stays closed after another phone syncs');
select pg_temp.ok((app_tips_unhide()->>'back')::int = 1, 'the student can bring closed tips back');
select pg_temp.fails('select count(*) from pp_tip_state', 'permission denied', 'students can''t read tip rows');
select pg_temp.fails('select count(*) from pp_tour', 'permission denied', 'students can''t read walkthrough rows');
select pg_temp.fails('select admin_tips(30)', '', 'students can''t open the Admin view');
select pg_temp.fails($q$select admin_save_tips('{"limits":{"on":false}}')$q$, '', 'students can''t change the limits');
select pg_temp.fails($q$select pp__tip_facts('dddddddd-0000-0000-0000-000000000002')$q$, 'permission denied', 'students can''t read another student''s facts');
select pg_temp.ok((app_home()->'nudge') = 'null'::jsonb, 'the old Home reminder stays silent');
select pg_temp.as_user(:young);
select pg_temp.ok(app_tip_sync('{"stage":"steady","tip":{"id":"arena","step":1,"what":"i"}}')->>'why' = 'not for under 16s', 'under-16s: the live arena tip is refused by the server too');
select pg_temp.ok(app_tip_sync('{"stage":"steady","tip":{"id":"free_money","step":1,"what":"i"}}')->>'why' = 'unknown tip', 'an unknown tip is refused');
reset role;

-- ---------- Admin ----------
select pg_temp.as_user(:boss); set role authenticated;
select pg_temp.ok(admin_tips(30) ? 'tips', 'Admin view loads');
select pg_temp.fails($q$select admin_save_tips('{"limits":{"tips_per_week":9}}')$q$, 'between', 'Admin can''t go over three tips a week');
select pg_temp.fails($q$select admin_save_tips('{"limits":{"per_day":2}}')$q$, 'Unknown setting', 'one a day can''t be changed at all');
select pg_temp.fails($q$select admin_save_tips('{"tip":{"id":"topics","says":[{"bold":"See http://x.y","line":"ok ok"},{"bold":"aa","line":"bb"},{"bold":"aa","line":"bb"}]}}')$q$, 'no links', 'no links in tip words');
select pg_temp.fails($q$select admin_save_tips('{"tip":{"id":"topics","says":[{"bold":"See example.com","line":"ok ok"},{"bold":"aa","line":"bb"},{"bold":"aa","line":"bb"}]}}')$q$, 'no links', 'nor bare web addresses');
select pg_temp.fails($q$select admin_save_tips('{"tour":{"on":true,"off":["first_q"]}}')$q$, 'Unknown stop', 'the first quiz can''t be switched off');
select pg_temp.ok((admin_save_tips('{"limits":{"tips_per_week":2}}') #>> '{config,limits,tips_per_week}')::int = 2, 'Admin changes a limit');
select pg_temp.ok((admin_save_tips('{"undo":true}') #>> '{config,limits,tips_per_week}')::int = 3, 'and can undo it');
select pg_temp.ok(not (admin_save_tips('{"tip":{"id":"boss","active":false}}') #>> '{config,features,12,active}')::boolean, 'Admin switches one tip off');
select pg_temp.ok((admin_save_tips('{"tour":{"on":true,"off":["group"],"reward":2,"invite_contacts":true,"exam_soon_days":45}}') #>> '{tour_config,invite_contacts}')::boolean, 'Admin changes the walkthrough');
reset role;
select pg_temp.as_user(:young); set role authenticated;
select pg_temp.ok(not (app_tour()->>'contacts')::boolean, 'under-16s never get the contact picker, even when it is on');
reset role;

-- ---------- learning, on 1,000 made-up students over 60 days ----------
insert into auth.users(id, email) select md5('stu' || g)::uuid, 's' || g || '@sim.invalid' from generate_series(1, 1000) g;
select count(pp__setup_user(id, 'x')) > 0 from auth.users where email like '%@sim.invalid';
select setseed(0.42);
update pp_profiles set created_at = now() - (floor(random() * 60) || ' days')::interval, last_active = current_date - 5 where user_id in (select id from auth.users where email like '%@sim.invalid');
select count(pp__tip_state(user_id)) > 0 from pp_profiles;
select pg_temp.ok((select count(*) from pp_tip_state where held) between 75 and 125, 'about 10% are held back');
insert into pp_nudge_log(user_id, day, rule_id, kind, stage, step, held, shown_at)
select s.user_id, current_date - g, (array['mistakes','quests','focus_timer','drills'])[1 + ((('x'||substr(md5(s.user_id::text||g),1,6))::bit(24)::int) % 4)], 'tip', 'steady', 1, s.held, now() - (g || ' days')::interval
from pp_tip_state s cross join generate_series(3, 60) g where (('x'||substr(md5(g||s.user_id::text),1,6))::bit(24)::int) % 10 < 3 on conflict do nothing;
update pp_nudge_log l set step = 2 where exists (select 1 from pp_nudge_log e where e.user_id = l.user_id and e.rule_id = l.rule_id and e.day < l.day);
-- made to be true: the quests tip works, the focus timer tip does nothing
update pp_tip_state s set state = jsonb_build_object('f', coalesce((select jsonb_object_agg(rule_id, jsonb_build_array(pp__tip_day(day) + 1, pp__tip_day(day) + 1, 1)) from
  (select distinct on (rule_id) rule_id, day from pp_nudge_log l where l.user_id = s.user_id and random() < case when l.held or rule_id = 'focus_timer' then 0.10 when rule_id = 'quests' then 0.45 else 0.25 end order by rule_id, day) x), '{}'));
insert into pp_tip_daily select l.day, l.rule_id, l.stage, l.held, l.step = 1, count(*), 0, 0, count(*) filter (where (s.state #>> array['f', l.rule_id, '0'])::int between pp__tip_day(l.day) and pp__tip_day(l.day) + 7)
 from pp_nudge_log l join pp_tip_state s using (user_id) where l.day < current_date - 11 group by 1,2,3,4,5 on conflict do nothing;
select count(pp__tip_nightly()) = 6 from generate_series(1, 6);
select pg_temp.ok((select (value #>> '{tip,quests}')::numeric > 1.2 and coalesce((value #>> '{tip,focus_timer}')::numeric, 1) < 0.9 from pp_settings where key = 'tip_weights'), 'learning favours the tip that works and rests the one that does not');
select pg_temp.ok((select bool_and(x.value::numeric between 0.6 and 1.6) from pp_settings p, jsonb_each_text(p.value->'tip') x where p.key = 'tip_weights'), 'learning stays inside its limits');
select pg_temp.ok((select count(*) from pp_nudge_log where day < current_date - 40) = 0, 'old rows are cleared');
