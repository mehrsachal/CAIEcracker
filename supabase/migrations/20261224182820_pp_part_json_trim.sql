create or replace function public.app__part_json(p_pq int)
returns jsonb language sql stable security definer set search_path = public as $$
  select (to_jsonb(b) - 'search_tsv' - 'search_text' - 'owner_id') || jsonb_build_object(
      'topic_id', pq.topic_id,
      'unit_id', coalesce(t.parent_id, t.id),
      'unit_title', u.title,
      'descriptor', pq.descriptor)
  from qb_question_bank b
  join qb_past_questions pq on pq.id = b.past_question_id
  left join qb_topics t on t.id = pq.topic_id
  left join qb_topics u on u.id = coalesce(t.parent_id, t.id)
  where b.past_question_id = p_pq and b.owner_id is null
  limit 1
$$;
revoke all on function public.app__part_json(int) from public, anon, authenticated;