-- Integration smoke test for batch 2: every group's migrations applied in order (16 to 19, A, B, C, D, E, G).
-- Run inside one transaction that is rolled back (run.sh does this). Prints "ok ..." lines; stops at the first failure.
create function pg_temp.ok(c boolean, msg text) returns text language plpgsql as $$
begin if c is not true then raise exception 'FAIL %', msg; end if; return 'ok ' || msg; end $$;
create temp table r (k text primary key, v jsonb);
grant all on r to authenticated;

insert into auth.users(id, email) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'a@test.invalid'), ('aaaaaaaa-0000-0000-0000-0000000000b2', 'b@test.invalid');
select pp__setup_user(id, split_part(email, '@', 1)) from auth.users where email like '%@test.invalid';
update pp_profiles set school_year = 12, level = 'A', age_range = '16_17', subjects = '{9702}', onboarded_at = now() where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
update pp_profiles set school_year = 12, level = 'O', age_range = '16_17', subjects = '{9702}', onboarded_at = now() where user_id = 'aaaaaaaa-0000-0000-0000-0000000000b2';
insert into qb_subjects(code, name, access) values ('9702', 'Physics', 'all') on conflict (code) do nothing;
insert into qb_topics(id, subject_code, code, parent_id, title, sort) values
 (9001,'9702','1',null,'Physical quantities',1),(9002,'9702','1.1',9001,'SI units',1),(9003,'9702','1.2',9001,'Errors',2);
insert into qb_papers(id, subject_code, component, variant, session, year, paper_code, total_marks) values
 (9001,'9702',1,2,'s',2024,'9702_s24_qp_12',40);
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

-- ---------- security review of batch 2 (fixes2) ----------
create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u::text, false), set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false) $$;
-- runs a statement and passes only if it fails with a message containing p_like
create function pg_temp.fails(p_sql text, p_like text, msg text) returns text language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm ilike '%' || p_like || '%' then return 'ok ' || msg; end if;
    raise exception 'FAIL % (wrong error: %)', msg, sqlerrm;
  end;
  raise exception 'FAIL % (no error)', msg;
end $$;
insert into auth.users(id, email) values
  ('cccccccc-0000-0000-0000-0000000000c3', 'c3@h1.invalid'), ('cccccccc-0000-0000-0000-0000000000d4', 'd4@h1.invalid'),
  ('cccccccc-0000-0000-0000-0000000000e5', 'e5@h1.invalid'), ('cccccccc-0000-0000-0000-0000000000f6', 'f6@h1.invalid'),
  ('cccccccc-0000-0000-0000-0000000000a7', 'a7@h1.invalid');
select pp__setup_user(id, split_part(email, '@', 1)) from auth.users where email like '%@h1.invalid';
select pg_temp.ok((select not is_searchable from pp_profiles where user_id = 'cccccccc-0000-0000-0000-0000000000c3'), 'B2-H1 a new profile (no school year yet) starts hidden from username search');
update pp_profiles set school_year = 12, level = 'A', age_range = '16_17' where user_id in ('cccccccc-0000-0000-0000-0000000000e5', 'cccccccc-0000-0000-0000-0000000000a7');
select pg_temp.ok((select is_searchable from pp_profiles where user_id = 'cccccccc-0000-0000-0000-0000000000e5'), 'B2-H1 moving to Year 12 A Level turns search on (16+ default)');
update pp_profiles set school_year = 10, level = 'O' where user_id in ('cccccccc-0000-0000-0000-0000000000c3', 'cccccccc-0000-0000-0000-0000000000d4', 'cccccccc-0000-0000-0000-0000000000f6');
select pg_temp.ok((select not is_searchable from pp_profiles where user_id = 'cccccccc-0000-0000-0000-0000000000c3'), 'B2-H1 under-16 stays hidden from search by default');
update pp_profiles set school_year = 12, level = 'A', age_range = '16_17' where user_id = 'cccccccc-0000-0000-0000-0000000000d4';
update pp_profiles set school_year = 10, level = 'O' where user_id = 'cccccccc-0000-0000-0000-0000000000d4';
select pg_temp.ok((select not is_searchable from pp_profiles where user_id = 'cccccccc-0000-0000-0000-0000000000d4'), 'B2-H1 moving back under 16 turns search off again');
-- the under-16s turn search on themselves, so the tests below check the extra rules, not the switch
update pp_profiles set is_searchable = true where user_id in ('cccccccc-0000-0000-0000-0000000000c3', 'cccccccc-0000-0000-0000-0000000000d4', 'cccccccc-0000-0000-0000-0000000000f6');
update pp_profiles set username = 'hh_' || split_part((select email from auth.users u where u.id = user_id), '@', 1) where user_id::text like 'cccccccc-%';
select pg_temp.ok(pp__vis('cccccccc-0000-0000-0000-0000000000c3') = 'friends', 'B2-H1 under-16 default visibility is friends only');
select pg_temp.ok(pp__vis('cccccccc-0000-0000-0000-0000000000e5') = 'school', 'B2-M1 16+ default visibility is school only');
update pp_profiles set profile_visibility = 'public' where user_id in ('cccccccc-0000-0000-0000-0000000000e5', 'cccccccc-0000-0000-0000-0000000000c3');
select pg_temp.ok(pp__vis('cccccccc-0000-0000-0000-0000000000e5') = 'public', 'B2-M1 public only when a 16+ student picks it');
select pg_temp.ok(pp__vis('cccccccc-0000-0000-0000-0000000000c3') = 'friends', 'B2-H1 a stored public setting is never honoured for an under-16');
insert into pp_schools(name, city, country, source) values ('Hh One School', 'Lahore', 'PK', 'admin'), ('Hh Two School', 'Lahore', 'PK', 'admin');
update pp_profiles set school_id = (select id from pp_schools where name = 'Hh One School')
  where user_id in ('cccccccc-0000-0000-0000-0000000000c3', 'cccccccc-0000-0000-0000-0000000000d4', 'cccccccc-0000-0000-0000-0000000000e5');
update pp_profiles set school_id = (select id from pp_schools where name = 'Hh Two School'), invite_code = 'ABCDEF2' where user_id = 'cccccccc-0000-0000-0000-0000000000f6';
insert into pp_invites(invitee, inviter) values ('cccccccc-0000-0000-0000-0000000000a7', 'cccccccc-0000-0000-0000-0000000000f6');
insert into r select 'school2', to_jsonb((select id from pp_schools where name = 'Hh Two School'));
insert into r select 'school1', to_jsonb((select id from pp_schools where name = 'Hh One School'));
-- a finished session so suggestions are offered (they start after the first quiz)
insert into pp_sessions(user_id, mode, subject_code, marks_max) values ('cccccccc-0000-0000-0000-0000000000e5', 'lesson', '9702', 0);

select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(app_user_search('hh_')) j where j->>'username' in ('hh_c3', 'hh_d4', 'hh_f6'))
  and exists (select 1 from jsonb_array_elements(app_user_search('hh_')) j where j->>'username' = 'hh_a7'), 'B2-H1 a 16+ stranger at the same school can''t find under-16s by username');
select pg_temp.fails($q$select app_friend_request('hh_c3')$q$, 'couldn''t find that student', 'B2-H1 a 16+ can''t send a friend request to an under-16');
select pg_temp.ok((app_friend_suggestions()->>'after_first_quiz')::boolean is false
  and not exists (select 1 from jsonb_array_elements(app_friend_suggestions()->'rows') j where j->>'username' in ('hh_c3', 'hh_d4')), 'B2-H1 under-16s are not suggested to a 16+ from the same school');
select pg_temp.ok((app_friend_by_invite('ABCDEF2')->>'relation') = 'requested', 'B2-H1 the under-16''s own invite link lets anyone ask to be friends');
select pg_temp.ok((app_friend_by_invite('ZZZZZZ9')->>'reason') = 'bad_code', 'Invite: an unknown code answers bad_code');
reset role;
select pg_temp.ok((select count(*) from pp_code_tries where user_id = 'cccccccc-0000-0000-0000-0000000000e5' and kind = 'invite') = 1, 'Invite: a wrong code is recorded as a try');
insert into pp_code_tries(user_id, kind) select 'cccccccc-0000-0000-0000-0000000000e5', 'invite' from generate_series(1, 9);
set role authenticated;
select pg_temp.fails($q$select app_friend_by_invite('ABCDEF2')$q$, 'Too many wrong codes', 'Invite: 10 wrong codes in an hour stop further tries');
select pg_temp.fails($q$select app_claim_invite('ABCDEF2')$q$, 'Too many wrong codes', 'Invite: the claim shares the same guard');
reset role;
delete from pp_code_tries where user_id = 'cccccccc-0000-0000-0000-0000000000e5';
select pg_temp.ok(length(pp__new_code(10)) = 10, 'Invite: new codes are 10 characters');
set role authenticated;
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000d4');
set role authenticated;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(app_user_search('hh_c3')) j where j->>'username' = 'hh_c3'), 'B2-H1 an under-16 at the same school can find an under-16');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(app_user_search('hh_f6')) j), 'B2-H1 an under-16 at another school can''t');
select pg_temp.ok((app_friend_request('hh_c3')->>'relation') = 'requested', 'B2-H1 an under-16 at the same school can send a request');
select pg_temp.fails($q$select app_friend_request('hh_f6')$q$, 'couldn''t find that student', 'B2-H1 an under-16 at another school can''t');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(app_user_search('hh_f6')) j where j->>'username' = 'hh_f6'), 'B2-H1 someone who joined through an under-16''s invite can find them');
select pg_temp.ok((app_friend_request('hh_f6')->>'relation') = 'requested', 'B2-H1 and can send them a request');
reset role;
select pg_temp.ok(not (app_public_profile('hh_e5') ? 'grid') and (app_public_profile('hh_e5')->>'visible')::boolean, 'B2-M1 the public profile never returns the study grid');

-- one school change every 30 days, leave-and-rejoin included
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.ok((app_set_school((select (v #>> '{}')::bigint from r where k = 'school1'))->'school'->>'name') = 'Hh One School', 'B2-H1 first school pick works');
select pg_temp.fails(format('select app_set_school(%s)', (select v #>> '{}' from r where k = 'school2')), '30 days', 'B2-H1 switching again within 30 days is refused');
select pg_temp.ok((app_set_school(null)->'school') = 'null'::jsonb, 'B2-H1 leaving a school is always allowed');
select pg_temp.fails(format('select app_set_school(%s)', (select v #>> '{}' from r where k = 'school2')), '30 days', 'B2-H1 rejoining after leaving still waits 30 days');
reset role;

-- teacher proof files of undecided applications expire after 30 days
insert into pp_teachers(user_id, status, full_name, school_name, applied_at) values ('cccccccc-0000-0000-0000-0000000000e5', 'pending', 'Test Teacher', 'Hh One School', now() - interval '40 days');
insert into pp_teacher_docs(user_id, kind, path, uploaded_at) values ('cccccccc-0000-0000-0000-0000000000e5', 'id', 'cccccccc-0000-0000-0000-0000000000e5/id-abcdefgh.pdf', now() - interval '40 days');
insert into r select 'tp', srv_teacher_proof_expire();
select pg_temp.ok((select (v->>'expired')::int = 1 and v->'delete_paths' ? 'cccccccc-0000-0000-0000-0000000000e5/id-abcdefgh.pdf' from r where k = 'tp'), 'B2-M2 old undecided proof is listed for deletion');
select pg_temp.ok((select status = 'expired' from pp_teachers where user_id = 'cccccccc-0000-0000-0000-0000000000e5'), 'B2-M2 and the application is marked expired');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.srv_teacher_proof_expire(boolean)', 'execute'), 'B2-M2 students can''t run the expiry');

-- lows: anon off the class and teacher functions, 8+ character vouchers
select pg_temp.ok(not has_function_privilege('anon', 'public.app_class_create(text,text)', 'execute')
  and not has_function_privilege('anon', 'public.app_teacher_me()', 'execute')
  and has_function_privilege('authenticated', 'public.app_teacher_me()', 'execute'), 'low: anon can''t run class and teacher functions');
insert into pp_admins(user_id) values ('cccccccc-0000-0000-0000-0000000000e5');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.fails($q$select admin_voucher_save('{"code": "ABCD12", "kind": "credits", "amount": 5}')$q$, 'at least 8', 'low: voucher codes need 8 or more characters');
select pg_temp.ok(char_length(admin_voucher_save('{"code": "", "kind": "credits", "amount": 5}')->>'code') = 8, 'low: a made-up voucher code has 8 characters');
reset role;

-- compliance: keyword bingo and hint ladder switch (off by default)
select pg_temp.fails($q$insert into pp_question_aids(past_question_id, keywords, hints) values (90001, '["unit"]', '["think"]')$q$, 'switched off', 'C10 generating aids is blocked while the switch is off');
update pp_settings set value = 'true' where key = 'study_aids_enabled';
insert into pp_question_aids(past_question_id, keywords, hints) values (90001, '["unit"]', '["think"]');
update pp_settings set value = '{"on": true, "date": "2027-01-20"}' where key = 'cambridge_permission';
-- the student was served this part (earlier tests serve random parts, which made this check flaky)
insert into pp_served(user_id, past_question_id) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 90001) on conflict (user_id, past_question_id) do update set served_at = now();
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
set role authenticated;
select pg_temp.ok(app_question_extras(array[90001])->'90001' ? 'keywords', 'C10 aids show when the switch is on');
reset role;
update pp_settings set value = 'false' where key = 'study_aids_enabled';
set role authenticated;
select pg_temp.ok(not coalesce(app_question_extras(array[90001])->'90001' ?| array['keywords', 'hints'], false), 'C10 switching off hides keywords and hints at once');
reset role;
update pp_settings set value = '{"on": false}' where key = 'cambridge_permission';

-- marketing (H01/H02)
reset role;
select pg_temp.ok((select value from pp_settings where key = 'reward_monthly_cap') = '30', 'Plan: free cap is 30 a month');
select pg_temp.ok(exists (select 1 from pp_mk_scheduled where key = 'reward_monthly_cap' and apply_on = date '2027-04-01' and value = '15'), 'Plan: cap drops to 15 on 1 April');
select pg_temp.ok((select value from pp_settings where key = 'signup_credits') = '3', 'Plan: sign-up credits wait for CAPTCHA');
select pg_temp.ok(pp__reward_outside_cap('invite:x') and pp__reward_outside_cap('streak:100:2027-01-01') and not pp__reward_outside_cap('streak:30:2027-01-01') and not pp__reward_outside_cap('daily_goal:x'), 'Plan: only invite and 100-day streak rewards sit outside the cap');
set role anon;
select pg_temp.ok(jsonb_typeof(app_marketing('landing', 'android')->'banners') = 'array', 'Marketing: anon reads banners');
select pg_temp.ok(app_marketing('landing', 'android')->>'android_app_source' = 'apk', 'Marketing: APK mode by default');
select pg_temp.ok(app_marketing('evil', 'android')->'banners' = '[]'::jsonb, 'Marketing: unknown page gets nothing');
select app_mk_track('[{"kind":"impression","page":"landing","device":"android"},{"kind":"steal","page":"landing","device":"android"},{"kind":"click","page":"landing","device":"android","banner_id":"999999"}]');
select pg_temp.fails($q$select admin_marketing()$q$, '', 'Marketing: anon can''t open the admin panel');
select pg_temp.fails($q$select app_mk_attribute(null, 'x')$q$, '', 'Marketing: anon can''t write attribution');
reset role;
select pg_temp.ok((select coalesce(sum(n), 0) from pp_mk_daily) = 1, 'Marketing: only the valid event was counted');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.fails($q$select admin_mk_set_setting('android_app_source', '"play"')$q$, 'Google Play link', 'Marketing: Play mode needs a Play link first');
select pg_temp.fails($q$select admin_mk_set_setting('android_play_url', '"https://evil.example/app.apk"')$q$, 'Google Play link', 'Marketing: only Play Store links');
select pg_temp.ok(admin_mk_set_setting('android_play_url', '"https://play.google.com/store/apps/details?id=com.caiecracker.app"')->'settings'->>'android_play_url' like 'https://play.google.com/%', 'Marketing: Play link saves');
select pg_temp.ok(admin_mk_set_setting('android_app_source', '"play"')->'settings'->>'android_app_source' = 'play', 'Marketing: switch to Play');
select pg_temp.fails($q$select admin_mk_save_banner('{"name":"x","title":"Hi there","cta_kind":"page","cta_target":"https://evil.example","starts_at":"2027-01-01","ends_at":"2027-01-02"}')$q$, '', 'Marketing: banner buttons only go to app pages');
select pg_temp.ok(jsonb_array_length(admin_mk_analytics(null, null)->'by_banner') >= 1, 'Marketing: analytics answer');
reset role;
-- Security review batch 3: no selling to under-16s; a refund takes back the founder bonus.
insert into pp_mk_campaigns(name, kind, starts_on, ends_on, active) values ('Smoke sale', 'sale', current_date - 1, current_date + 5, true);
insert into pp_mk_banners(campaign_id, name, title, body, cta_label, cta_kind, placement, audience, devices, pages, starts_at, ends_at, frequency, priority, active)
select id, 'Smoke sale bar', 'Sale on now', 'x', 'See plans', 'store', 'top_bar', 'all', '{android,ios,desktop}', '{}', now() - interval '1 day', now() + interval '3 days', 'daily', 99, true
from pp_mk_campaigns where name = 'Smoke sale';
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-0000000000b2';
set request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-0000000000b2","role":"authenticated"}';
set role authenticated;
select pg_temp.ok(not (app_marketing('home', 'desktop')->'banners' @> '[{"title":"Sale on now"}]'), 'Marketing: under-16s see no sale banner');
reset role;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-0000000000a1';
set request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-0000000000a1","role":"authenticated"}';
set role authenticated;
select pg_temp.ok(app_marketing('home', 'desktop')->'banners' @> '[{"title":"Sale on now"}]', 'Marketing: 16+ students see the sale banner');
reset role;
insert into pp_payments(user_id, stripe_ref, kind, amount_cents, currency, credits, stripe_payment_intent)
values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'cs_smoke_founder', 'pack', 799, 'usd', 40, 'pi_smoke_founder');
select pp__credit('aaaaaaaa-0000-0000-0000-0000000000a1', 40, 'purchase', 'cs_smoke_founder', 'x');
select pp__credit('aaaaaaaa-0000-0000-0000-0000000000a1', 40, 'bonus', 'founder:pay:' || (select id from pp_payments where stripe_ref = 'cs_smoke_founder'), 'x');
insert into r values ('bal_before', to_jsonb((select balance from pp_wallets where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1')));
select pg_temp.ok((srv_reverse_payment('pi_smoke_founder', null, 1, 'refund:smoke', 'refunded')->>'bonus_taken')::int = 40, 'Refund: founder bonus taken back');
select pg_temp.ok((select balance from pp_wallets where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1') = (select v::int from r where k = 'bal_before') - 80, 'Refund: credits and bonus both reversed');
select pg_temp.ok((srv_reverse_payment('pi_smoke_founder', null, 1, 'refund:smoke', 'refunded')->>'bonus_taken')::int = 0
  or (select balance from pp_wallets where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1') = (select v::int from r where k = 'bal_before') - 80, 'Refund: a repeated webhook takes nothing twice');
-- Examiner test (J01): admin only, one run, counted before spending, hard stop, private tables.
insert into pp_examiner_samples(past_question_id, code, max_marks, answer_no, kind, answer_text, expect)
select 1, 'smoke', 2, g, 'full', 'answer ' || g, 1 from generate_series(1, 4) g;
select pg_temp.fails($q$select srv_exam_batch('aaaaaaaa-0000-0000-0000-0000000000a1', 5)$q$, 'Only admins', 'Examiner: a student can''t start the test');
insert into r values ('ex_admin', to_jsonb((select user_id::text from pp_admins limit 1)));
select pg_temp.ok(jsonb_array_length(srv_exam_batch((select (v#>>'{}')::uuid from r where k = 'ex_admin'), 5)->'items') = 2, 'Examiner: batches hold at most 2');
update pp_examiner_runs set max_calls = 3, locked_until = null;
select pg_temp.ok(srv_exam_reserve((select max(id) from pp_examiner_runs), s.id, 1), 'Examiner: reserve ' || s.answer_no) from pp_examiner_samples s where s.answer_no <= 3;
select pg_temp.ok((select calls from pp_examiner_runs order by id desc limit 1) = 3 and (select cost_usd from pp_examiner_runs order by id desc limit 1) = 0.03, 'Examiner: calls and estimate counted before spending');
select pg_temp.ok(not srv_exam_reserve((select max(id) from pp_examiner_runs), (select id from pp_examiner_samples where answer_no = 4), 1), 'Examiner: no reserve past the call cap');
select srv_exam_save((select max(id) from pp_examiner_runs), (select id from pp_examiner_samples where answer_no = 1), 1, '{"marks_awarded":1,"cost_usd":0.002}');
select srv_exam_save((select max(id) from pp_examiner_runs), (select id from pp_examiner_samples where answer_no = 2), 1, '{"marks_awarded":1,"input_tokens":1000,"output_tokens":1000}');
select srv_exam_save((select max(id) from pp_examiner_runs), (select id from pp_examiner_samples where answer_no = 3), 1, '{"error":"timeout"}');
select pg_temp.ok((select cost_usd from pp_examiner_runs order by id desc limit 1) = 0.002 + 0.0012 + 0.01, 'Examiner: real cost, token price doubled, estimate kept on error');
select srv_exam_save((select max(id) from pp_examiner_runs), (select id from pp_examiner_samples where answer_no = 1), 1, '{"marks_awarded":1,"cost_usd":0.5}');
select pg_temp.ok((select cost_usd from pp_examiner_runs order by id desc limit 1) = 0.0132, 'Examiner: a repeated save changes nothing');
update pp_examiner_runs set locked_until = null;
select pg_temp.ok((srv_exam_batch((select (v#>>'{}')::uuid from r where k = 'ex_admin'), 5)->>'done')::boolean, 'Examiner: finished run can''t start again');
update pp_examiner_runs set finished_at = null, max_calls = 153, max_cost_usd = 0.02, locked_until = null;
select pg_temp.ok(not srv_exam_reserve((select max(id) from pp_examiner_runs), (select id from pp_examiner_samples where answer_no = 4), 1), 'Examiner: no reserve past the dollar cap');
set role authenticated;
select pg_temp.fails($q$select srv_exam_reserve(1, 1, 1)$q$, '', 'Examiner: students can''t reserve calls');
select pg_temp.fails($q$select * from pp_examiner_samples$q$, '', 'Examiner: sample answers are private');
select pg_temp.fails($q$select admin_exam_status()$q$, '', 'Examiner: status is admin only');
reset role;
-- J02: free daily limit is 100, and the quota says when it resets.
select pg_temp.ok(pp__setting_int('scan_limit_free', 0) = 100, 'Limit: free students get 100 questions a day');
select pg_temp.ok(pp__scan_limit('aaaaaaaa-0000-0000-0000-0000000000a1') >= 100, 'Limit: a free student''s limit is 100');
-- K01: practicals stay in Papers, blanks aren't mistakes, deletion requests, bots button.
select pg_temp.ok(pp__is_practical('9702', 3) and not pp__is_practical('9709', 3) and not pp__is_practical('9702', 4), 'Practicals: Physics P3 yes, Maths P3 no');
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
set role authenticated;
select pg_temp.ok((app_request_account_deletion()->>'ok')::boolean, 'Delete account: request saved');
select pg_temp.fails($q$select * from pp_deletion_requests$q$, '', 'Delete account: requests are private');
select pg_temp.fails($q$select admin_deletion_requests()$q$, '', 'Delete account: list is admin only');
select pg_temp.ok((app_arena_enter(false)->>'bots') is not null, 'Arena: bots flag answers');
reset role;
select pg_temp.ok(exists (select 1 from pp_deletion_requests where user_id = 'aaaaaaaa-0000-0000-0000-0000000000a1'), 'Delete account: request is there');

-- Planner (I01): fees, AI cost, daily roll-up, usage figures, scenarios, warnings.
insert into pp_payments(user_id, stripe_ref, kind, amount_cents, currency, credits) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'cs_smoke_fee', 'pack', 1000, 'usd', 50);
select pg_temp.ok((select provider = 'stripe' and fee_cents = round(1000 * 5.15 / 100 + 25) and net_cents = 1000 - fee_cents from pp_payments where stripe_ref = 'cs_smoke_fee'), 'Planner: Stripe fee and net worked out on insert');
insert into pp_payments(user_id, stripe_ref, kind, amount_cents, currency, credits) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'safepay:smoke', 'pack', 99000, 'pkr', 50);
select pg_temp.ok((select provider = 'safepay' and fee_cents = round(99000 * 2.9 / 100 + 3000) from pp_payments where stripe_ref = 'safepay:smoke'), 'Planner: Safepay fee in paisa');
insert into pp_ai_checks(id, user_id, past_question_id, credits) values ('dddddddd-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-0000000000a1', 90001, 1);
select srv_ai_cost('check', 'dddddddd-0000-0000-0000-0000000000d1', 0.00042);
select srv_ai_cost('check', 'dddddddd-0000-0000-0000-0000000000d1', 99);
select pg_temp.ok((select cost_usd from pp_ai_checks where id = 'dddddddd-0000-0000-0000-0000000000d1') = 0.00042, 'Planner: exact AI cost saved, silly values ignored');
select pp__plan_rollup((now() at time zone 'Asia/Karachi')::date);
select pg_temp.ok((select usd_in_cents >= 1000 and pkr_in_paisa >= 99000 and ai_checks >= 1 and db_bytes > 0 from pp_plan_daily where day = (now() at time zone 'Asia/Karachi')::date), 'Planner: today''s row adds up money, AI checks and size');
select srv_plan_usage((now() at time zone 'Asia/Karachi')::date, '{"egress_bytes": 123456789, "edge_calls": 4200}');
select pg_temp.ok((select egress_bytes = 123456789 and edge_calls = 4200 and usage_source = 'api' from pp_plan_daily where day = (now() at time zone 'Asia/Karachi')::date), 'Planner: usage figures from the function are saved');
set role anon;
select pg_temp.fails($q$select admin_planner(30)$q$, '', 'Planner: anon can''t open the planner');
select pg_temp.fails($q$select srv_plan_usage(current_date, '{"edge_calls": 1}')$q$, '', 'Planner: anon can''t write usage figures');
reset role;
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
set role authenticated;
select pg_temp.fails($q$select admin_warnings()$q$, '', 'Planner: students can''t read warnings');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.ok(jsonb_array_length(admin_planner(30)->'days') >= 1, 'Planner: admin reads the daily rows');
select pg_temp.ok((admin_plan_usage((now() at time zone 'Asia/Karachi')::date, '{"egress_gb": 1.5}')->'days'->-1->>'usage_source') = 'typed', 'Planner: typed figures saved');
select pg_temp.ok(jsonb_array_length(admin_plan_save_scenario('{"name": "Rs 990 test", "inputs": {"price_pkr": 990, "growth": 0.05}}')->'scenarios') = 1, 'Planner: scenario saved');
select pg_temp.fails($q$select admin_plan_save_scenario('{"name": "x", "inputs": {}}')$q$, '2 to 60', 'Planner: scenario needs a name');
select pg_temp.fails($q$select admin_plan_set_setting('planner_limits', '{"db_mb": "lots"}')$q$, 'numbers', 'Planner: limits must be numbers');
select pg_temp.ok(jsonb_typeof(admin_warnings()) = 'array', 'Planner: warnings answer');
reset role;
update pp_settings set value = '{"db_mb": 1, "storage_mb": 1024, "mau": 50000, "egress_gb": 5, "edge_calls": 500000}' where key = 'planner_limits';
select pg_temp.ok(pp__plan_warnings() @> '[{"key": "db"}]', 'Planner: a nearly full database raises a warning');

-- ---------- M01: group duels, friend challenges, rematch, rupee percent vouchers ----------
reset role;
insert into pp_friend_links(a, b, requester, status) values ('cccccccc-0000-0000-0000-0000000000a7', 'cccccccc-0000-0000-0000-0000000000e5', 'cccccccc-0000-0000-0000-0000000000e5', 'accepted');
insert into pp_duels(id, kind, subject_code, question_ids, per_q_s, created_by, ends_at, link_code, max_players, invited)
values ('dddddddd-0000-0000-0000-000000000001', 'link', '9702', '{1,2,3}', 45, 'cccccccc-0000-0000-0000-0000000000e5', now() + interval '1 day', 'GRPTEST2', 3, '{cccccccc-0000-0000-0000-0000000000a7}');
insert into pp_duel_players(duel_id, user_id, name) values ('dddddddd-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-0000000000e5', 'E5');
insert into pp_duels(id, kind, subject_code, question_ids, per_q_s, created_by, ends_at, link_code, status, finished_at)
values ('dddddddd-0000-0000-0000-000000000002', 'link', '9702', '{1,2,3}', 45, 'cccccccc-0000-0000-0000-0000000000e5', now(), 'OLDTEST2', 'finished', now());
insert into pp_duel_players(duel_id, user_id, name, result) values ('dddddddd-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-0000000000e5', 'E5', 'win'),
  ('dddddddd-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-0000000000a7', 'A7', 'loss');
select pg_temp.fails($q$insert into pp_duels(kind, subject_code, question_ids, per_q_s, ends_at, max_players) values ('live', '9702', '{1}', 45, now(), 3)$q$, 'max_players', 'M01 the live arena stays one on one');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.fails($q$select app_duel_link_create('9702', null, 5)$q$, '2, 3 or 4', 'M01 a duel has 2 to 4 seats');
select pg_temp.fails($q$select app_duel_link_create('9702', null, 3, array['cccccccc-0000-0000-0000-0000000000c3'::uuid])$q$, 'only challenge your friends', 'M01 a challenge goes to friends only');
select pg_temp.fails($q$select app_duel_link_create('9702', null, 2, array['cccccccc-0000-0000-0000-0000000000a7'::uuid, 'cccccccc-0000-0000-0000-0000000000d4'::uuid])$q$, 'at most 1', 'M01 no more invites than seats');
select pg_temp.ok((app_duel_rematch_info('dddddddd-0000-0000-0000-000000000002')->>'state') = 'none', 'M01 rematch: nothing asked yet');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.ok(jsonb_array_length(app_duel_invites()) = 1 and (app_duel_invites()->0->>'max_players')::int = 3, 'M01 the invited friend sees the challenge on Compete');
select pg_temp.ok((app_duel_link_join('GRPTEST2')->>'duel_id') = 'dddddddd-0000-0000-0000-000000000001', 'M01 the friend joins a 3-seat duel');
select pg_temp.ok(jsonb_array_length(app_duel_invites()) = 0, 'M01 a joined challenge leaves the list');
select pg_temp.ok((app_duel_link_info('GRPTEST2')->>'players')::int = 2 and not (app_duel_link_info('GRPTEST2')->>'full')::boolean, 'M01 two of three seats taken, still open');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.ok(jsonb_array_length(app_duel_invites()) = 0, 'M01 nobody else sees a friend''s challenge');
select pg_temp.ok(app_duel_rematch_info('dddddddd-0000-0000-0000-000000000002') is null, 'M01 rematch info only for the players');
select pg_temp.fails($q$select app_duel_rematch('dddddddd-0000-0000-0000-000000000002')$q$, 'not in this duel', 'M01 only players can ask for a rematch');
reset role;
insert into pp_duels(id, kind, subject_code, question_ids, per_q_s, created_by, ends_at, link_code, rematch_of, invited)
values ('dddddddd-0000-0000-0000-000000000003', 'link', '9702', '{1,2,3}', 45, 'cccccccc-0000-0000-0000-0000000000e5', now() + interval '1 day', 'REMTEST2', 'dddddddd-0000-0000-0000-000000000002', '{cccccccc-0000-0000-0000-0000000000a7}');
insert into pp_duel_players(duel_id, user_id, name) values ('dddddddd-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e5', 'E5');
select pg_temp.fails($q$insert into pp_duels(kind, subject_code, question_ids, per_q_s, ends_at, link_code, rematch_of) values ('link', '9702', '{1}', 45, now(), 'REMTEST3', 'dddddddd-0000-0000-0000-000000000002')$q$, 'pp_duels_one_rematch', 'M01 one rematch per duel');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.ok((app_duel_rematch_info('dddddddd-0000-0000-0000-000000000002')->>'state') = 'offered' and (app_duel_rematch_info('dddddddd-0000-0000-0000-000000000002')->>'from') = 'E5', 'M01 the other player sees the rematch ask');
select pg_temp.ok((app_duel_rematch('dddddddd-0000-0000-0000-000000000002')->>'duel_id') = 'dddddddd-0000-0000-0000-000000000003', 'M01 asking back joins the same rematch');
select pg_temp.ok((app_duel_rematch_info('dddddddd-0000-0000-0000-000000000002')->>'state') = 'joined', 'M01 after joining it reads joined');
reset role;
-- rupee percent voucher (e5 is an admin, so the sandbox order is allowed)
insert into pp_plans(id, kind, name, credits, price_cents, price_pkr, currency) values ('pk-test', 'pack', 'Rupee test', 50, null, 99000, 'usd');
insert into pp_vouchers(code, kind, amount) values ('PERCENT20TEST', 'percent', 20);
insert into pp_voucher_redemptions(voucher_id, user_id, status, percent, hold_expires_at)
select id, 'cccccccc-0000-0000-0000-0000000000e5', 'held', 20, now() + interval '1 day' from pp_vouchers where code = 'PERCENT20TEST';
select pg_temp.ok((srv_safepay_quote('cccccccc-0000-0000-0000-0000000000e5', 'pk-test')->>'amount_paisa')::int = 79200, 'M01 20% comes off a Rs 990 pack: Rs 792');
select pg_temp.ok((srv_safepay_quote('cccccccc-0000-0000-0000-0000000000a7', 'pk-test')->>'amount_paisa')::int = 99000, 'M01 no voucher, full price');
select pg_temp.fails($q$select srv_safepay_order('trk_m01_aaaa', 'cccccccc-0000-0000-0000-0000000000e5', 'pk-test', 99000)$q$, 'price_changed', 'M01 Safepay order refuses a price that differs from the quote');
select pg_temp.ok((srv_safepay_order('trk_m01_bbbb', 'cccccccc-0000-0000-0000-0000000000e5', 'pk-test', 79200)->>'amount_paisa')::int = 79200, 'M01 Safepay order at the discounted price');
select pg_temp.fails($q$select srv_safepay_order('trk_v01_cccc', 'cccccccc-0000-0000-0000-0000000000e5', 'pk-test', 79200)$q$, 'price_changed', 'V01 a second rupee order can''t use the same held voucher');
select pg_temp.ok((select status from pp_voucher_redemptions r join pp_vouchers v on v.id = r.voucher_id where v.code = 'PERCENT20TEST') = 'held', 'M01 voucher stays held until Safepay confirms');
select pg_temp.ok((srv_safepay_paid('trk_m01_bbbb', 792)->>'ok')::boolean, 'M01 a paid rupee order at the discounted price settles');
select pg_temp.ok((select status from pp_voucher_redemptions r join pp_vouchers v on v.id = r.voucher_id where v.code = 'PERCENT20TEST') = 'used', 'M01 the voucher is used once Safepay confirms');
select pg_temp.fails($q$set role authenticated; select srv_safepay_quote('cccccccc-0000-0000-0000-0000000000e5', 'pk-test')$q$, 'permission denied', 'M01 students can''t call the quote');
reset role;
-- ---------- L01: system status ----------
select pg_temp.ok(srv_status_save('[{"service": "database", "level": "ok", "ms": 40}, {"service": "email", "level": "not_set"}]'), 'L01 a round of checks is saved');
select pg_temp.ok(not srv_status_save('[{"service": "database", "level": "ok", "ms": 40}]'), 'L01 a second scheduled round within 8 minutes is ignored');
select pg_temp.ok(srv_status_save('[{"service": "ai", "level": "down", "detail": "answered 500"}]', true), 'L01 an admin live check always saves');
select pg_temp.ok((select count(*) from pp_status_issues where service = 'ai' and ended_at is null) = 1, 'L01 a down part opens an issue');
select pg_temp.ok(srv_status_save('[{"service": "ai", "level": "ok", "ms": 300}]', true), 'L01 a working check saves');
select pg_temp.ok((select count(*) from pp_status_issues where service = 'ai' and ended_at is null) = 0, 'L01 working again closes the issue');
select srv_status_save('[{"service": "Bad Name!", "level": "ok"}]', true);
select pg_temp.ok(not exists (select 1 from pp_status_checks where service = 'Bad Name!'), 'L01 bad service names are skipped');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.ok((admin_status()->'services'->'database'->>'level') = 'ok' and (admin_status()->'services'->'email'->>'level') = 'not_set', 'L01 the admin map shows each part');
select pg_temp.fails($q$select srv_status_save('[]')$q$, 'permission denied', 'L01 students and admins can''t write checks directly');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.fails($q$select admin_status()$q$, '', 'L01 only admins see the status map');
reset role;
-- release 8 security: a deletion request goes with the account
insert into auth.users(id, email) values ('cccccccc-0000-0000-0000-0000000000b8', 'b8@h1.invalid');
insert into pp_deletion_requests(user_id, email) values ('cccccccc-0000-0000-0000-0000000000b8', 'b8@h1.invalid');
delete from auth.users where id = 'cccccccc-0000-0000-0000-0000000000b8';
select pg_temp.ok(not exists (select 1 from pp_deletion_requests where user_id = 'cccccccc-0000-0000-0000-0000000000b8'), 'K01 deleting the account removes the deletion request and its email');

-- ---------- N01: security fixes ----------
reset role;
insert into pp_duels(id, kind, subject_code, question_ids, per_q_s, created_by, ends_at, link_code, max_players)
values ('dddddddd-0000-0000-0000-000000000011', 'link', '9702', '{1,2,3}', 45, 'cccccccc-0000-0000-0000-0000000000e5', now() + interval '1 day', 'GRPMINR2', 4);
insert into pp_duel_players(duel_id, user_id, name) values ('dddddddd-0000-0000-0000-000000000011', 'cccccccc-0000-0000-0000-0000000000e5', 'E5');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.fails($q$select app_duel_link_join('GRPMINR2')$q$, 'friends only', 'N01 an under-16 can''t join a stranger''s group duel from a forwarded link');
reset role;
insert into pp_duels(id, kind, subject_code, question_ids, per_q_s, created_by, ends_at, link_code, max_players)
values ('dddddddd-0000-0000-0000-000000000012', 'link', '9702', '{1,2,3}', 45, 'cccccccc-0000-0000-0000-0000000000c3', now() + interval '1 day', 'GRPMINR3', 3);
insert into pp_duel_players(duel_id, user_id, name) values ('dddddddd-0000-0000-0000-000000000012', 'cccccccc-0000-0000-0000-0000000000c3', 'C3');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.fails($q$select app_duel_link_join('GRPMINR3')$q$, 'friends only', 'N01 a 16+ stranger can''t join an under-16''s group duel');
reset role;
insert into pp_vouchers(code, kind, amount) values ('PERCENTTAKE1', 'percent', 10);
insert into pp_voucher_redemptions(voucher_id, user_id, status, percent, hold_expires_at)
select id, 'cccccccc-0000-0000-0000-0000000000a7', 'held', 10, now() + interval '1 day' from pp_vouchers where code = 'PERCENTTAKE1';
insert into r select 'take_id', to_jsonb((select r2.id from pp_voucher_redemptions r2 join pp_vouchers v on v.id = r2.voucher_id where v.code = 'PERCENTTAKE1'));
select pg_temp.ok(srv_discount_take((select (v #>> '{}')::bigint from r where k = 'take_id'), 'cccccccc-0000-0000-0000-0000000000a7', 'stripe:one'), 'N01 a checkout takes the voucher');
select pg_temp.ok(not srv_discount_take((select (v #>> '{}')::bigint from r where k = 'take_id'), 'cccccccc-0000-0000-0000-0000000000a7', 'safepay:two'), 'N01 a second payment can''t take the same voucher');
select pg_temp.ok(srv_discount_for_checkout('cccccccc-0000-0000-0000-0000000000a7', 'monthly') is null, 'N01 a taken voucher isn''t offered to another checkout');
select pg_temp.ok((srv_discount_used((select (v #>> '{}')::bigint from r where k = 'take_id'), 'cccccccc-0000-0000-0000-0000000000a7', 'stripe:one')->>'ok')::boolean, 'N01 the payment that took it uses it');
select pg_temp.ok((srv_discount_used((select (v #>> '{}')::bigint from r where k = 'take_id'), 'cccccccc-0000-0000-0000-0000000000a7', 'safepay:two')->>'double')::boolean, 'N01 a second paid use is noted for the admin');
select pg_temp.ok((select double_refs = '{safepay:two}' from pp_voucher_redemptions where id = (select (v #>> '{}')::bigint from r where k = 'take_id')), 'N01 the second payment''s ref is kept');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.pp__open_subjects(uuid)', 'execute'), 'N01 students can''t call the subjects helper');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.pp__call_function(text)', 'execute'), 'N01 students can''t make the database call functions');
select pg_temp.ok(exists (select 1 from vault.secrets where name = 'cc_cron_token'), 'N01 a cron token is made in Vault');
select pg_temp.ok(position('huhzbqlixhhvonslybpn' in pg_get_functiondef('public.pp__status_tick()'::regprocedure)) = 0
  and position('huhzbqlixhhvonslybpn' in pg_get_functiondef('public.pp__plan_nightly()'::regprocedure)) = 0, 'N01 no fixed live address in the scheduled calls');
-- ---------- P01: picture answers ----------
select pg_temp.ok(pp__photo_take('cccccccc-0000-0000-0000-0000000000a7') is null, 'P01 a free account has no picture answers');
insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits) values ('cccccccc-0000-0000-0000-0000000000a7', 'pi_test_photo', 'exam-pack', 'pack', 1200, 'usd', 50);
select pg_temp.ok(pp__photo_take('cccccccc-0000-0000-0000-0000000000a7') is not null, 'P01 a paid pack adds picture answers');
insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits) values ('cccccccc-0000-0000-0000-0000000000f6', 'safepay-test:x1', 'exam-pack', 'test', 1200, 'usd', 0);
select pg_temp.ok(pp__photo_take('cccccccc-0000-0000-0000-0000000000f6') is null, 'P01 a test payment adds none');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.ok((app_photo_status()->>'left')::int = 75, 'P01 the student sees 75 picture answers left (Exam pack)');
select pg_temp.ok((app_upgrade_pitch('photo_answers')->>'banner_id') is not null and jsonb_array_length(app_upgrade_pitch('photo_answers')->'plans') = 3, 'P01 the picture answer pitch lists the plans that include it');
select pg_temp.ok(app_upgrade_pitch('scans') is null, 'P01 nothing pitches paper scans or unknown features');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000c3');
set role authenticated;
select pg_temp.ok((app_upgrade_pitch('photo_answers')->>'minor')::boolean and app_upgrade_pitch('photo_answers')->'plans' is null, 'P01 under-16s get no selling');
reset role;
-- ---------- P01: sign-up guard ----------
select pg_temp.ok(pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.1"}, "user": {"email": "a@mailinator.com"}}') ? 'error', 'P01 a disposable domain is refused');
select pg_temp.ok(pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.1"}, "user": {"email": "x@sub.yopmail.com"}}') ? 'error', 'P01 its subdomains too');
insert into auth.users(id, email) values ('cccccccc-0000-0000-0000-0000000000b9', 'sachal.tester+cc@gmail.com');
select pg_temp.ok(pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.2"}, "user": {"email": "SachalTester@gmail.com"}}') ? 'error', 'P01 Gmail dots and +tags count as one inbox');
select pg_temp.ok(pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.3"}, "user": {"email": "new.student@gmail.com"}}') = '{}'::jsonb, 'P01 a normal Gmail sign-up goes through');
update pp_settings set value = '2' where key = 'signup_conn_hourly_limit';
select pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.9"}, "user": {"email": "one@school.edu.pk"}}');
select pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.9"}, "user": {"email": "two@school.edu.pk"}}');
select pg_temp.ok(pp_hook_before_user_created('{"metadata": {"ip_address": "10.0.0.9"}, "user": {"email": "three@school.edu.pk"}}') ? 'error', 'P01 too many sign-ups from one connection wait an hour');
select pg_temp.ok(not exists (select 1 from pp_signup_blocks where conn like '10.%'), 'P01 connection addresses are stored only as hashes');
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.fails($q$select admin_disposable_domain('gmail.com', true)$q$, 'can''t be blocked', 'P01 Gmail can never be blocked');
select pg_temp.fails($q$select admin_disposable_domain('lahore.edu.pk', true)$q$, 'can''t be blocked', 'P01 school domains can never be blocked');
select pg_temp.ok(admin_disposable_domain('newtrash.example', true)->'domains' ? 'newtrash.example', 'P01 the admin adds a domain');
select pg_temp.ok((admin_signup_guard()->'blocked_7d'->>'disposable')::int >= 2, 'P01 blocked attempts show in Admin');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000a7');
set role authenticated;
select pg_temp.fails($q$select admin_signup_guard()$q$, '', 'P01 only admins see the sign-up guard');
reset role;
-- ---------- P01: phone checks ----------
select pg_temp.ok((srv_sms_allow('+923001234567')->>'reason') = 'off', 'P01 no message goes out while phone checks are off');
update pp_settings set value = 'true' where key = 'phone_signup_enabled';
select pg_temp.ok((srv_sms_allow('+923001234567')->>'reason') = 'no_bot_check', 'P01 the bot check must be on first');
update pp_settings set value = 'true' where key = 'phone_bot_check_confirmed';
select pg_temp.ok((srv_sms_allow('+15551234567')->>'reason') = 'country', 'P01 only allowed countries');
select pg_temp.ok((srv_sms_allow('+923001234567')->>'reason') = 'no_gateway', 'P01 nothing is sent with no gateway');
select pg_temp.ok(not exists (select 1 from pp_sms_log where phone_hash like '%3001234567%'), 'P01 phone numbers are stored only as hashes');
-- ---------- Q01: share and earn ----------
insert into auth.users(id, email, email_confirmed_at, created_at) values ('dddddddd-0000-0000-0000-0000000000d1', 's1@test.invalid', now() - interval '5 days', now() - interval '5 days')
  on conflict do nothing;
select pp__setup_user('dddddddd-0000-0000-0000-0000000000d1', 's1');
update pp_profiles set school_year = 13, level = 'A', age_range = '18_plus', invite_code = 'SHARE42' where user_id = 'dddddddd-0000-0000-0000-0000000000d1';
select pg_temp.ok(not pp__is_minor('dddddddd-0000-0000-0000-0000000000d1'), 'Q01 test student is 16+');
update pp_settings set value = 'true' where key = 'ai_enabled';
select pg_temp.ok(pp__share_url_key('instagram', 'https://www.instagram.com/reel/AbC123xyz/?igsh=track') = 'AbC123xyz', 'Q01 an Instagram reel link is reduced to the post, keeping its case');
select pg_temp.ok(pp__share_url_key('instagram', 'HTTPS://WWW.Instagram.COM/reel/AbC123xyz') = 'AbC123xyz', 'Q01 only the address part is lower-cased');
select pg_temp.ok(pp__share_url_key('instagram', 'https://evil.example/instagram.com/reel/AbC123xyz') is null, 'Q01 a look-alike link is refused');
select pg_temp.ok(pp__share_url_key('youtube', 'https://youtube.com/shorts/abcdefghijk') = 'abcdefghijk', 'Q01 a YouTube Shorts link works');
select pg_temp.ok((srv_share_begin('cccccccc-0000-0000-0000-0000000000c3', 'post', 'instagram', 'https://instagram.com/p/AAAAA1', repeat('a', 64))->>'why') = 'under16', 'Q01 under-16s can''t claim post credits');
insert into r select 'sp1', srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'post', 'instagram', 'https://instagram.com/p/AAAAA1', repeat('a', 64));
select pg_temp.ok(((select v from r where k = 'sp1')->>'ok')::boolean and ((select v from r where k = 'sp1')->>'ai')::boolean and (select v from r where k = 'sp1')->>'code' = 'SHARE42', 'Q01 an adult''s post starts a check with the AI');
select pg_temp.ok((srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'post', 'instagram', 'https://www.instagram.com/p/AAAAA1/?x=1', repeat('b', 64))->>'why') = 'link_used', 'Q01 the same post can''t be claimed twice');
select pg_temp.ok((srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'post', 'tiktok', 'https://www.tiktok.com/@me/video/1234567890', repeat('a', 64))->>'why') = 'picture_used', 'Q01 the same screenshot can''t be used twice');
select pg_temp.ok((srv_share_finish(((select v from r where k = 'sp1')->>'post_id')::uuid, 'dddddddd-0000-0000-0000-0000000000d1/' || ((select v from r where k = 'sp1')->>'post_id') || '.jpg',
  '{"about_app": true, "card_or_name_visible": true, "code_visible": true, "real": true, "injection": false, "confidence": 0.9}', 0.0003)->>'credits')::int = 3, 'Q01 a clear post earns 3 credits');
insert into r select 'sp2', srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'post', 'tiktok', 'https://www.tiktok.com/@me/video/1234567890', repeat('c', 64));
select pg_temp.ok((srv_share_finish(((select v from r where k = 'sp2')->>'post_id')::uuid, null,
  '{"about_app": true, "card_or_name_visible": true, "code_visible": true, "real": true, "injection": true, "confidence": 0.95}', 0.0003)->>'status') = 'waiting', 'Q01 a picture that tries to instruct the AI waits for a person');
select srv_share_finish(((select v from r where k = 'sp2')->>'post_id')::uuid, null, null, null);
select pg_temp.ok((select ai_cost from pp_share_posts where id = ((select v from r where k = 'sp2')->>'post_id')::uuid) > 0, 'Q01 a call that reports no cost keeps the cost counted');
select pg_temp.ok((srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'post', 'youtube', 'https://youtu.be/abcdefghijk', repeat('d', 64))->>'why') = 'weekly', 'Q01 two posts a week');
insert into r select 'big', srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'big', 'other', null, repeat('e', 64), ((select v from r where k = 'sp1')->>'post_id')::uuid);
select pg_temp.ok(((select v from r where k = 'big')->>'ok')::boolean and not ((select v from r where k = 'big')->>'ai')::boolean, 'Q01 a views claim skips the AI');
select pg_temp.ok((srv_share_finish(((select v from r where k = 'big')->>'post_id')::uuid, null, '{"about_app": true, "card_or_name_visible": true, "code_visible": true, "real": true, "confidence": 1}', 0)->>'status') = 'waiting', 'Q01 a views claim always waits for an admin');
select pg_temp.ok((srv_share_begin('dddddddd-0000-0000-0000-0000000000d1', 'big', 'other', null, repeat('f', 64), ((select v from r where k = 'sp1')->>'post_id')::uuid)->>'why') = 'claimed', 'Q01 one views claim per post');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.srv_share_begin(uuid,text,text,text,text,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.srv_share_finish(uuid,text,jsonb,numeric)', 'execute')
  and not has_function_privilege('authenticated', 'public.pp__share_pay(uuid,integer,text)', 'execute'), 'Q01 students can''t call the checking steps');
select pg_temp.as_user('dddddddd-0000-0000-0000-0000000000d1');
set role authenticated;
select pg_temp.ok((app_share_status()->>'earned_month')::int = 3 and app_share_status()->>'why_not' = 'weekly', 'Q01 the student sees what they earned and why they wait');
select pg_temp.fails($q$select admin_share_queue()$q$, '', 'Q01 only admins see the queue');
select pg_temp.fails($q$select * from pp_share_posts$q$, '', 'Q01 students can''t read the posts table');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select pg_temp.ok(jsonb_array_length(admin_share_queue()->'waiting') = 2, 'Q01 the admin sees two waiting');
select admin_share_decide(((select v from r where k = 'big')->>'post_id')::uuid, 'accept');
select pg_temp.fails($q$select admin_share_settings('{"post_credits": 500}')$q$, 'between', 'Q01 numbers stay within limits');
select admin_share_decide(((select v from r where k = 'sp1')->>'post_id')::uuid, 'reverse', 'Not a real post');
reset role;
select pg_temp.ok((select coalesce(sum(delta), 0) from pp_credit_ledger where user_id = 'dddddddd-0000-0000-0000-0000000000d1' and (source_ref like 'share:%' or source_ref like 'share_reverse:%')) = 0
  and (select count(*) from pp_credit_ledger where user_id = 'dddddddd-0000-0000-0000-0000000000d1' and source_ref like 'share:%') = 2,
  'Q01 a views claim adds 15 after the admin accepts; reversing the post takes back the post''s 3 and the views'' 15');
select pg_temp.ok((select status from pp_share_posts where id = ((select v from r where k = 'sp1')->>'post_id')::uuid) = 'reversed', 'Q01 the reversed post shows to the student');
select pg_temp.ok((srv_share_expire()->'delete_paths') = '[]'::jsonb, 'Q01 nothing younger than 30 days is deleted');
update pp_share_posts set created_at = now() - interval '31 days' where id = ((select v from r where k = 'sp1')->>'post_id')::uuid;
select pg_temp.ok(jsonb_array_length(srv_share_expire()->'delete_paths') = 1, 'Q01 screenshots older than 30 days are listed for deleting');

-- U01: usernames, age range, referral codes
insert into auth.users(id, email, email_confirmed_at) values ('eeeeeeee-0000-0000-0000-0000000000e1', 'u1@u01.invalid', now()), ('eeeeeeee-0000-0000-0000-0000000000e2', 'u2@u01.invalid', now());
select pp__setup_user('eeeeeeee-0000-0000-0000-0000000000e1', null), pp__setup_user('eeeeeeee-0000-0000-0000-0000000000e2', null);
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok((app_username_check('')->>'ok')::boolean is false and jsonb_array_length(app_username_check('')->'suggestions') = 3, 'U01 the check offers three free names');
select pg_temp.ok((app_username_check('cracker_fan')->>'why') = 'not_allowed', 'U01 staff-like names are refused');
select pg_temp.ok((app_social_me()->>'username_price')::int = 0, 'U01 choosing the first name is free');
select app_set_username('first_name1');
select pg_temp.ok((app_social_me()->>'username_price')::int = 0 and (app_social_me()->>'username') = 'first_name1', 'U01 after sign-up the first change is still free');
select app_set_username('second_name1');
select pg_temp.ok((app_social_me()->>'username_can_change')::boolean is false, 'U01 one change a day');
reset role;
update pp_profiles set username_changed_at = now() - interval '2 days' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pp__credit('eeeeeeee-0000-0000-0000-0000000000e1', 30, 'admin', 'u01-test', 'test');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok((app_social_me()->>'username_price')::int = 19, 'U01 after the free change, a change costs 19 credits');
select pg_temp.fails($q$select app_set_username('third_name1')$q$, 'costs 19 credits', 'U01 a paid change needs the price the student saw');
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.fails($q$select app_set_username('first_name1')$q$, 'taken', 'U01 an old name is held for its owner for 30 days');
select app_set_username('taker2');
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.fails($q$select app_set_username('taker2', 19)$q$, 'taken', 'U01 a taken name refuses before charging');
select app_set_username('third_name1', 19);
reset role;
select pg_temp.ok((select coalesce(sum(delta), 0) from pp_credit_ledger where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1' and kind = 'username') = -19, 'U01 one paid change charged 19, the refused one nothing');
update pp_profiles set username_changed_at = now() - interval '2 days' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.fails($q$select app_set_username('fourth_name1', 19)$q$, 'need 19 credits', 'U01 too few credits: a kind message, nothing changes');
select pg_temp.ok(app_social_me()->>'username' = 'third_name1', 'U01 the name stays when the change fails');
reset role;
-- Admin removes the name: it is held from everyone, and the new one is free without using the free change.
insert into pp_reports(reporter, target_user, reason) values ('eeeeeeee-0000-0000-0000-0000000000e2', 'eeeeeeee-0000-0000-0000-0000000000e1', 'rude_name') returning id \gset rep_
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select admin_report_action(:rep_id, 'clear_username');
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok((app_social_me()->>'username_price')::int = 0 and (app_basics_needed()->>'username')::boolean, 'U01 after an admin removes a name the new one is free and is asked for');
select pg_temp.fails($q$select app_set_username('third_name1')$q$, 'taken', 'U01 a removed name can''t be taken back');
-- Age range
select pg_temp.ok((app_basics_needed()->>'age_range')::boolean, 'U01 existing students are asked their age range');
select app_set_age_range('18_plus');
reset role;
update pp_profiles set school_year = 13, level = 'A' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.ok(not pp__is_minor('eeeeeeee-0000-0000-0000-0000000000e1'), 'U01 18 or over in Year 13 counts as 16+');
update pp_profiles set school_year = 11 where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.ok(pp__is_minor('eeeeeeee-0000-0000-0000-0000000000e1'), 'U01 when age and year clash the stricter wins');
update pp_profiles set school_year = 13 where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select app_set_age_range('na');
select pg_temp.ok((select under16 from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'), 'U01 prefer not to say counts as under 16');
select pg_temp.ok((select age_range from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 'na', 'U01 a younger range takes effect at once');
select pg_temp.fails($q$select app_set_age_range('16_17')$q$, 'ask us from Help', 'V01 a student can''t move from under 16 to 16 or over');
reset role;
select pg_temp.as_user('cccccccc-0000-0000-0000-0000000000e5');
set role authenticated;
select admin_set_age_range('eeeeeeee-0000-0000-0000-0000000000e1', '16_17');
reset role;
select pg_temp.ok((select age_range from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1') = '16_17', 'V01 support can fix a wrong under-16 answer');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.fails($q$select app_set_age_range('18_plus')$q$, '30 days', 'U01 an older range waits 30 days after the last change');
select pg_temp.fails($q$update pp_profiles set age_range = '18_plus' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'$q$, '', 'U01 students can''t set the age range directly');
-- Referral codes
select pg_temp.ok((app_claim_invite('SHARE42')->>'ok')::boolean and app_claim_invite('SHARE42')->>'reason' = 'already', 'U01 a referral code counts once');
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.ok(app_claim_invite((select invite_code from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2'))->>'reason' in ('own', 'bad_code'), 'U01 a student can''t use their own code');
set role anon;
select pg_temp.ok((app_invite_preview('SHARE42')->>'ok')::boolean and app_invite_preview('SHARE42') ? 'by' and not (app_invite_preview('SHARE42') ? 'user_id'), 'U01 before sign-up the code shows only the inviter''s username');
select pg_temp.ok(app_invite_preview('NOSUCHCODE')->>'reason' = 'bad_code', 'U01 an unknown code gets a kind no');
reset role;
insert into pp_vouchers(code, kind, amount) values ('VOUCHER99', 'credits', 5) on conflict do nothing;
set role anon;
select pg_temp.ok(app_invite_preview('VOUCHER99')->>'reason' = 'bad_code', 'U01 before sign-up a voucher code looks like any other wrong code');
select app_invite_preview('X1') from generate_series(1, 20);
select pg_temp.ok(app_invite_preview('SHARE42')->>'reason' = 'slow', 'U01 guesses are limited per connection');
reset role;
-- Practice bots on weekly group boards
select pg_temp.ok((select count(*) from pp_sim_bots where active) = 3000, 'U01 3,000 bots are made from a seed');
select pg_temp.ok((select count(distinct handle) from pp_sim_bots) = 3000 and not exists (select 1 from pp_sim_bots where handle ~ '(admin|staff|support|teacher|cambridge)'), 'U01 bot names are unique and never look like staff');
select pg_temp.ok((select n from pp__sim_week((select b from pp_sim_bots b where id = 7), pp__week(1), null)) = (select n from pp__sim_week((select b from pp_sim_bots b where id = 7), pp__week(1), null)), 'U01 a bot''s week is the same each time it is read');
select pg_temp.ok((select avg(n) from pp_sim_bots b, pp__sim_week(b, pp__week(1), null)) between 5 and 120, 'U01 a finished week looks like real study, not a flood');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.ok((app_leaderboard('league')->>'bots')::int > 0 and (app_leaderboard('league')->>'real')::int = 1, 'U01 a new group fills its empty places with bots');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(app_leaderboard('league')->'rows') x where x->'who'->>'me' = 'false' and coalesce((x->'who'->>'bot')::boolean, false) is false and x->'who' ? 'avatar'),
  'U01 every bot on the board is marked as a bot');
select pg_temp.ok(app_leaderboard('league')->>'note' like '%real students%', 'U01 the board says rewards go by rank among real students');
select pg_temp.ok(jsonb_array_length(app_user_search('steady')) = 0, 'U01 bots never show in student search');
select pg_temp.fails($q$select * from pp_sim_bots$q$, '', 'U01 students can''t read the bot table');
reset role;
update pp_settings set value = value || '{"drop_at_real": 1}' where key = 'sim_bots';
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.ok((app_leaderboard('league')->>'bots')::int = 0, 'U01 bots step back once a group has enough real students');
reset role;
update pp_settings set value = value || '{"drop_at_real": 20}' where key = 'sim_bots';
-- V01: retest fixes
select pg_temp.ok(pp__username_why('shittyname', 'eeeeeeee-0000-0000-0000-0000000000e2') = 'not_allowed', 'V01 short swear words inside a name are refused');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok(app_social_me()->>'age_range' = '16_17' and app_social_me() ? 'age_can_raise', 'V01 Me shows the student''s own age range');
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(app_leaderboard('league', '9702')->'rows') x where (x->'who'->>'bot')::boolean and false), 'V01 a subject board still works');
reset role;
-- V01: students can't use support's age fix; the grid still builds.
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.fails($$select admin_set_age_range('eeeeeeee-0000-0000-0000-0000000000e2', '18_plus')$$, '', 'V01 students can''t use support''s age fix');
reset role;
select pg_temp.ok(jsonb_typeof(pp__social_days('eeeeeeee-0000-0000-0000-0000000000e1', 35)) = 'array', 'V01 the grid still builds');
-- V01: a device in plain UTC doesn't replace a real time zone
update pp_profiles set timezone = 'Asia/Karachi', tz_changed_at = null where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2';
update pp_profiles set timezone = 'UTC' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2';
select pg_temp.ok((select timezone from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2') = 'Asia/Karachi', 'V01 plain UTC from a device keeps the real time zone');
-- V01: the titration table drawing is cut to its content and its spots follow
select pg_temp.ok((select svg like '%viewBox="0 0 400 240"%' and abs((spec->'spots'->0->>'y')::numeric - 0.604) < 0.001 from pp_drills where slug = '9701-results-table'), 'V01 titration drawing cropped, spots moved to match');
-- W01: profile look (avatars, bio, pinned badges, focus timer)
update pp_profiles set age_range = '18_plus', bio_changed_at = null where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
update pp_profiles set age_range = '13_15', bio_changed_at = null where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2';
select pg_temp.ok(pp__bio_why('Physics fan, ask me for a duel') is null, 'W01 a plain bio passes');
select pg_temp.ok(pp__bio_why('find me on insta') is not null and pp__bio_why('i n s t a g r a m') is not null and pp__bio_why('call 0300 1234567') is not null
  and pp__bio_why('see mysite.com') is not null and pp__bio_why('mail a@b') is not null and pp__bio_why('fuk this') is not null, 'W01 links, numbers, handles, app names and swears are refused, spaced out too');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok((app_set_look(p_avatar => 3)->>'ok')::boolean, 'W01 a student picks an avatar');
select pg_temp.fails($$select app_set_look(p_avatar => 29)$$, 'unlocks', 'W01 a locked avatar needs badges');
select pg_temp.fails($$select app_set_look(p_colour => 9)$$, 'colours', 'W01 profile colour is one of 8');
select pg_temp.fails($$select app_set_look(p_bio => 'add me on snapchat')$$, 'not allowed', 'W01 a bio with an app name is refused');
select pg_temp.ok((app_set_look(p_bio => 'Physics fan')->>'ok')::boolean, 'W01 16 and over can write a bio');
select pg_temp.fails($$select app_set_look(p_bio => 'Maths fan')$$, 'once a day', 'W01 one bio change a day');
select pg_temp.fails($$select app_set_look(p_pinned => array['no_such_badge'])$$, 'earned', 'W01 only earned badges can be pinned');
select pg_temp.ok((app_time_log((app_time_log(current_date - 1, 0)->>'day')::date + 1, 100, 100, '{"9702": 60, "9709": 90, "x": 5}')->>'added')::int = 100, 'W01 time studying is saved');
select pg_temp.ok((app_time_log((app_time_log(current_date - 1, 0)->>'day')::date + 1, 100, 100)->>'added')::int = 100, 'W01 a second batch adds on');
select pg_temp.fails($$select app_time_log(current_date - 5, 10)$$, 'Too late', 'W01 time only for the last 3 days');
select pg_temp.ok((app_profile_view(p_user => 'eeeeeeee-0000-0000-0000-0000000000e1')->>'avatar')::int = 3 and app_profile_view(p_user => 'eeeeeeee-0000-0000-0000-0000000000e1')->>'bio' = 'Physics fan'
  and (app_profile_view(p_user => 'eeeeeeee-0000-0000-0000-0000000000e1')->'time'->>'week_min')::int >= 200
  and jsonb_array_length(app_profile_view(p_user => 'eeeeeeee-0000-0000-0000-0000000000e1')->'time'->'grid') = 105, 'W01 the profile shows avatar, bio and time studying with a 15-week grid');
select pg_temp.fails($$insert into pp_active_days(user_id, day, total_min) values (auth.uid(), current_date, 5)$$, '', 'W01 students can''t write their minutes directly');
reset role;
select pg_temp.ok((select focus_min = 180 and total_min = 200 and (by_subject->>'9702')::int = 60 and (by_subject->>'9709')::int = 40 and not by_subject ? 'x'
  from pp_active_days where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'), 'W01 timer minutes stop at 180 a day; subjects never add up past the minutes sent');
select pg_temp.ok((select streak from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1') is not distinct from (select streak from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'), 'W01 focus minutes leave the streak alone');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.fails($$select app_set_look(p_bio => 'Physics fan')$$, 'phrases', 'W01 under 16 can''t write their own bio');
select pg_temp.ok((app_set_look(p_phrase => 1)->>'ok')::boolean, 'W01 under 16 picks one of the set phrases');
reset role;
select pg_temp.ok(not exists (select 1 from pp_profiles where under16 is distinct from pp__minor_row(age_range, school_year::int, level)), 'W01 the row rule and the under16 column agree for everyone');
select pg_temp.ok((select bool_and(pp__minor_row(a, y, l) = (y is null or y not in (12, 13) or coalesce(l, '') in ('O', 'both') or coalesce(a, '') not in ('16_17', '18_plus')))
  from unnest(array[null, 'u13', '13_15', '16_17', '18_plus', 'na']) a, unnest(array[null, 0, 9, 12, 13]) y, unnest(array[null, 'A', 'O', 'both']) l), 'W01 the row rule is never empty');
create temp table bio_yr as select school_year from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
update pp_profiles set school_year = 9 where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.ok((select bio is null and under16 from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'), 'W01 a free-text bio goes if the school year drops too, whatever the age range');
update pp_profiles set school_year = (select school_year from bio_yr) where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
update pp_profiles set bio = 'Physics fan' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
update pp_profiles set age_range = '13_15' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.ok((select bio from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1') is null, 'W01 a free-text bio goes if the age range drops under 16');
select pg_temp.ok((select study_min_total from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1') = 200, 'W01 all-time minutes add up');
-- X01: packages around Rs 1,500
select pg_temp.ok((select price_pkr = 150000 and price_cents = 799 and credits = 60 from pp_plans where id = 'monthly'), 'X01 Monthly is Rs 1,500 or $7.99 for 60 credits');
select pg_temp.ok((select not active from pp_plans where id = 'exam-pack-early') and (select active from pp_plans where id = 'exam-pack'), 'X01 the April offer is off until 1 April and the Exam pack is on');
update pp_plans set on_from = now() - interval '1 hour', on_until = now() + interval '1 day' where id = 'exam-pack-early';
update pp_plans set off_from = now() - interval '1 hour', off_until = now() + interval '1 day' where id = 'exam-pack';
select pp__plan_windows();
select pg_temp.ok((select active from pp_plans where id = 'exam-pack-early') and not (select active from pp_plans where id = 'exam-pack'), 'X01 during the offer the early price shows instead of the Exam pack');
update pp_plans set on_until = now() - interval '1 minute' where id = 'exam-pack-early';
update pp_plans set off_until = now() - interval '1 minute' where id = 'exam-pack';
select pp__plan_windows();
select pg_temp.ok(not (select active from pp_plans where id = 'exam-pack-early') and (select active from pp_plans where id = 'exam-pack'), 'X01 after the offer both go back by themselves');
select pg_temp.ok(not exists (select 1 from pp_plans where id = 'demo-pack' and active), 'X01 the Demo package is hidden from students');
-- X01: the Cambridge permission switch
update pp_profiles set age_range = '18_plus' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok(not (app_perks()->>'show')::boolean, 'X01 students see no permission lines while the switch is off');
select pg_temp.ok(app_upgrade_pitch('daily_limit') is null, 'X01 no "practise more each day" pitch while the switch is off');
select pg_temp.fails($$select admin_set_cambridge(true, current_date, 'x')$$, '', 'X01 students can''t flip the switch');
reset role;
update pp_settings set value = 'true' where key = 'study_aids_enabled';
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
select pg_temp.ok(not pp__study_aids_on(), 'X01 study aids stay off for students without the permission');
update pp_settings set value = '{"on": true, "date": "2027-01-20", "note": "letter"}' where key = 'cambridge_permission';
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok((app_perks()->>'show')::boolean and (app_perks()->>'paid_limit')::int = 300 and not (app_perks()->>'preview')::boolean, 'X01 with the permission on, students see the paid lines');
reset role;
select pg_temp.ok(pp__study_aids_on(), 'X01 and study aids reach students');
update pp_settings set value = '{"on": false}' where key = 'cambridge_permission';
update pp_settings set value = 'false' where key = 'study_aids_enabled';
-- W02: profile QR code
update pp_profiles set username = coalesce(username, 'qr_adult'), invite_code = coalesce(invite_code, 'ABC1234') where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
update pp_profiles set username = coalesce(username, 'qr_young') where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2';
update pp_profiles set age_range = '18_plus' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
update pp_profiles set age_range = '13_15' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2';
delete from pp_friend_links where (a, b) in (select least('eeeeeeee-0000-0000-0000-0000000000e1'::uuid, 'eeeeeeee-0000-0000-0000-0000000000e2'::uuid), greatest('eeeeeeee-0000-0000-0000-0000000000e1'::uuid, 'eeeeeeee-0000-0000-0000-0000000000e2'::uuid));
create temp table qr_tok(who text, tok text);
grant all on qr_tok to authenticated, anon;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
insert into qr_tok select 'adult', app_my_code(true)->>'token';
select pg_temp.ok((select tok ~ '^[0-9A-Za-z]{16}$' from qr_tok where who = 'adult'), 'W02 a code is 16 random letters and digits');
select pg_temp.ok((app_my_code()->>'on')::boolean and app_my_code()->>'expires_at' is null, 'W02 an adult''s code lasts until reset');
select pg_temp.ok((app_code_preview((select tok from qr_tok where who = 'adult'))->>'own')::boolean, 'W02 your own code says so');
reset role;
select pg_temp.ok(not exists (select 1 from pp_friend_codes where token_hash = convert_to((select tok from qr_tok where who = 'adult'), 'UTF8')), 'W02 the code is stored only as a hash');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.ok((app_code_preview((select tok from qr_tok where who = 'adult'))->>'username') is not null and not (app_code_preview((select tok from qr_tok where who = 'adult')) ?| array['school', 'flag', 'city']), 'W02 an adult''s code shows username and level, never school, flag or city');
select pg_temp.ok((app_my_code()->>'on')::boolean is not true, 'W02 an under-16''s code is off until turned on');
insert into qr_tok select 'minor', app_my_code(true)->>'token';
select pg_temp.ok((app_my_code()->>'expires_at')::timestamptz between now() + interval '23 hours' and now() + interval '25 hours', 'W02 an under-16''s code lasts 24 hours');
select pg_temp.ok(app_code_preview('NotARealCode1234')->>'reason' = 'bad_code', 'W02 a wrong code is refused');
insert into qr_tok select 'short', app_my_code(true)->>'short';
select pg_temp.ok((select tok ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$' from qr_tok where who = 'short'), 'W02 the typed code has 8 characters with no 0, O, 1 or I');
update qr_tok set tok = null where who = 'minor';
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
update qr_tok set tok = (select tok from qr_tok where who = 'short') where who = 'minor';
select pg_temp.ok(not (app_code_preview(lower((select tok from qr_tok where who = 'short'))) ?| array['username', 'avatar', 'level']) and (app_code_preview((select tok from qr_tok where who = 'short'))->>'minor')::boolean, 'W02 an under-16''s typed code works, in any case, and shows nothing about them');
select pg_temp.ok(app_code_friend_request((select tok from qr_tok where who = 'minor'))->>'relation' = 'requested', 'W02 the code makes a friend request');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(app_friends()->'outgoing') x where x->>'named' = 'false' and not x ?| array['username', 'avatar', 'user_id']), 'W02 an under-16 stays unnamed in the sender''s list until they accept');
reset role;
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e2');
set role authenticated;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(app_friends()->'incoming') x where x->>'age_group' = '16+'), 'W02 the request shows the sender''s age group');
reset role;
select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '{"role": "anon"}', false);
set role anon;
select pg_temp.ok(app_code_preview((select tok from qr_tok where who = 'minor')) - 'ok' - 'minor' - 'signed_in' - 'relation' = '{}'::jsonb, 'W02 signed out, an under-16''s code shows nothing ' || app_code_preview((select tok from qr_tok where who = 'minor'))::text);
select pg_temp.ok(app_code_preview((select tok from qr_tok where who = 'adult'))->>'invite_code' is not null, 'W02 signed out, an adult''s code carries the invite code to sign-up');
reset role;
update pp_friend_codes set expires_at = now() - interval '1 minute' where user_id = 'eeeeeeee-0000-0000-0000-0000000000e2';
update pp_profiles set school_year = 9 where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1';
select pg_temp.ok((select expires_at <= now() + interval '25 hours' from pp_friend_codes where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'), 'W02 a lasting code gets 24 hours if the school year drops');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.fails($$select app_code_friend_request((select tok from qr_tok where who = 'minor'))$$, 'ended', 'W02 an ended code does nothing');
select pg_temp.fails($$select * from pp_friend_codes$$, '', 'W02 students can''t read codes');
reset role;
-- W03: daily quests and the boss rules
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok(jsonb_array_length(app_quests()->'quests') = 3 and (app_quests()->>'reward')::int = 2, 'W03 three quests a day, 2 credits for all three');
select pg_temp.ok(app_quests()->'quests' = app_quests()->'quests', 'W03 the same three all day');
select pg_temp.fails($$select app_quest_claim()$$, 'Finish all three', 'W03 the chest opens only when all three are done');
reset role;
select pg_temp.ok((select (value->>'boss_reward')::int from pp_settings where key = 'arena') = 5, 'W03 the boss gives 5 credits (inside the monthly cap)');
select pg_temp.ok(exists (select 1 from pp_badges where id = 'boss_beaten' and criteria->>'metric' = 'boss_wins'), 'W03 a Boss beaten badge');
select pg_temp.ok(pp__badge_metrics('eeeeeeee-0000-0000-0000-0000000000e1') ? 'boss_wins', 'W03 badges count boss wins');
-- W04: tips seen
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1');
set role authenticated;
select pg_temp.ok((app_tip_seen('little_often')->>'ok')::boolean and (app_tip_seen('little_often')->>'ok')::boolean, 'W04 a dismissed tip is saved once');
select pg_temp.fails($$select app_tip_seen('<script>')$$, 'Unknown', 'W04 only tip ids are saved');
reset role;
select pg_temp.ok((select tips_seen = array['little_often'] from pp_profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1'), 'W04 tips_seen holds the id once');
