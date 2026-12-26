-- Integration smoke test for batch 2: every group's migrations applied in order (16 to 19, A, B, C, D, E, G).
-- Run inside one transaction that is rolled back (run.sh does this). Prints "ok ..." lines; stops at the first failure.
create function pg_temp.ok(c boolean, msg text) returns text language plpgsql as $$
begin if c is not true then raise exception 'FAIL %', msg; end if; return 'ok ' || msg; end $$;
create temp table r (k text primary key, v jsonb);
grant all on r to authenticated;

insert into auth.users(id, email) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'a@test.invalid'), ('aaaaaaaa-0000-0000-0000-0000000000b2', 'b@test.invalid');
select pp__setup_user(id, split_part(email, '@', 1)) from auth.users where email like '%@test.invalid';
update pp_profiles set school_year = 12, level = 'A', subjects = '{9702}', onboarded_at = now() where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
update pp_profiles set school_year = 12, level = 'O', subjects = '{9702}', onboarded_at = now() where user_id = 'aaaaaaaa-0000-0000-0000-0000000000b2';
insert into qb_subjects(code, name, access) values ('9702', 'Physics', 'all') on conflict (code) do nothing;
insert into qb_topics(id, subject_code, code, parent_id, title, sort) values
 (9001,'9702','1',null,'Physical quantities',1),(9002,'9702','1.1',9001,'SI units',1),(9003,'9702','1.2',9001,'Errors',2);
insert into qb_papers(id, subject_code, component, variant, session, year, paper_code, cie_code, total_marks) values
 (9001,'9702',1,2,'s',2024,'9702_s24_qp_12','9702/12/M/J/24',40);
insert into qb_past_questions(id, paper_id, question_no, marks, topic_id, difficulty, subject_code, session, year, component, variant, code)
select 90000 + g, 9001, g::text, 1, case when g % 2 = 0 then 9002 else 9003 end, 1 + g % 3, '9702','s',2024,1,2,'P'||g from generate_series(1,20) g;
insert into qb_question_content(past_question_id, code, answer_type, stem_blocks, correct_answer, marks)
select id, code, 'mcq', '[{"type":"text","md":"q"}]', '{"option":"A"}'::jsonb, marks from qb_past_questions where paper_id = 9001;
insert into pp_subject_access(subject_code, level, name, short, restricted) values ('9702', 'A', 'Physics', 'Physics', false) on conflict (subject_code) do update set restricted = false;
insert into pp_settings(key, value) values ('papers_open', 'true') on conflict (key) do update set value = 'true';
select pp__refresh_part_index();

select pg_temp.ok(not pp__is_minor('aaaaaaaa-0000-0000-0000-0000000000a1'), 'Year 12 A Level is 16+ (one rule: under16 column)');
select pg_temp.ok(pp__is_minor('aaaaaaaa-0000-0000-0000-0000000000b2'), 'O Level counts as under 16 even in Year 12');
select pg_temp.ok(pp__is_minor('aaaaaaaa-0000-0000-0000-0000000000ff'), 'no profile counts as under 16');
select pg_temp.ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'pp_credit_ledger_kind_check')
  ~ all (array['signup','purchase','subscription','admin','reward','ai_check','refund','reversal','teacher','teacher_pool','voucher']), 'credit ledger keeps all 11 kinds');
select pg_temp.ok(to_regprocedure('public.pp__complete_session_core(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date)') is not null, 'session saver wrapped by the engine');

-- a retired syllabus point is never handed out (app_questions and the engine pool)
insert into pp_syllabus_tags(topic_id, status, note) values (9002, 'retired', 'test');

set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-0000000000a1';
set request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-0000000000a1","role":"authenticated"}';
set role authenticated;
insert into r select 'q', jsonb_agg(j) from app_questions('9702', null, null, 1, 5, 6) j;
select pg_temp.ok(jsonb_array_length((select v from r where k = 'q')) = 6, 'app_questions hands out 6 parts');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements((select v from r where k = 'q')) j where (j->>'topic_id')::int = 9002), 'app_questions skips the retired topic');
select pg_temp.ok((select count(*) from app_questions('9702', null, 9002, 1, 5, 6)) = 0, 'asking for the retired topic gives nothing');
reset role;
select pg_temp.ok(not exists (select 1 from pp__ready_parts('aaaaaaaa-0000-0000-0000-0000000000a1', '{9702}') p where p.topic_id = 9002), 'engine pool skips the retired topic');
set role authenticated;
insert into r select 's', pp_complete_session('lesson', '9702',
  (select jsonb_agg(jsonb_build_object('past_question_id', (j->>'past_question_id')::int, 'answer', jsonb_build_object('option', 'A'), 'marks_awarded', 1, 'time_ms', 40000)) from jsonb_array_elements((select v from r where k = 'q')) j));
select pg_temp.ok((select (v->>'marks_awarded')::numeric = 6 from r where k = 's'), 'session saved by the real core (MCQ auto-marked)');
select pg_temp.ok((select jsonb_typeof(v->'engine') = 'object' from r where k = 's'), 'engine lines added to the session response');
select pg_temp.ok((app_home()->>'v')::int = 1, 'app_home works');
select pg_temp.ok(app_social_me() ? 'username', 'app_social_me works');
select pg_temp.ok(app_arena_counts() ? 'enabled', 'app_arena_counts works');
select pg_temp.ok(jsonb_typeof(app_drills(null)) = 'array', 'app_drills works');
select pg_temp.ok(jsonb_typeof(app_my_classes()) = 'array', 'app_my_classes works');
select pg_temp.ok(app_question_extras(array[90001]) is not null, 'app_question_extras works');
reset role;
select pg_temp.ok(exists (select 1 from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1' and kind = 'quiz_great'), 'a strong quiz saved by the real core posts to the friends feed');
-- pg_cron is not in the local stub; job names are checked by grep in run.sh.
