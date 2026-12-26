CREATE OR REPLACE FUNCTION public.qb_ingest_paper(p jsonb)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare pid int;
begin
  insert into qb_papers(subject_code,component,variant,session,year,paper_code,qp_url,ms_url,er_url,source,question_count,total_marks)
  values (p->>'subject', (p->>'component')::smallint, (p->>'variant')::smallint, p->>'session', (p->>'year')::int, p->>'paper_code',
          p->>'qp_url', p->>'ms_url', p->>'er_url', 'papacambridge', (p->>'question_count')::int, (p->>'total_marks')::int)
  on conflict (paper_code) do update set qp_url=coalesce(excluded.qp_url,qb_papers.qp_url), ms_url=coalesce(excluded.ms_url,qb_papers.ms_url),
     er_url=coalesce(excluded.er_url,qb_papers.er_url),
     question_count=coalesce(qb_papers.question_count, excluded.question_count), total_marks=coalesce(qb_papers.total_marks, excluded.total_marks)
  returning id into pid;
  -- skip parts already indexed under another bracket style, e.g. "a(i)" vs "(a)(i)"
  insert into qb_past_questions(paper_id, question_no, part, marks, page, question_type)
  select pid, q->>'no', coalesce(q->>'part',''), (q->>'marks')::int, (q->>'page')::int, q->>'question_type'
  from jsonb_array_elements(coalesce(p->'questions','[]')) q
  where not exists (select 1 from qb_past_questions x where x.paper_id = pid and x.question_no = q->>'no'
                    and regexp_replace(x.part, '[()]', '', 'g') = regexp_replace(coalesce(q->>'part',''), '[()]', '', 'g')
                    and x.part <> coalesce(q->>'part',''))
  on conflict (paper_id, question_no, part) do update set marks = coalesce(qb_past_questions.marks, excluded.marks),
     page = coalesce(qb_past_questions.page, excluded.page), question_type = coalesce(qb_past_questions.question_type, excluded.question_type);
  return pid;
end $function$;
revoke all on function public.qb_ingest_paper(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_paper(jsonb) to service_role;