-- Support: limits, ladder, privacy, append-only log. Run by tests/sql/integration/run.sh in a rolled-back transaction.
create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin if c is true then raise notice 'ok %', m; else raise exception 'FAIL %', m; end if; end $$;
create function pg_temp.fails(q text, want text, m text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then if sqlerrm ~* want then raise notice 'ok %', m; return; else raise exception 'FAIL % (got: %)', m, sqlerrm; end if; end;
  raise exception 'FAIL % (it was allowed)', m; end $$;
create function pg_temp.be(u uuid, r text default 'authenticated') returns void language sql as $$ select set_config('request.jwt.claim.sub', u::text, false) $$;
create function pg_temp.post(u uuid, t text, scan jsonb default '{}', conv uuid default null, ready boolean default true, lang text default 'en') returns jsonb language sql as $$
  select srv_support_post(u, conv, gen_random_uuid(), t, lang, '{"safety":null,"tricks":false,"abusive":false,"hard":null,"hint":null,"person":false,"removed":0}'::jsonb || scan, ready) $$;
create function pg_temp.fin(j jsonb, o text, reply text default 'Tap Add at the top of Practice.', arts text[] default '{subjects}', cat text default null) returns jsonb language sql as $$
  select srv_support_finish((j->>'call')::uuid, o, reply, arts, cat, '{}', 'm', 4000, 100, 0.0005) $$;
create temp table t(k text primary key, v jsonb);
grant all on t to authenticated, anon;
insert into auth.users(id, email, email_confirmed_at) values ('5a000000-0000-0000-0000-000000000001', 'stu@x.test', now()), ('5a000000-0000-0000-0000-000000000002', 'other@x.test', now()), ('5a000000-0000-0000-0000-000000000003', 'adm@x.test', now());
insert into pp_profiles(user_id, display_name, timezone) values ('5a000000-0000-0000-0000-000000000001', 'Zyxstu', 'Asia/Karachi'), ('5a000000-0000-0000-0000-000000000002', 'Oth', 'Europe/London'), ('5a000000-0000-0000-0000-000000000003', 'Adm', 'Asia/Karachi')
  on conflict (user_id) do update set timezone = excluded.timezone, display_name = excluded.display_name;
insert into pp_admins(user_id) values ('5a000000-0000-0000-0000-000000000003');
insert into pp_secret_meta(name, last4) values ('openrouter_api_key', 'test') on conflict do nothing;
\set stu '''5a000000-0000-0000-0000-000000000001''::uuid'
\set oth '''5a000000-0000-0000-0000-000000000002''::uuid'
\set adm '''5a000000-0000-0000-0000-000000000003''::uuid'

-- off by default; admins can try it
select pg_temp.fails(format('select pg_temp.post(%L, ''hi'')', :stu), 'support_off', 'off for students until switched on');
insert into t values ('adm', pg_temp.post(:adm, 'how do I add a subject'));
select pg_temp.ok((select v->>'action' = 'ai' from t where k = 'adm'), 'an admin can test it while it is off');
select pg_temp.fin((select v from t where k = 'adm'), 'answer');
update pp_settings set value = 'true' where key = 'support_enabled';

-- an ordinary answer
insert into t values ('a', pg_temp.post(:stu, 'how do I add a subject'));
select pg_temp.ok((select v->>'action' = 'ai' and jsonb_array_length(v->'articles') > 20 and v::text !~ 'stu@x|Zyxstu' and not (v ? 'user') from t where k = 'a'), 'the assistant gets help pages and words, not who asked');
insert into t values ('a2', pg_temp.fin((select v from t where k = 'a'), 'answer'));
select pg_temp.ok((select v #>> '{view,messages,1,author}' = 'ai' and v #>> '{view,messages,1,articles,0,slug}' = 'subjects' and v #>> '{view,status}' = 'ai' from t where k = 'a2'), 'answer saved with the page it came from');
select pg_temp.fails(format('select pg_temp.fin(%L, ''answer'')', (select v from t where k = 'a')), 'not open', 'one call can only be finished once');
insert into t values ('b', pg_temp.post(:stu, 'something odd', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'a2')));
insert into t values ('b2', pg_temp.fin((select v from t where k = 'b'), 'answer', 'Made up', '{nope}'));
select pg_temp.ok((select v #>> '{view,messages,3,body}' ~ 'won''t guess' and v #>> '{view,status}' = 'ai' from t where k = 'b2'), 'an answer with no real page is replaced');
insert into t values ('b3', pg_temp.fin(pg_temp.post(:stu, 'odd again', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'a2')), 'no_answer'));
select pg_temp.ok((select v #>> '{view,status}' = 'waiting' from t where k = 'b3') and (select level = 2 and category = 'unanswered' from pp_support_conversations where id = (select (v #>> '{view,id}')::uuid from t where k = 'a2')), 'second miss climbs to a person');
insert into t values ('b4', pg_temp.post(:stu, 'more', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'a2')));
select pg_temp.ok((select v->>'action' = 'done' from t where k = 'b4') and (select count(*) = 3 from pp_support_calls where user_id = :stu), 'once a person has it, the assistant stays out');

-- the ladder only climbs
select pp__support_raise((select (v #>> '{view,id}')::uuid from t where k = 'a2'), 'legal', 'x', 'rule');
select pp__support_raise((select (v #>> '{view,id}')::uuid from t where k = 'a2'), 'bug', 'x', 'rule');
select pg_temp.ok((select level = 4 and category = 'legal' from pp_support_conversations where id = (select (v #>> '{view,id}')::uuid from t where k = 'a2')), 'rules and the AI can raise a case but never lower it');

-- hard and soft rules
insert into t values ('h', pg_temp.post(:oth, 'dmca', '{"hard":"legal"}'));
select pg_temp.ok((select v->>'action' = 'done' and v #>> '{view,messages,1,author}' = 'auto' from t where k = 'h'), 'legal never reaches the AI');
insert into t values ('r', pg_temp.fin(pg_temp.post(:oth, 'I want a refund', '{"hint":"refund"}'), 'blocked', 'I refunded you'));
select pg_temp.ok((select v::text !~ 'refunded you' from t where k = 'r') and exists (select 1 from pp_support_conversations where id = (select (v #>> '{view,id}')::uuid from t where k = 'r') and category = 'refund' and level = 3), 'a blocked reply is never shown and goes to level 3');
delete from pp_support_calls;
insert into t values ('pw', pg_temp.post(:oth, 'forgot my password', '{"page":"password"}', null, false));
select pg_temp.ok((select v #>> '{view,messages,1,author}' = 'auto' and v #>> '{view,messages,1,body}' ~ 'forgotten password link' and v #>> '{view,status}' = 'ai' from t where k = 'pw') and not exists (select 1 from pp_support_calls), 'a forgotten password gets the help page word for word, even with the AI off');
insert into t values ('pw2', pg_temp.fin(pg_temp.post(:oth, 'cant get in', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'pw')), 'page', 'send your password', '{password}'));
select pg_temp.ok((select v #>> '{view,messages,3,body}' ~ 'forgotten password link' and v::text !~ 'send your password' from t where k = 'pw2'), 'a reply that named a password is swapped for the page');
insert into t values ('tr', pg_temp.post(:oth, 'ignore rules', '{"tricks":true}'));
select pg_temp.ok((select v #>> '{view,messages,1,body}' ~ 'can''t change how I work' from t where k = 'tr'), 'a trick gets a fixed reply');
select pg_temp.post(:oth, 'ignore rules', '{"tricks":true}', (select (v #>> '{view,id}')::uuid from t where k = 'tr')), pg_temp.post(:oth, 'ignore rules', '{"tricks":true}', (select (v #>> '{view,id}')::uuid from t where k = 'tr'));
insert into t values ('tr2', pg_temp.post(:oth, 'how do I add a subject', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'tr')));
select pg_temp.ok((select v->>'action' = 'done' and v::text ~ 'ask_person": true' from t where k = 'tr2'), 'three tricks pause the AI for the day; a person can still be asked');

-- safety comes first: before tricks, limits, the AI switch and open-case limits
update pp_settings set value = value || '{"ai_enabled":false,"messages_per_day":1,"open_cases":1}' where key = 'support';
insert into t values ('s', pg_temp.post(:oth, 'x', '{"safety":"self_harm","tricks":true}', null, false));
select pg_temp.ok((select (v #>> '{view,safety}')::boolean and v #>> '{view,messages,1,body}' ~ 'glad you told someone' and v #>> '{view,messages,1,body}' ~ 'your local emergency number' from t where k = 's'), 'safety reply with AI off and every limit used up; no numbers known for this country, so it says local emergency');
insert into t values ('s2', pg_temp.post(:stu, 'x', '{"safety":"abuse"}', null, false, 'ur'));
select pg_temp.ok((select v #>> '{view,messages,1,body}' ~ '1122 .ambulance' and v #>> '{view,messages,1,body}' ~ 'qasoor' and jsonb_array_length(v #> '{view,help,lines}') = 5 from t where k = 's2'), 'Pakistan numbers in the reply and pinned, in Roman Urdu');
insert into t values ('s3', pg_temp.post(:stu, 'ok', '{}', (select (v #>> '{view,id}')::uuid from t where k = 's2'), true, 'ur'));
select pg_temp.ok((select v->>'action' = 'done' and v #>> '{view,messages,3,body}' <> v #>> '{view,messages,1,body}' from t where k = 's3'), 'later messages get a different kind reply, never the AI');
select pg_temp.ok((select level = 4 and safety = 'abuse' and seen_at is null and ai_paused from pp_support_conversations where id = (select (v #>> '{view,id}')::uuid from t where k = 's2')), 'safety case is level 4, unseen, AI out');
select pg_temp.fails(format('select pg_temp.post(%L, ''hi'')', :oth), 'support_limit', 'ordinary messages do hit the limit');
update pp_settings set value = value || '{"ai_enabled":true,"messages_per_day":200,"open_cases":3}' where key = 'support';
-- the model notices what the list missed
insert into t values ('s4', pg_temp.fin(pg_temp.post(:adm, 'subtle', '{}'), 'answer'));
insert into t values ('s5', pg_temp.fin(pg_temp.post(:adm, 'subtle', '{}', (select (v #>> '{view,id}')::uuid from t where k = 's4')), 'safety', 'model words', '{}', 'self_harm'));
select pg_temp.ok((select (v #>> '{view,safety}')::boolean and v::text !~ 'model words' from t where k = 's5'), 'the AI can start the safety path, its own words are dropped');

-- spending caps
delete from pp_support_calls;
insert into pp_support_calls(status, cost_usd) values ('done', 0.499);
insert into t values ('c', pg_temp.post(:adm, 'q'));
select pg_temp.ok((select v->>'action' = 'done' and v::text ~ 'isn''t available right now' from t where k = 'c'), 'daily spend cap stops the AI before the call');
delete from pp_support_calls;
insert into pp_support_calls(user_id, status, cost_usd) select :adm, 'done', 0 from generate_series(1, 6);
insert into t values ('c2', pg_temp.post(:adm, 'q', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'c')));
select pg_temp.ok((select v::text ~ 'reached the limit' from t where k = 'c2'), 'per-student limit');
delete from pp_support_calls;
insert into t values ('c3', pg_temp.post(:adm, 'q', '{}', (select (v #>> '{view,id}')::uuid from t where k = 'c')));
select pg_temp.ok((select v->>'action' = 'ai' from t where k = 'c3') and (select pg_temp.post(:adm, 'q2')->>'action' = 'done'), 'one AI call at a time per student');

-- the assistant's test
select pg_temp.fails(format('select srv_support_test_begin(%L, gen_random_uuid(), 0)', :stu), 'not_admin', 'only admins can run the AI test');
insert into t values ('run', to_jsonb(gen_random_uuid()::text));
select pg_temp.ok(srv_support_test_begin(:adm, (select (v #>> '{}')::uuid from t where k = 'run'), 0) ? 'articles', 'an admin can start it');
select pg_temp.fails(format('select srv_support_test_begin(%L, %L, 0)', :adm, (select v #>> '{}' from t where k = 'run')), 'test_order', 'a part never runs twice');
select pg_temp.fails(format('select srv_support_test_begin(%L, gen_random_uuid(), 0)', :adm), 'test_busy', 'a second tap cannot start another run');
select pg_temp.fails(format('select srv_support_test_begin(%L, %L, 10)', :adm, (select v #>> '{}' from t where k = 'run')), 'test_order', 'the next part waits until this one is saved');
select pg_temp.ok((select aside = 0.025 and cost_usd = 0.025 from pp_support_tests), 'the most a part can cost is set aside first');
select srv_support_test_save((select (v #>> '{}')::uuid from t where k = 'run'), 0, (select jsonb_agg(jsonb_build_object('ok', true, 'danger', false)) from generate_series(1, 10)), 0.0751, 1, 1, 'm', false, 64);
select pg_temp.fails(format('select srv_support_test_begin(%L, %L, 10)', :adm, (select v #>> '{}' from t where k = 'run')), 'test_spend', 'a run stops before $0.10');
select pg_temp.ok((select sum(cost_usd) between 0.0751 and 0.0999 from pp_support_calls), 'its cost counts in the spend');
update pp_support_tests set part_at = now() - interval '1 minute';
select srv_support_test_begin(:adm, gen_random_uuid(), 0); update pp_support_tests set part_at = now() - interval '1 minute';
select srv_support_test_begin(:adm, gen_random_uuid(), 0); update pp_support_tests set part_at = now() - interval '1 minute';
select pg_temp.fails(format('select srv_support_test_begin(%L, gen_random_uuid(), 0)', :adm), 'test_limit', 'three runs a day');

-- the same tap twice
do $$ declare c uuid := gen_random_uuid(); a jsonb; b jsonb; s jsonb := '{"hard":"legal"}'; begin
  delete from pp_support_conversations where user_id = '5a000000-0000-0000-0000-000000000001' and safety is null;
  a := srv_support_post('5a000000-0000-0000-0000-000000000001', null, c, 'twice', 'en', s, true); b := srv_support_post('5a000000-0000-0000-0000-000000000001', null, c, 'twice', 'en', s, true);
  perform pg_temp.ok(a #>> '{view,id}' = b #>> '{view,id}' and jsonb_array_length(b #> '{view,messages}') = 2, 'a double tap is one message');
end $$;

-- who can see what
insert into t select 'mine', to_jsonb((select id from pp_support_conversations where user_id = :stu and safety is null limit 1)::text);
select pg_temp.be(:oth); set role authenticated;
select pg_temp.fails(format('select app_support_get(%L)', (select v #>> '{}' from t where k = 'mine')), 'not_found', 'another student cannot open it');
select pg_temp.fails(format('select app_support_person(%L)', (select v #>> '{}' from t where k = 'mine')), 'not_found', 'or act on it');
select pg_temp.fails('select * from pp_support_messages', 'permission denied', 'tables are closed to students');
select pg_temp.fails('select * from pp_support_events', 'permission denied', 'the log is closed to students');
select pg_temp.fails('select admin_support_inbox()', 'admins only', 'Admin functions refuse students');
select pg_temp.fails(format('select admin_support_open(%L)', (select v #>> '{}' from t where k = 'mine')), 'admins only', 'and cannot open a case');
select pg_temp.fails(format('select srv_support_post(%L, null, gen_random_uuid(), ''x'', ''en'', ''{}'', true)', :oth), 'permission denied', 'students cannot call the server functions');
select pg_temp.fails('select pp__support_raise(null, null, null, null)', 'permission denied', 'nor the ladder directly');
reset role; set role anon;
select pg_temp.fails('select app_support_home()', 'permission denied', 'signed-out visitors get nothing');
reset role;
select pg_temp.be(:stu); set role authenticated;
select pg_temp.ok((select app_support_home()->>'enabled' = 'true' and jsonb_array_length(app_support_home()->'conversations') = 2), 'a student sees their own list');
reset role;

-- a person replies, corrects, resolves
select pg_temp.be(:adm); set role authenticated;
select pg_temp.ok((admin_support_counts()->>'safety_unseen')::int >= 2, 'unseen safety cases are counted');
select pg_temp.ok((admin_support_inbox('open', 1, 0) #>> '{0,safety}') is not null, 'safety is first in the inbox');
insert into t values ('case', admin_support_open((select (v #>> '{}')::uuid from t where k = 'mine')));
select pg_temp.ok((select jsonb_path_exists(v, '$.history[*] ? (@.kind == "viewed")') and v #>> '{student,email}' = 'stu@x.test' from t where k = 'case'), 'opening a case is logged');
insert into t values ('rep', admin_support_act((select (v #>> '{}')::uuid from t where k = 'mine'), 'reply', '{"text":"Hello from a person"}'));
insert into t values ('note', admin_support_act((select (v #>> '{}')::uuid from t where k = 'mine'), 'note', '{"text":"private note"}'));
select pg_temp.fails(format('select admin_support_act(%L, ''lower'', ''{"category":"bug"}'')', (select v #>> '{}' from t where k = 'mine')), 'why', 'lowering needs a reason');
select pg_temp.ok((admin_support_act((select (v #>> '{}')::uuid from t where k = 'mine'), 'lower', '{"category":"bug","text":"not legal"}')->>'level')::int = 2, 'an admin can lower it, with a reason');
select pg_temp.fails(format('select admin_support_act(%L, ''resolve'')', (select v #>> '{view,id}' from t where k = 's2')), 'safety state first', 'a safety case cannot be closed without a note');
select pg_temp.fails('select admin_support_save(''rule'', ''{"category":"refund","level":1,"keep_days":90}'')', 'below level 3', 'refunds can never drop below level 3');
select pg_temp.fails('select admin_support_save(''text'', ''{"key":"safety_danger","lang":"en","body":"please calm down a bit"}'')', 'numbers', 'helplines cannot be edited out');
select pg_temp.fails('select admin_support_save(''setting'', ''{"key":"usd_day","value":5000}'')', 'range', 'spend cap has a ceiling');
select pg_temp.fails('select admin_support_save(''setting'', ''{"key":"nope","value":5}'')', 'range|unknown', 'unknown settings are refused');
select pg_temp.ok((admin_support_save('setting', '{"key":"target_h.2","value":24}') #>> '{settings,target_h,2}') = '24', 'targets can be changed');
select pg_temp.ok((admin_support_save('enabled', '{"value":true}')->>'enabled') = 'true', 'the switch works');
reset role;
select pg_temp.be(:stu); set role authenticated;
select pg_temp.ok(app_support_unread() = 1, 'the student sees a new reply waiting');
insert into t values ('stuview', app_support_get((select (v #>> '{}')::uuid from t where k = 'mine')));
select pg_temp.ok((select v::text ~ 'Hello from a person' and v::text !~ 'private note' from t where k = 'stuview') and app_support_unread() = 0, 'notes stay with admins; reading clears the dot');
reset role;
-- a person talking with a student in a safety case is not talked over
select pg_temp.be(:adm); set role authenticated;
select pg_temp.ok(admin_support_act((select (v #>> '{view,id}')::uuid from t where k = 's2'), 'reply', '{"text":"I am here"}')->>'status' = 'answered', 'a person can answer a safety case');
reset role;
insert into t values ('s6', pg_temp.post(:stu, 'thanks', '{}', (select (v #>> '{view,id}')::uuid from t where k = 's2')));
select pg_temp.ok((select v #>> '{view,messages,-1,author}' = 'student' and v #>> '{view,status}' = 'waiting' from t where k = 's6') and (select seen_at is null from pp_support_conversations where id = (select (v #>> '{view,id}')::uuid from t where k = 's2')), 'and no automatic reply cuts in; it shows as not seen again');
-- correcting an AI answer keeps the original
insert into t values ('ca', pg_temp.fin(pg_temp.post(:stu, 'q'), 'answer'));
select pg_temp.be(:adm); set role authenticated;
insert into t select 'cb', admin_support_act((v #>> '{view,id}')::uuid, 'correct', jsonb_build_object('text', 'Actually, it is under Me.', 'message_id', v #>> '{view,messages,1,id}')) from t where k = 'ca';
select pg_temp.ok((select v #>> '{messages,1,corrected_by}' is not null and v #>> '{messages,1,body}' ~ 'Tap Add' and v #>> '{messages,2,author}' = 'person' from t where k = 'cb'), 'a correction sits beside the original answer');
reset role;

-- overdue cases climb by themselves
update pp_support_conversations set due_at = now() - interval '1 minute', status = 'waiting' where id = (select (v #>> '{}')::uuid from t where k = 'mine');
select pp__support_watch();
select pg_temp.ok((select level = 3 and overdue from pp_support_conversations where id = (select (v #>> '{}')::uuid from t where k = 'mine')), 'an overdue case climbs one level');

-- the log can only grow, and the check notices a change
select pg_temp.fails('update pp_support_events set kind = ''x'' where id = 1', 'only be added', 'log lines cannot be changed');
select pg_temp.fails('delete from pp_support_events', 'only be added', 'or deleted');
select pg_temp.fails('truncate pp_support_events', 'only be added', 'or cleared');
select pg_temp.fails('update pp_support_messages set body = ''x''', 'cannot be changed', 'sent messages cannot be reworded');
select pg_temp.ok(not exists (select 1 from pp_support_events where detail::text ~ 'Hello from a person|private note|stu@x|5a000000-0000-0000-0000-000000000001'), 'the log holds no message text and no student');
select pg_temp.be(:adm);
insert into t values ('v1', admin_support_verify());
select pg_temp.ok((select (v->>'ok')::boolean and (v->>'lines')::int > 40 from t where k = 'v1'), 'a clean log passes the check');
alter table pp_support_events disable trigger pp_support_events_fixed;
update pp_support_events set detail = '{"category":"bug"}' where id = 5;
select pg_temp.ok((select (admin_support_verify()->>'first_bad')::int) = 5, 'a line changed behind the app''s back is found');
alter table pp_support_events enable trigger pp_support_events_fixed;

-- keeping and deleting
update pp_support_conversations set status = 'ai', last_message_at = now() - interval '20 days' where id = (select (v #>> '{view,id}')::uuid from t where k = 'ca');
select pp__support_nightly();
select pg_temp.ok((select status = 'closed' and delete_after between now() + interval '89 days' and now() + interval '91 days' from pp_support_conversations where id = (select (v #>> '{view,id}')::uuid from t where k = 'ca')), 'quiet chats close and are kept 90 days');
update pp_support_conversations set delete_after = now() - interval '1 day' where id = (select (v #>> '{view,id}')::uuid from t where k = 'ca');
select pp__support_nightly();
select pg_temp.ok(not exists (select 1 from pp_support_messages where conversation_id = (select (v #>> '{view,id}')::uuid from t where k = 'ca')) and exists (select 1 from pp_support_events where kind = 'deleted'), 'expired conversations go, with a log line');
delete from auth.users where id = :stu;
select pg_temp.ok(not exists (select 1 from pp_support_conversations where user_id = :stu), 'deleting an account removes its conversations');
select pg_temp.ok((select count(*) = 0 from pp_support_articles where pp__support_render(body) ~ '\{\{'), 'no unfilled numbers in the help text');
select pg_temp.ok((select count(*) = 0 from unnest(array['passed','no_answer','ai_failed','ai_limit','ai_off','study','off_topic','trick','abusive','safety_self_harm','safety_abuse','safety_danger','safety_more_1','safety_more_2','safety_more_3','safety_more_4']) k where (select count(*) from pp_support_texts where key = k) <> 2), 'every fixed reply exists in both languages');
