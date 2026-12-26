
create or replace function public.app__ref_blocks(p_pq int)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (
    select pq.paper_id, pq.question_no, coalesce(c.context_blocks,'[]'::jsonb) || coalesce(c.stem_blocks,'[]'::jsonb) as own
    from qb_past_questions pq join qb_question_content c on c.code = pq.code and c.owner_id is null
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
    join qb_question_content c2 on c2.code = pq2.code and c2.owner_id is null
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
