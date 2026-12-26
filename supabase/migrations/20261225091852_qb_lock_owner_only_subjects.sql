-- The account that owns "owner_only" subjects (Sachal). Private schema.
create table if not exists pipeline.restricted_owner(user_id uuid primary key);
insert into pipeline.restricted_owner select m.user_id from public.qb_app_members m join auth.users u on u.id = m.user_id
  where lower(u.email) = 'mehrsachal@gmail.com' on conflict do nothing;

create or replace function public.qb_subject_owner(code text) returns uuid language sql stable security definer set search_path = public, pipeline as $$
  select case when (select s.access from public.qb_subjects s where s.code = split_part(qb_subject_owner.code, '/', 1)) = 'owner_only'
              then (select user_id from pipeline.restricted_owner limit 1) end
$$;
revoke all on function public.qb_subject_owner(text) from public, anon, authenticated;

-- Content of owner_only subjects is stored as Sachal's own rows (owner_id = his uid), never as shared pipeline rows.
CREATE OR REPLACE FUNCTION public.qb_ingest_content(rows jsonb)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare r jsonb; n int := 0; own uuid;
begin
  for r in select * from jsonb_array_elements(rows) loop
    own := public.qb_subject_owner(r->>'code');
    if own is null and (select access from qb_subjects where code = split_part(r->>'code','/',1)) = 'owner_only' then
      raise exception 'owner_only subject without owner for %', r->>'code';
    end if;
    if own is null then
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
    else
      insert into qb_question_content(owner_id, code, question_no, part, answer_type, context_blocks, stem_blocks, options, options_layout,
        correct_answer, mark_scheme_blocks, solution_blocks, examiner_comment_blocks, marks, page, source_file, ai_model, ai_generated_at, search_text)
      values (own, r->>'code', r->>'question_no', r->>'part', r->>'answer_type', coalesce(r->'context_blocks','[]'), coalesce(r->'stem_blocks','[]'),
        r->'options', r->>'options_layout', r->'correct_answer', coalesce(r->'mark_scheme_blocks','[]'), coalesce(r->'solution_blocks','[]'),
        coalesce(r->'examiner_comment_blocks','[]'), (r->>'marks')::int, (r->>'page')::int, r->>'source_file', r->>'ai_model',
        case when r ? 'ai_model' then now() end, r->>'search_text')
      on conflict (owner_id, code) do update set
        question_no = coalesce(excluded.question_no, qb_question_content.question_no),
        part = coalesce(excluded.part, qb_question_content.part),
        answer_type = coalesce(excluded.answer_type, qb_question_content.answer_type),
        context_blocks = case when r ? 'context_blocks' then excluded.context_blocks else qb_question_content.context_blocks end,
        stem_blocks = case when r ? 'stem_blocks' then excluded.stem_blocks else qb_question_content.stem_blocks end,
        options = case when r ? 'options' then excluded.options else qb_question_content.options end,
        options_layout = coalesce(excluded.options_layout, qb_question_content.options_layout),
        correct_answer = case when r ? 'correct_answer' then excluded.correct_answer else qb_question_content.correct_answer end,
        mark_scheme_blocks = case when r ? 'mark_scheme_blocks' then excluded.mark_scheme_blocks else qb_question_content.mark_scheme_blocks end,
        solution_blocks = case when r ? 'solution_blocks' then excluded.solution_blocks else qb_question_content.solution_blocks end,
        examiner_comment_blocks = case when r ? 'examiner_comment_blocks' then excluded.examiner_comment_blocks else qb_question_content.examiner_comment_blocks end,
        marks = coalesce(excluded.marks, qb_question_content.marks),
        page = coalesce(excluded.page, qb_question_content.page),
        source_file = coalesce(excluded.source_file, qb_question_content.source_file),
        search_text = coalesce(excluded.search_text, qb_question_content.search_text);
    end if;
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke all on function public.qb_ingest_content(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_content(jsonb) to service_role;

-- Move the trial rows already loaded for owner_only subjects to Sachal's ownership.
update public.qb_question_content c set owner_id = (select user_id from pipeline.restricted_owner limit 1)
where c.owner_id is null and exists (select 1 from public.qb_subjects s where s.code = split_part(c.code,'/',1) and s.access = 'owner_only');

-- Index tables: rows of owner_only subjects are hidden from everyone except app members (Sachal).
drop policy if exists "owner_only subjects hidden" on public.qb_papers;
create policy "owner_only subjects hidden" on public.qb_papers as restrictive for select to anon, authenticated
  using (not exists (select 1 from public.qb_subjects s where s.code = qb_papers.subject_code and s.access = 'owner_only') or (select public.qb_is_member()));
drop policy if exists "owner_only subjects hidden" on public.qb_past_questions;
create policy "owner_only subjects hidden" on public.qb_past_questions as restrictive for select to anon, authenticated
  using (not exists (select 1 from public.qb_subjects s where s.code = qb_past_questions.subject_code and s.access = 'owner_only') or (select public.qb_is_member()));

-- Storage: the broad "any signed-in app user" read of pipeline/* no longer covers owner_only subjects' folders.
drop policy if exists "qb images: app users read pipeline" on storage.objects;
create policy "qb images: app users read pipeline" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = 'pipeline'
         and not exists (select 1 from public.qb_subjects s where s.code = (storage.foldername(name))[2] and s.access = 'owner_only'));