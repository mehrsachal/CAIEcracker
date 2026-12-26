
-- qb_past_questions has duplicate codes; join content by its past_question_id instead of code.
create or replace function public.app_ready_counts()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(subject_code, topic_id, unit_id, difficulty, component, is_mcq, n)), '[]'::jsonb)
  from (
    select pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id) unit_id, pq.difficulty, pq.component,
           (c.answer_type = 'mcq') is_mcq, count(*)::int n
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    where c.owner_id is null and c.stem_blocks is not null
    group by 1,2,3,4,5,6) x
$$;

create or replace function public.app__ref_blocks(p_pq int)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (
    select pq.paper_id, pq.question_no, coalesce(c.context_blocks,'[]'::jsonb) || coalesce(c.stem_blocks,'[]'::jsonb) as own
    from qb_past_questions pq join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null
    where pq.id = p_pq limit 1),
  own_text as (
    select coalesce(string_agg(coalesce(b->>'alt','') || ' ' || coalesce(b->>'md','') || ' ' || coalesce(b->>'caption',''), ' '), '') as t
    from me, jsonb_array_elements(me.own) b),
  refs as (
    select distinct m[1] as fig from own_text, regexp_matches(own_text.t, 'Fig(?:ure|\.)?\s*(\d+\.\d+)', 'g') m),
  need as (
    select r.fig, 'Fig(?:ure|\.)?\s*' || replace(r.fig, '.', '\.') || '(?![0-9])' as rx from refs r, own_text o
    where (select count(*) from regexp_matches(o.t, 'Fig(?:ure|\.)?\s*' || replace(r.fig, '.', '\.') || '(?![0-9])', 'g')) = 1),
  cand as (
    select need.fig, b, coalesce((b->>'h')::int, 0) as h
    from need, me
    join qb_past_questions pq2 on pq2.paper_id = me.paper_id and pq2.question_no = me.question_no and pq2.id <> p_pq
    join qb_question_content c2 on c2.past_question_id = pq2.id and c2.owner_id is null
    cross join lateral jsonb_array_elements(coalesce(c2.context_blocks,'[]'::jsonb) || coalesce(c2.stem_blocks,'[]'::jsonb)) b
    where b->>'type' = 'image'
      and not (me.own @> jsonb_build_array(b))
      and ( coalesce(b->>'caption','') ~ need.rx
            or (b->>'role' = 'figure' and coalesce(b->>'alt','') ~ need.rx)
            or (select count(*) from regexp_matches(coalesce(b->>'alt',''), need.rx, 'g')) >= 2 ))
  select coalesce(jsonb_agg(x.b || jsonb_build_object('ref_fig', x.fig) order by x.fig), '[]'::jsonb)
  from (select distinct on (fig) fig, b from cand order by fig, h desc) x
$$;
revoke all on function public.app__ref_blocks(int) from public, anon, authenticated;

create or replace function public.app_questions(
  p_subject text, p_unit_id int default null, p_topic_id int default null,
  p_dmin int default 1, p_dmax int default 5, p_limit int default 6,
  p_mode text default 'new', p_exclude int[] default '{}',
  p_components int[] default null, p_kind text default null)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  return query
  with last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = uid
    order by a.past_question_id, a.created_at desc
  ), pool as (
    select pq.id, lt.correct, lt.created_at as tried_at
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    left join last_try lt on lt.past_question_id = pq.id
    where c.owner_id is null and c.stem_blocks is not null
      and (p_subject is null or pq.subject_code = p_subject)
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and (p_components is null or cardinality(p_components) = 0 or pq.component = any(p_components))
      and (p_kind is null or (p_kind = 'mcq' and c.answer_type = 'mcq') or (p_kind = 'written' and coalesce(c.answer_type,'') <> 'mcq'))
      and not (pq.id = any(p_exclude))
      and (p_mode <> 'mistakes' or lt.correct = false)
  )
  select public.app__part_json(p.id)
  from pool p
  order by (p.tried_at is not null), (p.correct is true), random()
  limit greatest(1, least(p_limit, 40));
end $$;

create or replace function public.app_papers(p_subject text)
returns table(paper_id int, paper_code text, cie_code text, year int, session text, session_label text,
              component smallint, variant smallint, parts int, ready_parts int, total_marks int, ready_marks int)
language sql stable security definer set search_path = public as $$
  select p.id, p.paper_code, p.cie_code, p.year, p.session, p.session_label, p.component, p.variant,
         count(distinct pq.code)::int,
         count(distinct c.code)::int,
         coalesce(p.total_marks, 0)::int,
         coalesce(sum(pq.marks) filter (where c.code is not null),0)::int
  from qb_papers p
  join qb_past_questions pq on pq.paper_id = p.id
  left join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
  where p.subject_code = p_subject
  group by p.id
  order by p.year desc, p.session desc, p.component, p.variant
$$;

create or replace function public.app_paper(p_paper_code text)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  return query
  select public.app__part_json(pq.id)
  from qb_papers p join qb_past_questions pq on pq.paper_id = p.id
  join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
  where p.paper_code = p_paper_code or p.cie_code = p_paper_code
  order by nullif(regexp_replace(pq.question_no, '\D', '', 'g'), '')::int nulls last, pq.code;
end $$;

-- app__part_json must read the content row for exactly this past_question_id.
create or replace function public.app__part_json(p_pq int)
returns jsonb language sql stable security definer set search_path = public as $$
  select (to_jsonb(b) - 'search_tsv' - 'search_text' - 'owner_id') || jsonb_build_object(
      'past_question_id', pq.id,
      'topic_id', pq.topic_id,
      'unit_id', coalesce(t.parent_id, t.id),
      'unit_title', u.title,
      'descriptor', pq.descriptor,
      'ref_blocks', public.app__ref_blocks(pq.id))
  from qb_past_questions pq
  join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null
  join qb_question_bank b on b.code = c.code and b.owner_id is null and b.stem_blocks is not null
  left join qb_topics t on t.id = pq.topic_id
  left join qb_topics u on u.id = coalesce(t.parent_id, t.id)
  where pq.id = p_pq
  limit 1
$$;
revoke all on function public.app__part_json(int) from public, anon, authenticated;
