-- Social core SQL test. Run AFTER B01-B03 inside one transaction that is rolled back:
--   begin; <B01> <B02> <B03> <this file> rollback;
-- It creates throwaway users, acts as each one through request.jwt.claims, and collects pass/fail rows.
create temp table zz_res(n serial, name text, ok boolean, detail text);
create or replace function pg_temp.zz_as(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true)
$$;
create or replace function pg_temp.zz_ok(p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$
  insert into zz_res(name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail)
$$;

-- users: a (adult), b (minor), c (adult, other school), d (bot), e (minor, other school)
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
select x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', x.email, '{}', '{}', now(), now(), now()
from (values ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid, 'zz-a@test.invalid'), ('aaaaaaaa-0000-0000-0000-00000000000b'::uuid, 'zz-b@test.invalid'),
             ('aaaaaaaa-0000-0000-0000-00000000000c'::uuid, 'zz-c@test.invalid'), ('aaaaaaaa-0000-0000-0000-00000000000d'::uuid, 'zz-d@test.invalid'),
             ('aaaaaaaa-0000-0000-0000-00000000000e'::uuid, 'zz-e@test.invalid')) x(id, email);
select pp__setup_user(id, split_part(email, '@', 1)) from auth.users where email like 'zz-_@test.invalid';
-- d becomes a practice bot the way the arena creates them (C01): a profile row with no sign-in account.
delete from pp_profiles where user_id = 'aaaaaaaa-0000-0000-0000-00000000000d';
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-00000000000d';
insert into pp_profiles(user_id, display_name, is_bot) values ('aaaaaaaa-0000-0000-0000-00000000000d', 'zz-d', true);

-- no school_year column yet: everyone counts as under 16
select pg_temp.zz_ok('unknown age is minor', pp__is_minor('aaaaaaaa-0000-0000-0000-00000000000a'));
alter table pp_profiles add column if not exists school_year smallint; -- the engine helper's column
update pp_profiles set school_year = 12 where user_id in ('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-00000000000c');
update pp_profiles set school_year = 10, level = 'O' where user_id in ('aaaaaaaa-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-00000000000e');
select pg_temp.zz_ok('year 12 is 16+', not pp__is_minor('aaaaaaaa-0000-0000-0000-00000000000a'));
select pg_temp.zz_ok('year 10 is minor', pp__is_minor('aaaaaaaa-0000-0000-0000-00000000000b'));
update pp_profiles set school_year = 11, level = 'A' where user_id = 'aaaaaaaa-0000-0000-0000-00000000000c';
select pg_temp.zz_ok('year 11 is minor', pp__is_minor('aaaaaaaa-0000-0000-0000-00000000000c'));
update pp_profiles set school_year = 13 where user_id = 'aaaaaaaa-0000-0000-0000-00000000000c';
select pg_temp.zz_ok('year 13 is 16+', not pp__is_minor('aaaaaaaa-0000-0000-0000-00000000000c'));

-- name filter
select pg_temp.zz_ok('name filter passes real school', pp__name_ok('Beaconhouse School System, Gulberg Campus'));
select pg_temp.zz_ok('name filter passes Essex/Sussex', pp__name_ok('Sussex and Essex Grammar'));
select pg_temp.zz_ok('name filter blocks rude', not pp__name_ok('B3hench0d academy'));
select pg_temp.zz_ok('name filter blocks phone', not pp__name_ok('Call 0300 1234567'));
select pg_temp.zz_ok('name filter blocks link', not pp__name_ok('visit www.spam.com'));

-- usernames
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('set username a', (app_set_username('Zz_Ali')->>'username') = 'zz_ali');
do $$ begin perform app_set_username('zz_ali'); perform pg_temp.zz_ok('same username again ok', true);
exception when others then perform pg_temp.zz_ok('same username again ok', false, sqlerrm); end $$;
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b');
do $$ begin perform app_set_username('zz_ali'); perform pg_temp.zz_ok('duplicate username refused', false);
exception when others then perform pg_temp.zz_ok('duplicate username refused', sqlerrm like '%taken%', sqlerrm); end $$;
do $$ begin perform app_set_username('admin_zz'); perform pg_temp.zz_ok('reserved username refused', false);
exception when others then perform pg_temp.zz_ok('reserved username refused', true, sqlerrm); end $$;
select app_set_username('zz_bilal');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c'); select app_set_username('zz_chen');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000e'); select app_set_username('zz_esha');
update pp_profiles set username = 'zz_botty' where user_id = 'aaaaaaaa-0000-0000-0000-00000000000d';

-- flags: confirm, change once, refuse second change
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('flag confirm', (app_set_flag('pk')->>'flag_country') = 'PK');
select pg_temp.zz_ok('flag change once', (app_set_flag('AE')->>'flag_can_change')::boolean = false);
do $$ begin perform app_set_flag('QA'); perform pg_temp.zz_ok('second flag change refused', false);
exception when others then perform pg_temp.zz_ok('second flag change refused', sqlerrm like '%once%', sqlerrm); end $$;
select pg_temp.zz_ok('flag hide', (app_social_save('{"flag_hidden": true}')->>'flag_hidden')::boolean);
select app_social_save('{"flag_hidden": false}');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b');
select pg_temp.zz_ok('minor flag hidden by default', (app_set_flag('PK')->>'flag_hidden')::boolean);
select pg_temp.zz_ok('minor can turn flag on', not (app_set_flag('PK', false)->>'flag_hidden')::boolean);
do $$ begin perform app_social_save('{"near_you": true}'); perform pg_temp.zz_ok('near you refused for minor', false);
exception when others then perform pg_temp.zz_ok('near you refused for minor', true, sqlerrm); end $$;

-- privacy: minors can't go public; discord off by default, asked once
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b');
do $$ begin perform app_social_save('{"profile_visibility": "public"}'); perform pg_temp.zz_ok('minor cannot go public', false);
exception when others then perform pg_temp.zz_ok('minor cannot go public', sqlerrm like '%under 16%', sqlerrm); end $$;
select pg_temp.zz_ok('minor effective vis is friends (B2-H1)', (app_social_me()->>'effective_visibility') = 'friends');
select pg_temp.zz_ok('minor hidden from search by default (B2-H1)', not (app_social_me()->>'is_searchable')::boolean);
select pg_temp.zz_ok('discord added is hidden and asks', (select (j->>'show_discord')::boolean = false and (j->>'ask_discord')::boolean
  from (select app_social_save('{"discord_username": "Bilal.Z"}') j) x));
select pg_temp.zz_ok('discord answered once', (select (j->>'ask_discord')::boolean = false and (j->>'show_discord')::boolean
  from (select app_social_save('{"show_discord": true}') j) x));
do $$ begin perform app_social_save('{"city": "Lahore 0300 1234567"}'); perform pg_temp.zz_ok('city with phone refused', false);
exception when others then perform pg_temp.zz_ok('city with phone refused', true); end $$;
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('adult default is school (B2-M1)', (app_social_me()->>'effective_visibility') = 'school');
select pg_temp.zz_ok('adult picks public', (app_social_save('{"profile_visibility": "public"}')->>'effective_visibility') = 'public');
select app_social_save('{"city": "Lahore"}');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c'); select app_social_save('{"city": "lahore"}'); select app_set_flag('PK');

-- schools: seed two, search, student add (live + queue), duplicate returns existing
insert into pp_schools(name, city, country, osm_id, source, reviewed_at) values
  ('Zz Test Grammar School', 'Lahore', 'PK', 'n999000001', 'osm', now()), ('Zz Other High School', 'Karachi', 'PK', 'w999000002', 'osm', now());
select pg_temp.zz_ok('school search finds by name+city', jsonb_array_length(app_school_search('zz test lahore')) = 1);
select pg_temp.zz_ok('school search short query empty', jsonb_array_length(app_school_search('z')) = 0);
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000e');
select pg_temp.zz_ok('student adds school', (app_school_add('Zz New Academy', 'Multan', 'pk')->>'existing')::boolean = false);
select pg_temp.zz_ok('duplicate add returns existing', (app_school_add('zz new  academy', 'multan', 'PK')->>'existing')::boolean);
do $$ begin perform app_school_add('Zz Fuck School', 'Multan', 'PK'); perform pg_temp.zz_ok('rude school refused', false);
exception when others then perform pg_temp.zz_ok('rude school refused', true); end $$;
select pg_temp.zz_ok('student school is live in search', jsonb_array_length(app_school_search('zz new academy')) = 1);

-- members: a and b in Zz Test Grammar; c and e at Zz Other High
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a'); select app_set_school((select id from pp_schools where osm_id = 'n999000001'));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b'); select app_set_school((select id from pp_schools where osm_id = 'n999000001'));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c'); select app_set_school((select id from pp_schools where osm_id = 'w999000002'));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000e'); select app_set_school((select id from pp_schools where osm_id = 'w999000002'));
update pp_profiles set school_id = (select id from pp_schools where osm_id = 'n999000001') where user_id = 'aaaaaaaa-0000-0000-0000-00000000000d';
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000e');
do $$ begin perform app_set_school((select id from pp_schools where osm_id = 'n999000001')); perform pg_temp.zz_ok('second school change within 30 days waits (B2-H1)', false);
exception when others then perform pg_temp.zz_ok('second school change within 30 days waits (B2-H1)', sqlerrm like '%30 days%', sqlerrm); end $$;
update pp_profiles set school_changed_at = now() - interval '31 days' where user_id = 'aaaaaaaa-0000-0000-0000-00000000000e';
select pg_temp.zz_ok('switch school after 30 days ok', (app_set_school((select id from pp_schools where osm_id = 'n999000001'))->'school'->>'name') = 'Zz Test Grammar School');
do $$ begin perform app_set_school((select id from pp_schools where osm_id = 'w999000002')); perform pg_temp.zz_ok('third school change waits', false);
exception when others then perform pg_temp.zz_ok('third school change waits', sqlerrm like '%30 days%', sqlerrm); end $$;
update pp_profiles set school_id = (select id from pp_schools where osm_id = 'w999000002') where user_id = 'aaaaaaaa-0000-0000-0000-00000000000e';

-- visibility rules
select pg_temp.zz_ok('outsider adult cannot see minor', not pp__can_see('aaaaaaaa-0000-0000-0000-00000000000c', 'aaaaaaaa-0000-0000-0000-00000000000b'));
select pg_temp.zz_ok('schoolmate cannot see minor by default (B2-H1)', not pp__can_see('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-00000000000b'));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b');
select pg_temp.zz_ok('minor can pick school visibility', (app_social_save('{"profile_visibility": "school"}')->>'effective_visibility') = 'school');
select pg_temp.zz_ok('schoolmate can see minor', pp__can_see('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-00000000000b'));
select pg_temp.zz_ok('anyone can see public adult', pp__can_see('aaaaaaaa-0000-0000-0000-00000000000e', 'aaaaaaaa-0000-0000-0000-00000000000a'));
select pg_temp.zz_ok('public link works for adult', (app_public_profile('zz_ali')->>'visible')::boolean);
select pg_temp.zz_ok('public link never for minor', not (app_public_profile('zz_bilal')->>'visible')::boolean);
select pg_temp.zz_ok('public link hides user id', not (app_public_profile('zz_ali') ? 'user_id'));
select pg_temp.zz_ok('public link never for bot', not (app_public_profile('zz_botty')->>'visible')::boolean);

-- search: c finds b by username but sees no name; bot never found
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b'); select app_social_save('{"is_searchable": true}');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c');
select pg_temp.zz_ok('outsider adult never finds a minor (B2-H1)', jsonb_array_length(app_user_search('zz_bil')) = 0);
select pg_temp.zz_ok('search never finds bots', jsonb_array_length(app_user_search('zz_bot')) = 0);
select pg_temp.zz_ok('profile of minor hidden from outsider', not (app_profile_view('zz_bilal')->>'visible')::boolean);

-- friends: c can't ask b (B2-H1); b asks c, c accepts; then c sees b; discord shows to friend
do $$ begin perform app_friend_request('zz_bilal'); perform pg_temp.zz_ok('outsider adult cannot ask a minor (B2-H1)', false);
exception when others then perform pg_temp.zz_ok('outsider adult cannot ask a minor (B2-H1)', sqlerrm like '%find that student%', sqlerrm); end $$;
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b');
select pg_temp.zz_ok('request sent', (app_friend_request('zz_chen')->>'relation') = 'requested');
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c');
select pg_temp.zz_ok('incoming listed', jsonb_array_length(app_friends()->'incoming') = 1);
select pg_temp.zz_ok('accept', (app_friend_respond('aaaaaaaa-0000-0000-0000-00000000000b', true)->>'relation') = 'friend');
select pg_temp.zz_ok('friend sees minor profile and discord', (select (j->>'visible')::boolean and j->>'discord' = 'bilal.z' from (select app_profile_view('zz_bilal') j) x));
select pg_temp.zz_ok('friends list has b', jsonb_array_length(app_friends()->'friends') = 1);
-- block: b blocks c -> gone everywhere
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000b');
select app_block('aaaaaaaa-0000-0000-0000-00000000000c', true);
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c');
select pg_temp.zz_ok('block removes friend', jsonb_array_length(app_friends()->'friends') = 0);
select pg_temp.zz_ok('blocked user not in search', jsonb_array_length(app_user_search('zz_bil')) = 0);
do $$ begin perform app_friend_request('zz_bilal'); perform pg_temp.zz_ok('blocked cannot request', false);
exception when others then perform pg_temp.zz_ok('blocked cannot request', true); end $$;
select pg_temp.zz_ok('report works', (app_report(null, (select id from pp_schools where name = 'Zz New Academy'), 'rude_name', 'school')->>'ok')::boolean);

-- suggestions: after first quiz; school for all, city for 16+ only
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('suggestions wait for first quiz', (app_friend_suggestions()->>'after_first_quiz')::boolean);
insert into pp_sessions(user_id, mode, subject_code, finished_at, local_date) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'lesson', '9702', now(), current_date);
select pg_temp.zz_ok('suggestions: city adult c, never a minor schoolmate (B2-H1), never bot', (select
    not bool_or(r->>'username' = 'zz_bilal') and bool_or(r->>'username' = 'zz_chen' and r->>'reason' = 'city')
    and not bool_or(r->>'username' = 'zz_botty') and not bool_or(r->>'username' = 'zz_esha')
  from jsonb_array_elements(app_friend_suggestions()->'rows') r));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000e');
insert into pp_sessions(user_id, mode, subject_code, finished_at, local_date) values ('aaaaaaaa-0000-0000-0000-00000000000e', 'lesson', '9702', now(), current_date);
update pp_profiles set city = 'Lahore' where user_id = 'aaaaaaaa-0000-0000-0000-00000000000e';
select pg_temp.zz_ok('minor gets no city suggestions', (select coalesce(bool_and(r->>'reason' = 'school'), true) from jsonb_array_elements(app_friend_suggestions()->'rows') r));

-- rollup + boards: verified marks only, bots excluded, minors anonymised for outsiders
insert into pp_attempts(user_id, session_id, past_question_id, subject_code, marks_awarded, marks_max, correct, time_ms, marking_method, skipped)
select u, null, 1, '9702', m, 2, m = 2, 60000, meth, false
from (values ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid, 2, 'auto'), ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid, 2, 'self'),
             ('aaaaaaaa-0000-0000-0000-00000000000b'::uuid, 1, 'ai'), ('aaaaaaaa-0000-0000-0000-00000000000d'::uuid, 2, 'auto'),
             ('aaaaaaaa-0000-0000-0000-00000000000c'::uuid, 2, 'auto')) v(u, m, meth);
select pg_temp.zz_ok('rollup counts verified only', (select verified_marks = 2 and questions = 2 and study_ms = 120000 from pp_social_weekly
  where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and week_start = pp__week(0) and subject_code = '9702'));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('admin-only subjects: board locked for non-admin', (app_leaderboard('school', '9702')->>'locked')::boolean or not pp__subject_open('9702', 'aaaaaaaa-0000-0000-0000-00000000000a'));
-- open 9702 for the test, as if papers were opened
update pp_settings set value = 'true' where key = 'papers_open';
update pp_subject_access set restricted = false where subject_code = '9702';
select pg_temp.zz_ok('school board: a and b, no bot', (select count(*) = 2 and not bool_or(r->'who'->>'username' = 'zz_botty')
  from jsonb_array_elements(app_leaderboard('school')->'rows') r));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c');
do $$ begin perform app_leaderboard('region'); perform pg_temp.zz_ok('no region board', false);
exception when others then perform pg_temp.zz_ok('no region board', true); end $$;
select pg_temp.zz_ok('other school board: c only', (select count(*) = 1 and bool_and(r->'who'->>'username' = 'zz_chen')
  from jsonb_array_elements(app_leaderboard('school')->'rows') r));
select pg_temp.zz_ok('outsider school page: no board, no exact count, stats locked', (select j->'board' = 'null'::jsonb and j->'band' = 'null'::jsonb
    and (j->>'has_students')::boolean and not (j->>'unlocked')::boolean and j->'week' = 'null'::jsonb
  from (select app_school_page((select id from pp_schools where osm_id = 'n999000001')) j) x));
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('member school page has board', (select jsonb_array_length(j->'board'->'rows') = 2
  from (select app_school_page((select id from pp_schools where osm_id = 'n999000001')) j) x));

-- feed: post, see as schoolmate, kudos toggle, outsider can't kudos
select pp__feed_post('aaaaaaaa-0000-0000-0000-00000000000b', 'streak', null, '{"days": 7}');
select pg_temp.zz_ok('feed refuses free text', pp__feed_post('aaaaaaaa-0000-0000-0000-00000000000b', 'streak', null, '{"msg": "hello there friend"}') is null);
select pg_temp.zz_ok('bot never posts', pp__feed_post('aaaaaaaa-0000-0000-0000-00000000000d', 'streak', null, '{"days": 7}') is null);
select pg_temp.zz_ok('schoolmate sees feed item', jsonb_array_length(app_feed()) >= 1);
select pg_temp.zz_ok('kudos on', (app_kudos((select max(id) from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-00000000000b'), 1)->>'mine') = '1');
select pg_temp.zz_ok('kudos switch', (select j->>'mine' = '3' and (j->>'kudos')::int = 1 and (j->'reactions'->>3)::int = 1
  from (select app_kudos((select max(id) from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-00000000000b'), 3) j) x));
select pg_temp.zz_ok('kudos off', (app_kudos((select max(id) from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-00000000000b'), 3)->>'mine') is null);
do $$ begin perform app_kudos((select max(id) from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-00000000000b'), 9); perform pg_temp.zz_ok('bad reaction refused', false);
exception when others then perform pg_temp.zz_ok('bad reaction refused', true); end $$;
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000c');
select pg_temp.zz_ok('outsider feed empty of minor', not exists (select 1 from jsonb_array_elements(app_feed()) r where r->'who'->>'username' = 'zz_bilal'));
do $$ begin perform app_kudos((select max(id) from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-00000000000b')); perform pg_temp.zz_ok('outsider kudos refused', false);
exception when others then perform pg_temp.zz_ok('outsider kudos refused', true); end $$;

-- streak trigger posts
update pp_profiles set streak = 7 where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select pg_temp.zz_ok('streak 7 posts', exists (select 1 from pp_feed where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and kind = 'streak'));

-- extras guard: grids/badges slots are null when other helpers' functions are absent; activity present
select pg_temp.zz_as('aaaaaaaa-0000-0000-0000-00000000000a');
select pg_temp.zz_ok('profile extras slots present', (select j ? 'grid' and j ? 'badges' and jsonb_array_length(j->'grid') = 35 from (select app_profile_view('zz_ali') j) x));
insert into pp_sessions(id, user_id, mode, subject_code, paper_code, local_date) values ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000000c', 'paper', '9702', '9702_s24_22', current_date);
insert into pp_attempts(user_id, session_id, past_question_id, subject_code, marks_awarded, marks_max, correct, time_ms, marking_method, skipped)
values ('aaaaaaaa-0000-0000-0000-00000000000c', 'bbbbbbbb-0000-0000-0000-000000000001', 1, '9702', 3, 4, false, 1000, 'auto', false),
       ('aaaaaaaa-0000-0000-0000-00000000000c', 'bbbbbbbb-0000-0000-0000-000000000001', 2, '9702', 2, 2, true, 1000, 'self', false);
update pp_sessions set marks_awarded = 5, marks_max = 6, finished_at = now() where id = 'bbbbbbbb-0000-0000-0000-000000000001';
select pg_temp.zz_ok('paper feed: no score when part self-marked', (select data ? 'paper' and not data ? 'marks' from pp_feed
  where user_id = 'aaaaaaaa-0000-0000-0000-00000000000c' and kind = 'paper_done' order by id desc limit 1));

-- grants
select pg_temp.zz_ok('anon cannot call app_friends', not has_function_privilege('anon', 'public.app_friends()', 'execute'));
select pg_temp.zz_ok('anon can call public profile', has_function_privilege('anon', 'public.app_public_profile(text)', 'execute'));
select pg_temp.zz_ok('authenticated cannot call helpers', not has_function_privilege('authenticated', 'public.pp__can_see(uuid,uuid)', 'execute'));
select pg_temp.zz_ok('authenticated cannot read schools table', not has_table_privilege('authenticated', 'public.pp_schools', 'select'));
select pg_temp.zz_ok('authenticated cannot update is_bot', not has_column_privilege('authenticated', 'public.pp_profiles', 'is_bot', 'update'));

-- admin: non-admin refused; queue lists the student school
do $$ begin perform admin_social_queue(); perform pg_temp.zz_ok('non-admin refused queue', false);
exception when others then perform pg_temp.zz_ok('non-admin refused queue', true); end $$;
select pg_temp.zz_as((select user_id from pp_admins limit 1));
select pg_temp.zz_ok('admin queue lists student school and report', (select jsonb_array_length(j->'schools') >= 1 and jsonb_array_length(j->'reports') >= 1
  from (select admin_social_queue() j) x));
select pg_temp.zz_ok('admin import', (select (j->>'added')::int = 2 and (j->>'skipped')::int = 1
  from (select admin_import_schools('[{"osm_id":"n999000077","name":"Zz Import School","city":"Doha","country":"QA"},{"name":"Zz Plain School","country":"OM"},{"name":"x","country":"PK"}]') j) x));
select pg_temp.zz_ok('admin merge moves students', (select (admin_school_action((select id from pp_schools where name = 'Zz New Academy'), 'merge',
  (select id from pp_schools where osm_id = 'n999000001')) ? 'schools')));

select n, name, ok, detail from zz_res order by n;
