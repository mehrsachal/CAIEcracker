
-- Loaders used by the content pipeline (service role / postgres only)
create or replace function public.qb_import_syllabus(doc jsonb) returns text
language plpgsql set search_path = public as $$
declare s jsonb := doc->'subject'; c jsonb; t jsonb; n_t int := 0; code_ text := doc->'subject'->>'code';
begin
  insert into qb_subjects(code,name,syllabus_years,syllabus_url)
  values (code_, s->>'name', s->>'syllabus_years', s->>'syllabus_url')
  on conflict (code) do update set name=excluded.name, syllabus_years=excluded.syllabus_years, syllabus_url=excluded.syllabus_url;

  for c in select * from jsonb_array_elements(coalesce(doc->'components','[]')) loop
    insert into qb_components(subject_code,component,name,level,duration_min,total_marks,question_format,weighting,structure)
    values (code_, (c->>'component')::smallint, c->>'name', c->>'level', (c->>'duration_min')::int, (c->>'total_marks')::int,
            c->>'question_format', c->>'weighting', coalesce(c->'structure','{}'))
    on conflict (subject_code,component) do update set name=excluded.name, level=excluded.level, duration_min=excluded.duration_min,
      total_marks=excluded.total_marks, question_format=excluded.question_format, weighting=excluded.weighting, structure=excluded.structure;
  end loop;

  -- pass 1: rows; pass 2: parents
  for t in select * from jsonb_array_elements(coalesce(doc->'topics','[]')) loop
    insert into qb_topics(subject_code,code,title,level,description,sort)
    values (code_, t->>'code', t->>'title', t->>'level', t->>'description', coalesce((t->>'sort')::int,0))
    on conflict (subject_code,code) do update set title=excluded.title, level=excluded.level, description=excluded.description, sort=excluded.sort;
    n_t := n_t + 1;
  end loop;
  update qb_topics ch set parent_id = p.id
  from jsonb_array_elements(coalesce(doc->'topics','[]')) j, qb_topics p
  where ch.subject_code = code_ and ch.code = j->>'code' and p.subject_code = code_ and p.code = j->>'parent';
  return format('%s: %s topics', code_, n_t);
end $$;

create or replace function public.qb_topic_id(subj text, tcode text) returns int
language sql stable set search_path = public as $$
  select id from qb_topics where subject_code = subj and code = tcode
$$;

create or replace function public.qb_topic_ids(subj text, codes jsonb) returns int[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(t.id), '{}') from jsonb_array_elements_text(coalesce(codes,'[]')) c join qb_topics t on t.subject_code = subj and t.code = c
$$;

-- doc: {"subject":"9702","topic_code":"3.1","units":[{"key":"u1","title","description","tier","xp_reward","icon","items":[{...}]}]}
create or replace function public.qb_import_items(doc jsonb) returns text
language plpgsql set search_path = public as $$
declare subj text := doc->>'subject'; tcode text := doc->>'topic_code'; tid int; u jsonb; it jsonb;
  uid_ int; uslug text; ui int := 0; ii int; n_items int := 0; n_units int := 0;
begin
  tid := qb_topic_id(subj, tcode);
  if tid is null then raise exception 'unknown topic % %', subj, tcode; end if;
  for u in select * from jsonb_array_elements(doc->'units') loop
    ui := ui + 1;
    uslug := subj || '-' || tcode || '-' || coalesce(u->>'key', 'u'||ui);
    insert into qb_units(subject_code,topic_id,slug,title,description,tier,sort,xp_reward,icon)
    values (subj, tid, uslug, u->>'title', u->>'description', coalesce((u->>'tier')::smallint,1),
            coalesce((u->>'sort')::int, ui), coalesce((u->>'xp_reward')::int,20), u->>'icon')
    on conflict (slug) do update set title=excluded.title, description=excluded.description, tier=excluded.tier,
      sort=excluded.sort, xp_reward=excluded.xp_reward, icon=excluded.icon
    returning id into uid_;
    n_units := n_units + 1;
    ii := 0;
    for it in select * from jsonb_array_elements(u->'items') loop
      ii := ii + 1;
      insert into qb_items(slug,subject_code,topic_id,secondary_topic_ids,unit_id,sort,item_type,difficulty,xp,prompt,payload,steps,
        hint,solution,explanation,common_mistakes,diagram_svg,diagram_data,marks,component_hint,est_seconds,tags,exam_style)
      values (uslug || '-i' || lpad(ii::text,2,'0'), subj, tid, qb_topic_ids(subj, it->'secondary_topic_codes'), uid_, ii,
        (it->>'item_type')::qb_item_type, (it->>'difficulty')::smallint, coalesce((it->>'xp')::int,10), it->>'prompt',
        coalesce(it->'payload','{}'), it->'steps', it->>'hint', it->>'solution', it->>'explanation', it->>'common_mistakes',
        it->>'diagram_svg', it->'diagram_data', (it->>'marks')::smallint, (it->>'component_hint')::smallint,
        coalesce((it->>'est_seconds')::int,60),
        coalesce((select array_agg(x) from jsonb_array_elements_text(it->'tags') x),'{}'),
        coalesce((it->>'exam_style')::boolean,false))
      on conflict (slug) do update set topic_id=excluded.topic_id, secondary_topic_ids=excluded.secondary_topic_ids, unit_id=excluded.unit_id,
        sort=excluded.sort, item_type=excluded.item_type, difficulty=excluded.difficulty, xp=excluded.xp, prompt=excluded.prompt,
        payload=excluded.payload, steps=excluded.steps, hint=excluded.hint, solution=excluded.solution, explanation=excluded.explanation,
        common_mistakes=excluded.common_mistakes, diagram_svg=excluded.diagram_svg, diagram_data=excluded.diagram_data, marks=excluded.marks,
        component_hint=excluded.component_hint, est_seconds=excluded.est_seconds, tags=excluded.tags, exam_style=excluded.exam_style;
      n_items := n_items + 1;
    end loop;
  end loop;
  return format('%s %s: %s units, %s items', subj, tcode, n_units, n_items);
end $$;

-- doc: {"subject":"9702","papers":[{"paper_code","component","variant","session","year","qp_url","ms_url","total_marks","questions":[{"no","part","marks","page","topic_code","secondary_topic_codes","difficulty","difficulty_basis","descriptor","question_type"}]}]}
create or replace function public.qb_import_papers(doc jsonb) returns text
language plpgsql set search_path = public as $$
declare subj text := doc->>'subject'; p jsonb; q jsonb; pid int; np int := 0; nq int := 0;
begin
  for p in select * from jsonb_array_elements(doc->'papers') loop
    insert into qb_papers(subject_code,component,variant,session,year,paper_code,qp_url,ms_url,source,question_count,total_marks)
    values (subj, (p->>'component')::smallint, (p->>'variant')::smallint, p->>'session', (p->>'year')::int, p->>'paper_code',
            p->>'qp_url', p->>'ms_url', coalesce(p->>'source','papacambridge'), jsonb_array_length(coalesce(p->'questions','[]')), (p->>'total_marks')::int)
    on conflict (paper_code) do update set qp_url=excluded.qp_url, ms_url=excluded.ms_url, question_count=excluded.question_count,
      total_marks=excluded.total_marks, indexed_at=now()
    returning id into pid;
    np := np + 1;
    for q in select * from jsonb_array_elements(coalesce(p->'questions','[]')) loop
      insert into qb_past_questions(paper_id,question_no,part,marks,page,topic_id,secondary_topic_ids,difficulty,difficulty_basis,descriptor,question_type)
      values (pid, q->>'no', coalesce(q->>'part',''), (q->>'marks')::int, (q->>'page')::int, qb_topic_id(subj, q->>'topic_code'),
              qb_topic_ids(subj, q->'secondary_topic_codes'), (q->>'difficulty')::smallint, q->>'difficulty_basis', q->>'descriptor', q->>'question_type')
      on conflict (paper_id,question_no,part) do update set marks=excluded.marks, page=excluded.page, topic_id=excluded.topic_id,
        secondary_topic_ids=excluded.secondary_topic_ids, difficulty=excluded.difficulty, difficulty_basis=excluded.difficulty_basis,
        descriptor=excluded.descriptor, question_type=excluded.question_type;
      nq := nq + 1;
    end loop;
  end loop;
  return format('%s: %s papers, %s questions', subj, np, nq);
end $$;

revoke execute on function public.qb_import_syllabus(jsonb), public.qb_import_items(jsonb), public.qb_import_papers(jsonb) from public, anon, authenticated;
