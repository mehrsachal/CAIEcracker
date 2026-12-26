
create schema if not exists pipeline;
revoke all on schema pipeline from public, anon, authenticated;
create table if not exists pipeline.ingest_tokens (token_sha256 text primary key, note text, created_at timestamptz default now());
insert into pipeline.ingest_tokens values ('719e34b4e48163909f5afdc07315fcc4304a77fd027322f82862c1a8796bb676','past-paper bank bulk loader, Dec 2026') on conflict do nothing;

create or replace function public.qb_ingest_check(token text) returns boolean
language sql stable security definer set search_path = public, extensions, pipeline as $$
  select exists(select 1 from pipeline.ingest_tokens where token_sha256 = encode(extensions.digest(token, 'sha256'), 'hex'))
$$;
revoke execute on function public.qb_ingest_check(text) from public, anon, authenticated;
grant execute on function public.qb_ingest_check(text) to service_role;

-- papers + index rows for papers the earlier index missed (no-op update for existing ones)
create or replace function public.qb_ingest_paper(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare pid int;
begin
  insert into qb_papers(subject_code,component,variant,session,year,paper_code,qp_url,ms_url,er_url,source,question_count,total_marks)
  values (p->>'subject', (p->>'component')::smallint, (p->>'variant')::smallint, p->>'session', (p->>'year')::int, p->>'paper_code',
          p->>'qp_url', p->>'ms_url', p->>'er_url', 'papacambridge', (p->>'question_count')::int, (p->>'total_marks')::int)
  on conflict (paper_code) do update set qp_url=coalesce(excluded.qp_url,qb_papers.qp_url), ms_url=coalesce(excluded.ms_url,qb_papers.ms_url),
     er_url=coalesce(excluded.er_url,qb_papers.er_url),
     question_count=coalesce(qb_papers.question_count, excluded.question_count), total_marks=coalesce(qb_papers.total_marks, excluded.total_marks)
  returning id into pid;
  insert into qb_past_questions(paper_id, question_no, part, marks, page, question_type)
  select pid, q->>'no', coalesce(q->>'part',''), (q->>'marks')::int, (q->>'page')::int, q->>'question_type'
  from jsonb_array_elements(coalesce(p->'questions','[]')) q
  on conflict (paper_id, question_no, part) do update set marks = coalesce(qb_past_questions.marks, excluded.marks),
     page = coalesce(qb_past_questions.page, excluded.page), question_type = coalesce(qb_past_questions.question_type, excluded.question_type);
  return pid;
end $$;

-- content rows (pipeline-owned, owner_id null). Only fields present are overwritten.
create or replace function public.qb_ingest_content(rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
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
      ai_model = coalesce(excluded.ai_model, qb_question_content.ai_model),
      ai_generated_at = coalesce(excluded.ai_generated_at, qb_question_content.ai_generated_at),
      search_text = coalesce(excluded.search_text, qb_question_content.search_text);
    n := n + 1;
  end loop;
  return n;
end $$;

-- topic/difficulty tags written by the classification workers (only fills gaps unless force)
create or replace function public.qb_ingest_tags(rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(rows) loop
    update qb_past_questions pq set
      topic_id = coalesce(pq.topic_id, qb_topic_id(pq.subject_code, r->>'topic_code')),
      difficulty = coalesce(pq.difficulty, (r->>'difficulty')::smallint),
      difficulty_basis = coalesce(pq.difficulty_basis, r->>'difficulty_basis'),
      descriptor = coalesce(pq.descriptor, r->>'descriptor'),
      question_type = coalesce(pq.question_type, r->>'question_type')
    where pq.code = r->>'code';
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.qb_ingest_paper(jsonb), public.qb_ingest_content(jsonb), public.qb_ingest_tags(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_paper(jsonb), public.qb_ingest_content(jsonb), public.qb_ingest_tags(jsonb) to service_role;
