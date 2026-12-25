-- Round 3: server-checked session saving, served-question tracking, paper durations.

-- record what the app served, so only served questions can be saved
create or replace function public.pp__mark_served(p_uid uuid, p_ids int[])
returns void language sql security definer set search_path = public as $$
  insert into pp_served(user_id, past_question_id, served_at)
  select p_uid, x, now() from unnest(p_ids) x
  on conflict (user_id, past_question_id) do update set served_at = now()
$$;
revoke execute on function public.pp__mark_served(uuid,int[]) from public, anon, authenticated;

create or replace function public.app_questions(p_subject text, p_unit_id integer DEFAULT NULL::integer, p_topic_id integer DEFAULT NULL::integer,
  p_dmin integer DEFAULT 1, p_dmax integer DEFAULT 5, p_limit integer DEFAULT 6, p_mode text DEFAULT 'new'::text,
  p_exclude integer[] DEFAULT '{}'::integer[], p_components integer[] DEFAULT NULL::integer[], p_kind text DEFAULT NULL::text)
returns setof jsonb language plpgsql volatile security definer set search_path = public as $$
declare uid uuid := auth.uid(); ids int[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  with last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = uid
    order by a.past_question_id, a.created_at desc
  ), pool as (
    select pq.id, lt.correct, lt.created_at as tried_at
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    left join last_try lt on lt.past_question_id = pq.id
    where c.owner_id is null and c.stem_blocks is not null
      and coalesce(nullif(pq.marks, 0), nullif(c.marks, 0)) is not null
      and (p_subject is null or pq.subject_code = p_subject)
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and (p_components is null or cardinality(p_components) = 0 or pq.component = any(p_components))
      and (p_kind is null or (p_kind = 'mcq' and c.answer_type = 'mcq') or (p_kind = 'written' and coalesce(c.answer_type,'') <> 'mcq'))
      and not (pq.id = any(coalesce(p_exclude, '{}')))
      and (p_mode <> 'mistakes' or lt.correct = false)
  ), picked as (
    select p.id, row_number() over (order by (p.tried_at is not null), (p.correct is true), random()) rn
    from pool p
    limit greatest(1, least(p_limit, 40))
  )
  select array_agg(id order by rn) into ids from picked;
  if ids is null then return; end if;
  perform pp__mark_served(uid, ids);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $$;

create or replace function public.app_paper(p_paper_code text)
returns setof jsonb language plpgsql volatile security definer set search_path = public as $$
declare uid uuid := auth.uid(); ids int[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  select array_agg(id order by ord) into ids from (
    select pq.id, row_number() over (order by nullif(regexp_replace(pq.question_no, '\D', '', 'g'), '')::int nulls last, pq.code) ord
    from qb_papers p join qb_past_questions pq on pq.paper_id = p.id
    join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
    where p.paper_code = p_paper_code or p.cie_code = p_paper_code
  ) s;
  if ids is null then return; end if;
  perform pp__mark_served(uid, ids);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $$;

drop function if exists public.app_papers(text);
create function public.app_papers(p_subject text)
returns table(paper_id integer, paper_code text, cie_code text, year integer, session text, session_label text,
              component smallint, variant smallint, parts integer, ready_parts integer, total_marks integer,
              ready_marks integer, duration_min integer, component_name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.paper_code, p.cie_code, p.year, p.session, p.session_label, p.component, p.variant,
         count(distinct pq.code)::int,
         count(distinct c.code)::int,
         coalesce(p.total_marks, 0)::int,
         coalesce(sum(pq.marks) filter (where c.code is not null),0)::int,
         -- 9709 papers before 2020 used a different paper numbering
         case when p.subject_code = '9709' and p.year < 2020 then
                case p.component when 1 then 105 when 3 then 105 else 75 end
              else max(k.duration_min) end::int,
         case when p.subject_code = '9709' and p.year < 2020 then
                case p.component when 1 then 'Pure Mathematics 1' when 2 then 'Pure Mathematics 2' when 3 then 'Pure Mathematics 3'
                  when 4 then 'Mechanics 1' when 5 then 'Mechanics 2 (old syllabus)' when 6 then 'Probability & Statistics 1'
                  when 7 then 'Probability & Statistics 2' end
              else max(k.name) end
  from qb_papers p
  join qb_past_questions pq on pq.paper_id = p.id
  left join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
  left join qb_components k on k.subject_code = p.subject_code and k.component = p.component
  where p.subject_code = p_subject and auth.uid() is not null
  group by p.id
  order by p.year desc, p.session desc, p.component, p.variant
$$;
revoke execute on function public.app_papers(text) from public, anon;
grant execute on function public.app_papers(text) to authenticated;

-- Save a finished session. The server decides the marks it can check:
-- multiple choice is re-marked from the answer key, AI-checked parts use the stored AI mark,
-- only questions the app served in the last 12 hours count, skips earn nothing, and the
-- study date must be today or yesterday in the user's time zone.
drop function if exists public.pp_complete_session(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date);
create function public.pp_complete_session(p_mode text, p_subject text, p_attempts jsonb, p_unit_id integer DEFAULT NULL,
  p_topic_id integer DEFAULT NULL, p_dmin integer DEFAULT NULL, p_dmax integer DEFAULT NULL, p_paper_code text DEFAULT NULL,
  p_started_at timestamptz DEFAULT NULL, p_local_date date DEFAULT NULL)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  today date;
  d date;
  tot numeric := 0; mx numeric := 0; n_tried int := 0; n_all int := 0;
  v_xp int; prof pp_profiles; prev_streak int; new_streak int;
  rewards jsonb := '[]'::jsonb; k text; amt int; got int;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_mode not in ('lesson','paper','review','weak') then raise exception 'bad mode'; end if;
  if jsonb_typeof(p_attempts) <> 'array' or jsonb_array_length(p_attempts) = 0 or jsonb_array_length(p_attempts) > 200 then
    raise exception 'attempts must be a non-empty array';
  end if;

  perform pp__setup_user(uid, null);
  today := pp__today(uid);
  d := least(greatest(coalesce(p_local_date, today), today - 1), today);

  insert into pp_sessions(user_id, mode, subject_code, unit_id, topic_id, difficulty_min, difficulty_max, paper_code, started_at, local_date)
  values (uid, p_mode, p_subject, p_unit_id, p_topic_id, p_dmin, p_dmax, p_paper_code,
          least(coalesce(p_started_at, now()), now()), d)
  returning id into sid;

  with a as (
    select distinct on ((x->>'past_question_id')::int) x, (x->>'past_question_id')::int as pqid
    from jsonb_array_elements(p_attempts) x
    where (x->>'past_question_id') ~ '^\d{1,9}$'
  ), q as (
    select a.x, pq.*, c.answer_type, c.correct_answer,
           coalesce(nullif(pq.marks,0), nullif(c.marks,0), 1)::numeric as mmax,
           coalesce(t.parent_id, t.id) as unit,
           ai.marks_awarded as ai_marks, ai.id as ai_id
    from a
    join pp_served s on s.user_id = uid and s.past_question_id = a.pqid and s.served_at > now() - interval '12 hours'
    join qb_past_questions pq on pq.id = a.pqid
    left join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null
    left join qb_topics t on t.id = pq.topic_id
    left join pp_ai_checks ai on ai.user_id = uid and ai.past_question_id = pq.id and ai.status = 'done'
         and (a.x->>'ai_check_id') ~ '^[0-9a-f-]{36}$' and ai.id = (a.x->>'ai_check_id')::uuid
  ), marked as (
    select q.*,
      (q.x->'answer' is null or jsonb_typeof(q.x->'answer') = 'null'
         or (jsonb_typeof(q.x->'answer') = 'string' and btrim(q.x->>'answer') = ''))
       and coalesce((q.x->>'marks_awarded')::numeric, 0) = 0 as is_skip,
      case
        when q.answer_type = 'mcq' and q.correct_answer ? 'option' then
          case when upper(coalesce(q.x->'answer'->>'option', '')) = upper(q.correct_answer->>'option') then q.mmax else 0 end
        when q.ai_id is not null then least(q.ai_marks, q.mmax)
        else least(greatest(coalesce((q.x->>'marks_awarded')::numeric, 0), 0), q.mmax)
      end as m,
      case when q.answer_type = 'mcq' and q.correct_answer ? 'option' then 'auto'
           when q.ai_id is not null then 'ai' else 'self' end as method
    from q
  )
  insert into pp_attempts(user_id, session_id, past_question_id, code, subject_code, topic_id, unit_id, difficulty, question_type,
                          marks_awarded, marks_max, correct, answer, time_ms, marking_method, ai_check_id, skipped)
  select uid, sid, id, code, subject_code, topic_id, unit, difficulty, question_type,
         case when is_skip then 0 else m end, mmax, (not is_skip) and m >= mmax,
         x->'answer', least(greatest(nullif(x->>'time_ms','')::numeric, 0), 86400000)::int,
         method, ai_id, is_skip
  from marked;

  delete from pp_served s using pp_attempts a
  where a.session_id = sid and s.user_id = uid and s.past_question_id = a.past_question_id;

  select coalesce(sum(marks_awarded),0), coalesce(sum(marks_max),0), count(*) filter (where not skipped), count(*)
  into tot, mx, n_tried, n_all from pp_attempts where session_id = sid;

  if n_all = 0 then
    delete from pp_sessions where id = sid;
    raise exception 'These questions have expired. Start a new quiz to save your progress.' using errcode = 'P0001';
  end if;

  v_xp := (tot * 2)::int
        + case when p_mode = 'paper' and n_tried * 2 >= n_all then 25
               when p_mode <> 'paper' and n_tried >= 3 then 5 else 0 end
        + case when n_tried >= 3 and mx > 0 and tot = mx then 5 else 0 end;
  update pp_sessions set marks_awarded = tot, marks_max = mx, xp_earned = v_xp, finished_at = now() where id = sid;

  select * into prof from pp_profiles where user_id = uid for update;
  prev_streak := case when prof.last_active in (d, d - 1) then coalesce(prof.streak, 0) else 0 end;
  if n_tried > 0 then
    new_streak := case
      when prof.last_active = d then greatest(prof.streak, 1)
      when prof.last_active = d - 1 then prof.streak + 1
      when prof.last_active > d then prof.streak
      else 1 end;
    update pp_profiles p set xp = p.xp + v_xp, streak = new_streak, best_streak = greatest(p.best_streak, new_streak),
           last_active = greatest(coalesce(p.last_active, d), d), updated_at = now()
    where p.user_id = uid returning * into prof;

    -- streak milestone rewards, once per streak run
    for k, amt in select key, (value #>> '{}')::int from jsonb_each(coalesce(pp__setting('streak_rewards'), '{}'))
                  where key ~ '^\d+$' and jsonb_typeof(value) = 'number' loop
      if prev_streak < k::int and new_streak >= k::int and amt > 0 then
        got := pp__grant_reward(uid, 'streak:' || k || ':' || (d - new_streak + 1), amt, k || '-day streak');
        if got > 0 then rewards := rewards || jsonb_build_object('streak', k::int, 'credits', got); end if;
      end if;
    end loop;
  else
    update pp_profiles p set xp = p.xp + v_xp, updated_at = now() where p.user_id = uid returning * into prof;
  end if;

  return jsonb_build_object('session_id', sid, 'marks_awarded', tot, 'marks_max', mx, 'xp_earned', v_xp,
    'saved', n_all, 'sent', jsonb_array_length(p_attempts), 'profile', to_jsonb(prof), 'rewards', rewards,
    'credits', (select balance from pp_wallets where user_id = uid));
end $$;
revoke execute on function public.pp_complete_session(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date) from public, anon;
grant execute on function public.pp_complete_session(text,text,jsonb,integer,integer,integer,integer,text,timestamptz,date) to authenticated;

-- these read only the caller's data or content behind sign-in
revoke execute on function public.app_questions(text,integer,integer,integer,integer,integer,text,integer[],integer[],text) from public, anon;
grant execute on function public.app_questions(text,integer,integer,integer,integer,integer,text,integer[],integer[],text) to authenticated;
revoke execute on function public.app_paper(text) from public, anon;
grant execute on function public.app_paper(text) to authenticated;
