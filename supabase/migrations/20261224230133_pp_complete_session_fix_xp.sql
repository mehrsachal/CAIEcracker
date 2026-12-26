
create or replace function public.pp_complete_session(
  p_mode text, p_subject text, p_attempts jsonb,
  p_unit_id int default null, p_topic_id int default null, p_dmin int default null, p_dmax int default null,
  p_paper_code text default null, p_started_at timestamptz default null, p_local_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  sid uuid;
  d date := coalesce(p_local_date, current_date);
  tot numeric := 0; mx numeric := 0; v_xp int; prof pp_profiles;
  new_streak int;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_mode not in ('lesson','paper','review','weak') then raise exception 'bad mode'; end if;
  if jsonb_typeof(p_attempts) <> 'array' or jsonb_array_length(p_attempts) = 0 or jsonb_array_length(p_attempts) > 200 then
    raise exception 'attempts must be a non-empty array';
  end if;

  insert into pp_sessions(user_id, mode, subject_code, unit_id, topic_id, difficulty_min, difficulty_max, paper_code, started_at, local_date)
  values (uid, p_mode, p_subject, p_unit_id, p_topic_id, p_dmin, p_dmax, p_paper_code, coalesce(p_started_at, now()), d)
  returning id into sid;

  insert into pp_attempts(user_id, session_id, past_question_id, code, subject_code, topic_id, unit_id, difficulty, question_type,
                          marks_awarded, marks_max, correct, answer, time_ms)
  select uid, sid, pq.id, pq.code, pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id), pq.difficulty, pq.question_type,
         least(greatest(coalesce((a->>'marks_awarded')::numeric,0),0), coalesce(pq.marks,1)),
         coalesce(pq.marks,1),
         least(greatest(coalesce((a->>'marks_awarded')::numeric,0),0), coalesce(pq.marks,1)) >= coalesce(pq.marks,1),
         a->'answer',
         nullif(a->>'time_ms','')::int
  from jsonb_array_elements(p_attempts) a
  join qb_past_questions pq on pq.id = (a->>'past_question_id')::int
  left join qb_topics t on t.id = pq.topic_id;

  select coalesce(sum(marks_awarded),0), coalesce(sum(marks_max),0) into tot, mx from pp_attempts where session_id = sid;
  v_xp := (tot * 2)::int + case p_mode when 'paper' then 25 else 5 end
        + case when mx > 0 and tot = mx then 5 else 0 end;
  update pp_sessions set marks_awarded = tot, marks_max = mx, xp_earned = v_xp, finished_at = now() where id = sid;

  insert into pp_profiles(user_id) values (uid) on conflict (user_id) do nothing;
  select * into prof from pp_profiles where user_id = uid for update;
  new_streak := case
    when prof.last_active = d then greatest(prof.streak, 1)
    when prof.last_active = d - 1 then prof.streak + 1
    else 1 end;
  update pp_profiles p set xp = p.xp + v_xp, streak = new_streak, best_streak = greatest(p.best_streak, new_streak),
         last_active = greatest(coalesce(p.last_active, d), d), updated_at = now()
  where p.user_id = uid
  returning * into prof;

  return jsonb_build_object('session_id', sid, 'marks_awarded', tot, 'marks_max', mx, 'xp_earned', v_xp, 'profile', to_jsonb(prof));
end $$;
revoke all on function public.pp_complete_session(text,text,jsonb,int,int,int,int,text,timestamptz,date) from public, anon;
grant execute on function public.pp_complete_session(text,text,jsonb,int,int,int,int,text,timestamptz,date) to authenticated;
