-- Compliance register (security review 2): paper and question metadata only for signed-in accounts,
-- and source links never sent to the app.
alter policy "content readable by everyone" on public.qb_subjects to authenticated;
alter policy "content readable by everyone" on public.qb_components to authenticated;
alter policy "content readable by everyone" on public.qb_topics to authenticated;
alter policy "content readable by everyone" on public.qb_units to authenticated;
alter policy "content readable by everyone" on public.qb_items to authenticated;
alter policy "content readable by everyone" on public.qb_papers to authenticated;
alter policy "owner_only subjects hidden" on public.qb_papers to authenticated;
alter policy "content readable by everyone" on public.qb_achievements to authenticated;
alter policy "content readable by everyone" on public.qb_past_questions to authenticated;
alter policy "owner_only subjects hidden" on public.qb_past_questions to authenticated;
alter policy "content readable by everyone" on public.qb_mock_templates to authenticated;

create or replace function public.app__part_json(p_pq integer)
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select (to_jsonb(b) - 'search_tsv' - 'search_text' - 'owner_id' - 'qp_url' - 'ms_url' - 'er_url') || jsonb_build_object(
      'past_question_id', pq.id,
      'topic_id', pq.topic_id,
      'unit_id', coalesce(t.parent_id, t.id),
      'unit_title', u.title,
      'descriptor', pq.descriptor,
      'ref_blocks', public.app__ref_blocks(pq.id),
      'earlier_blocks', public.app__earlier_blocks(pq.id))
  from qb_past_questions pq
  join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id)
  join qb_question_bank b on b.code = c.code and public.pp__bank_owner_ok(b.owner_id) and b.stem_blocks is not null
  left join qb_topics t on t.id = pq.topic_id
  left join qb_topics u on u.id = coalesce(t.parent_id, t.id)
  where pq.id = p_pq
  limit 1
$function$;

-- Source links are still in qb_papers; the app reads papers only through server functions.
revoke select on public.qb_papers from anon, authenticated;
