-- Test data for the staging database only: made-up students and made-up questions. No real person, no exam paper.
-- Run once on staging after its database files; running it again changes nothing. It refuses to run on live.
do $seed$
declare
  s record; i int; j int; pid int; tid int; pq int; a int; b int; kind text; m int; uid uuid; sess uuid;
  first text[] := array['Amber','Basil','Cedar','Dune','Ember','Fern','Grove','Hazel','Iris','Juno','Kite','Lark','Maple','Nova','Opal','Pike','Quill','River','Sage','Teal'];
begin
  if (select count(*) from public.qb_question_content) > 1000 then raise exception 'This is not the test database: nothing was changed'; end if;

  for s in select * from (values ('9702','Physics'),('9701','Chemistry'),('9709','Mathematics')) v(code, name) loop
    insert into qb_subjects(code, name) values (s.code, s.name) on conflict (code) do nothing;
  end loop;

  for s in select a2.subject_code code, a2.level lv, a2.name from pp_subject_access a2 where a2.subject_code in ('9702','9701','9709','5054') loop
    insert into qb_components(subject_code, component, name, level, duration_min, total_marks)
      values (s.code, 1, 'Test paper 1', case when s.lv = 'O' then 'O' else 'AS' end, 45, 24) on conflict do nothing;
    insert into qb_papers(subject_code, component, variant, session, year, paper_code, total_marks, question_count)
      values (s.code, 1, 9, 's', 1999, 'TEST-' || s.code || '-1', 24, 12) on conflict (paper_code) do nothing;
    select id into pid from qb_papers where paper_code = 'TEST-' || s.code || '-1';
    for j in 1..3 loop
      insert into qb_topics(subject_code, code, title, level, sort)
        values (s.code, 'T' || j, 'Test topic ' || j, case when s.lv = 'O' then 'O' else 'AS' end, j) on conflict (subject_code, code) do nothing;
    end loop;
    for i in 1..12 loop
      if exists (select 1 from qb_past_questions where paper_id = pid and question_no = i::text) then continue; end if;
      select id into tid from qb_topics where subject_code = s.code and code = 'T' || (1 + (i - 1) % 3);
      a := 3 + i; b := 2 + (i * 7) % 9; kind := case i % 3 when 1 then 'mcq' when 2 then 'numeric' else 'structured' end;
      m := case kind when 'mcq' then 1 when 'numeric' then 2 else 3 end;
      insert into qb_past_questions(paper_id, question_no, part, marks, topic_id, difficulty, difficulty_basis, descriptor, question_type)
        values (pid, i::text, '', m, tid, 1 + i % 5, 'test', 'Made-up question ' || i, kind) returning id into pq;
      insert into qb_question_content(owner_id, past_question_id, code, question_no, part, marks, answer_type, stem_blocks, options, correct_answer, mark_scheme_blocks, solution_blocks)
      select null, pq, q.code, i::text, '', m, kind,
        jsonb_build_array(jsonb_build_object('type','text','md', case kind
          when 'mcq' then format('**Test question.** What is %s + %s?', a, b)
          when 'numeric' then format('**Test question.** A trolley travels %s m in %s s. Work out its average speed in m/s.', a * b, b)
          else format('**Test question.** Explain in your own words why %s is larger than %s, and by how much.', a + b, a) end)),
        case when kind = 'mcq' then jsonb_build_array(
          jsonb_build_object('id','A','blocks',jsonb_build_array(jsonb_build_object('type','text','md',(a + b - 1)::text))), jsonb_build_object('id','B','blocks',jsonb_build_array(jsonb_build_object('type','text','md',(a + b)::text))),
          jsonb_build_object('id','C','blocks',jsonb_build_array(jsonb_build_object('type','text','md',(a + b + 2)::text))), jsonb_build_object('id','D','blocks',jsonb_build_array(jsonb_build_object('type','text','md',(a * b + 1)::text)))) end,
        case kind when 'mcq' then '{"option":"B"}'::jsonb when 'numeric' then jsonb_build_object('value', a, 'unit', 'm/s', 'tolerance', 0.05) end,
        case when kind = 'structured' then jsonb_build_array(
          jsonb_build_object('type','ms_point','mark','B1','md','Says the first number is larger'),
          jsonb_build_object('type','ms_point','mark','M1','md','Subtracts one from the other'),
          jsonb_build_object('type','ms_point','mark','A1','md', format('Difference is %s', b)))
          else jsonb_build_array(jsonb_build_object('type','ms_point','mark','A' || m,'md', case when kind = 'mcq' then 'B' else a::text end)) end,
        jsonb_build_array(jsonb_build_object('type','text','md','Made-up worked answer for the test site.'))
      from qb_past_questions q where q.id = pq;
    end loop;
  end loop;

  -- Twenty made-up students. The addresses end in .invalid, which can never receive mail, and none has a password.
  for i in 1..20 loop
    if exists (select 1 from auth.users where email = 'student' || i || '@test.invalid') then continue; end if;
    uid := gen_random_uuid();
    insert into auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
      values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student' || i || '@test.invalid', '', now(),
              jsonb_build_object('display_name', first[i] || ' Test'), '{"provider":"email","providers":["email"]}', now() - (i || ' days')::interval, now());
    if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'confirmation_token') then
      execute 'update auth.users set confirmation_token = '''', recovery_token = '''', email_change = '''', email_change_token_new = '''' where id = $1' using uid;
    end if;
    update pp_profiles set onboarded_at = now(), subjects = array['9702','9709'], level = 'A', xp = 40 * i, streak = i % 9 where user_id = uid;
  end loop;

  insert into pp_settings(key, value, is_public) values
    ('papers_open', 'true', false), ('app_url', '"https://caiecracker-staging.pages.dev/"', true),
    ('api_url', '"https://aonueytifgvghqfisglr.supabase.co"', false), ('safepay_env', '"sandbox"', false)
  on conflict (key) do update set value = excluded.value;
  perform pp__refresh_part_index();
end $seed$;

-- On the test site only: Sachal's account becomes an admin once its email is confirmed.
create or replace function public.staging__owner_admin() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and exists (select 1 from qb_app_members where user_id = new.id) then
    insert into pp_admins(user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.staging__owner_admin() from public, anon, authenticated;
drop trigger if exists zz_staging_owner_admin on auth.users;
create trigger zz_staging_owner_admin after insert or update of email_confirmed_at on auth.users for each row execute function public.staging__owner_admin();
insert into public.pp_admins(user_id) select m.user_id from public.qb_app_members m join auth.users u on u.id = m.user_id where u.email_confirmed_at is not null on conflict do nothing;
