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
update pp_profiles set school_year = 12, level = 'A' where user_id in ('cccccccc-0000-0000-0000-0000000000e5', 'cccccccc-0000-0000-0000-0000000000a7');
select pg_temp.ok((select is_searchable from pp_profiles where user_id = 'cccccccc-0000-0000-0000-0000000000e5'), 'B2-H1 moving to Year 12 A Level turns search on (16+ default)');
update pp_profiles set school_year = 10, level = 'O' where user_id in ('cccccccc-0000-0000-0000-0000000000c3', 'cccccccc-0000-0000-0000-0000000000d4', 'cccccccc-0000-0000-0000-0000000000f6');
select pg_temp.ok((select not is_searchable from pp_profiles where user_id = 'cccccccc-0000-0000-0000-0000000000c3'), 'B2-H1 under-16 stays hidden from search by default');
update pp_profiles set school_year = 12, level = 'A' where user_id = 'cccccccc-0000-0000-0000-0000000000d4';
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
select pg_temp.as_user('aaaaaaaa-0000-0000-0000-0000000000a1');
set role authenticated;
select pg_temp.ok(app_question_extras(array[90001])->'90001' ? 'keywords', 'C10 aids show when the switch is on');
reset role;
update pp_settings set value = 'false' where key = 'study_aids_enabled';
set role authenticated;
select pg_temp.ok(not coalesce(app_question_extras(array[90001])->'90001' ?| array['keywords', 'hints'], false), 'C10 switching off hides keywords and hints at once');
reset role;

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
