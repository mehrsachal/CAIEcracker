do $do$
declare d text;
begin
  d := pg_get_functiondef('public.pp_complete_session(text,text,jsonb,int,int,int,int,text,timestamptz,date)'::regprocedure);
  d := replace(d, 'coalesce(pq.marks,1)', 'coalesce(nullif(pq.marks,0), nullif(c.marks,0), 1)');
  d := replace(d, 'left join qb_topics t on t.id = pq.topic_id;', 'left join qb_topics t on t.id = pq.topic_id left join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null;');
  execute d;
end $do$;
update pp_attempts set marks_max = 1, marks_awarded = 1, correct = true
 where past_question_id = 37019 and marks_max = 0 and answer->>'option' is not null;
update pp_sessions s set marks_awarded = x.a, marks_max = x.m
 from (select session_id, sum(marks_awarded) a, sum(marks_max) m from pp_attempts group by session_id) x
 where x.session_id = s.id and (s.marks_awarded <> x.a or s.marks_max <> x.m);