-- A part such as Q5(c) can depend on Q5(b). Every part now carries earlier_blocks: the context and
-- stem scans of the earlier parts of the same question, in paper order, without repeating its own.
create or replace function public.pp__roman(t text) returns int language sql immutable as $$
  select case t when 'i' then 1 when 'ii' then 2 when 'iii' then 3 when 'iv' then 4 when 'v' then 5
    when 'vi' then 6 when 'vii' then 7 when 'viii' then 8 when 'ix' then 9 when 'x' then 10
    when 'xi' then 11 when 'xii' then 12 end
$$;

create or replace function public.pp__part_key(p text, roman_top boolean) returns int[] language sql immutable as $$
  select coalesce(array_agg(
    case when tok ~ '^\d+$' then tok::int + 100
         when n = 1 and roman_top then coalesce(public.pp__roman(tok), ascii(tok) - 96)
         when n = 1 and length(tok) = 1 then ascii(tok) - 96
         when n = 1 then coalesce(public.pp__roman(tok), ascii(tok) - 96)
         when roman_top and length(tok) = 1 then ascii(tok) - 96
         else coalesce(public.pp__roman(tok), ascii(tok) - 96) end
    order by n), '{}'::int[])
  from regexp_matches(lower(coalesce(p, '')), '[a-z]+|\d+', 'g') with ordinality m(t, n), lateral (select m.t[1] as tok) x
$$;

create or replace function public.app__earlier_blocks(p_pq integer) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select pq.paper_id, pq.question_no, pq.part,
           coalesce(c.context_blocks,'[]'::jsonb) || coalesce(c.stem_blocks,'[]'::jsonb) as own
    from qb_past_questions pq
    join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id)
    where pq.id = p_pq and coalesce(pq.part, '') <> '' limit 1),
  sib as (
    select pq2.id, pq2.part from me
    join qb_past_questions pq2 on pq2.paper_id = me.paper_id and pq2.question_no = me.question_no and pq2.id <> p_pq),
  rt as (select exists (select 1 from sib where lower(sib.part) ~ '^\(?(ii|iii|iv)\)?') as roman_top),
  earlier as (
    select s.id, public.pp__part_key(s.part, rt.roman_top) as k
    from sib s, rt, me
    where public.pp__part_key(s.part, rt.roman_top) < public.pp__part_key(me.part, rt.roman_top)),
  blocks as (
    select b, e.k, ord
    from earlier e
    join qb_question_content c on c.past_question_id = e.id and public.pp__bank_owner_ok(c.owner_id)
    cross join lateral jsonb_array_elements(coalesce(c.context_blocks,'[]'::jsonb) || coalesce(c.stem_blocks,'[]'::jsonb)) with ordinality x(b, ord)
    where b->>'type' = 'image'),
  firsts as (
    select distinct on (coalesce(b->>'path', b::text)) b, k, ord from blocks, me
    where not (me.own @> jsonb_build_array(jsonb_build_object('path', b->>'path')))
    order by coalesce(b->>'path', b::text), k, ord)
  select coalesce((select jsonb_agg(b order by k, ord) from (select * from firsts order by k, ord limit 12) f), '[]'::jsonb)
$$;
revoke execute on function public.app__earlier_blocks(integer) from public, anon, authenticated;

create or replace function public.app__part_json(p_pq integer)
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select (to_jsonb(b) - 'search_tsv' - 'search_text' - 'owner_id') || jsonb_build_object(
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
