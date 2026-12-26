create or replace function public.qb_keep_blocks(old jsonb, new jsonb, has_new boolean) returns jsonb
language sql immutable as $$
  select case
    when not has_new then old
    when old @> '[{"src":"extracted"}]' and not coalesce(new,'[]') @> '[{"src":"extracted"}]' then old
    else coalesce(new,'[]') end
$$;

CREATE OR REPLACE FUNCTION public.qb_ingest_content(rows jsonb)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(rows) loop
    insert into qb_question_content(owner_id, code, question_no, part, answer_type, context_blocks, stem_blocks, options, options_layout,
      correct_answer, mark_scheme_blocks, solution_blocks, examiner_comment_blocks, marks, page, source_file, ai_model, ai_generated_at, search_text)
    values (null, r->>'code', r->>'question_no', r->>'part', r->>'answer_type', coalesce(r->'context_blocks','[]'), coalesce(r->'stem_blocks','[]'),
      r->'options', r->>'options_layout', r->'correct_answer', coalesce(r->'mark_scheme_blocks','[]'), coalesce(r->'solution_blocks','[]'),
      coalesce(r->'examiner_comment_blocks','[]'), (r->>'marks')::int, (r->>'page')::int, r->>'source_file', r->>'ai_model',
      case when r ? 'ai_model' then now() end, r->>'search_text')
    on conflict (code) where owner_id is null do update set
      question_no = coalesce(excluded.question_no, qb_question_content.question_no),
      part = coalesce(excluded.part, qb_question_content.part),
      answer_type = coalesce(excluded.answer_type, qb_question_content.answer_type),
      context_blocks = qb_keep_blocks(qb_question_content.context_blocks, excluded.context_blocks, r ? 'context_blocks'),
      stem_blocks = qb_keep_blocks(qb_question_content.stem_blocks, excluded.stem_blocks, r ? 'stem_blocks'),
      options = case when not (r ? 'options') then qb_question_content.options
                     when qb_question_content.options @> '[{"src":"extracted"}]' and not coalesce(excluded.options,'[]') @> '[{"src":"extracted"}]' then qb_question_content.options
                     else excluded.options end,
      options_layout = case when qb_question_content.options @> '[{"src":"extracted"}]' and not coalesce(excluded.options,'[]') @> '[{"src":"extracted"}]' then qb_question_content.options_layout
                     else coalesce(excluded.options_layout, qb_question_content.options_layout) end,
      correct_answer = case when r ? 'correct_answer' then excluded.correct_answer else qb_question_content.correct_answer end,
      mark_scheme_blocks = qb_keep_blocks(qb_question_content.mark_scheme_blocks, excluded.mark_scheme_blocks, r ? 'mark_scheme_blocks'),
      solution_blocks = case when r ? 'solution_blocks' then excluded.solution_blocks else qb_question_content.solution_blocks end,
      examiner_comment_blocks = case when r ? 'examiner_comment_blocks' then excluded.examiner_comment_blocks else qb_question_content.examiner_comment_blocks end,
      marks = coalesce(excluded.marks, qb_question_content.marks),
      page = coalesce(excluded.page, qb_question_content.page),
      source_file = coalesce(excluded.source_file, qb_question_content.source_file),
      ai_model = coalesce(excluded.ai_model, qb_question_content.ai_model),
      ai_generated_at = coalesce(excluded.ai_generated_at, qb_question_content.ai_generated_at),
      search_text = case when qb_question_content.stem_blocks @> '[{"src":"extracted"}]' and excluded.search_text is not null and not (r ? 'extracted') then qb_question_content.search_text
                         else coalesce(excluded.search_text, qb_question_content.search_text) end;
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke all on function public.qb_ingest_content(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_content(jsonb) to service_role;