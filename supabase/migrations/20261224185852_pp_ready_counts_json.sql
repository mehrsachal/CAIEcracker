drop function if exists public.app_ready_counts();
create or replace function public.app_ready_counts()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(subject_code, topic_id, unit_id, difficulty, component, is_mcq, n)), '[]'::jsonb)
  from (
    select pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id) unit_id, pq.difficulty, pq.component,
           (c.answer_type = 'mcq') is_mcq, count(*)::int n
    from qb_question_content c
    join qb_past_questions pq on pq.code = c.code
    left join qb_topics t on t.id = pq.topic_id
    where c.owner_id is null and c.stem_blocks is not null
    group by 1,2,3,4,5,6) x
$$;
grant execute on function public.app_ready_counts() to anon, authenticated;