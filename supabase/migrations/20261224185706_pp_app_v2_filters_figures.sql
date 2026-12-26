
-- Signed-in app users can read pipeline question images (bucket stays private).
drop policy if exists "qb images: app users read pipeline" on storage.objects;
create policy "qb images: app users read pipeline" on storage.objects
  for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = 'pipeline');

-- Ready counts now also split by paper (component) and multiple choice vs written.
drop function if exists public.app_ready_counts();
create or replace function public.app_ready_counts()
returns table(subject_code text, topic_id int, unit_id int, difficulty smallint, component smallint, is_mcq boolean, n int)
language sql stable security definer set search_path = public as $$
  select pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id), pq.difficulty, pq.component,
         (c.answer_type = 'mcq'), count(*)::int
  from qb_question_content c
  join qb_past_questions pq on pq.code = c.code
  left join qb_topics t on t.id = pq.topic_id
  where c.owner_id is null and c.stem_blocks is not null
  group by 1,2,3,4,5,6
$$;
grant execute on function public.app_ready_counts() to anon, authenticated;

-- Figures that a part refers to (e.g. "Fig. 3.2") but that are printed in another part of the same question.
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
    select r.fig from refs r, own_text o
    where (select count(*) from regexp_matches(o.t, 'Fig(?:ure|\.)?\s*' || replace(r.fig, '.', '\.') || '(?![0-9])', 'g')) = 1),
  cand as (
    select need.fig, b, coalesce((b->>'h')::int, 0) as h
    from need, me
    join qb_past_questions pq2 on pq2.paper_id = me.paper_id and pq2.question_no = me.question_no and pq2.id <> p_pq
    join qb_question_content c2 on c2.code = pq2.code and c2.owner_id is null
    cross join lateral jsonb_array_elements(coalesce(c2.context_blocks,'[]'::jsonb) || coalesce(c2.stem_blocks,'[]'::jsonb)) b
    where b->>'type' = 'image'
      and (coalesce(b->>'alt','') || ' ' || coalesce(b->>'caption','')) ~ ('Fig(?:ure|\.)?\s*' || replace(need.fig, '.', '\.') || '(?![0-9])')
      and not (me.own @> jsonb_build_array(b)))
  select coalesce(jsonb_agg(x.b || jsonb_build_object('ref_fig', x.fig) order by x.fig), '[]'::jsonb)
  from (select distinct on (fig) fig, b from cand order by fig, h desc) x
$$;
revoke all on function public.app__ref_blocks(int) from public, anon, authenticated;

create or replace function public.app__part_json(p_pq int)
returns jsonb language sql stable security definer set search_path = public as $$
  select (to_jsonb(b) - 'search_tsv' - 'search_text' - 'owner_id') || jsonb_build_object(
      'topic_id', pq.topic_id,
      'unit_id', coalesce(t.parent_id, t.id),
      'unit_title', u.title,
      'descriptor', pq.descriptor,
      'ref_blocks', public.app__ref_blocks(pq.id))
  from qb_question_bank b
  join qb_past_questions pq on pq.id = b.past_question_id
  left join qb_topics t on t.id = pq.topic_id
  left join qb_topics u on u.id = coalesce(t.parent_id, t.id)
  where b.past_question_id = p_pq and b.owner_id is null
  limit 1
$$;
revoke all on function public.app__part_json(int) from public, anon, authenticated;

-- Lesson picker with paper and question-type filters.
drop function if exists public.app_questions(text,int,int,int,int,int,text,int[]);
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
    join qb_past_questions pq on pq.code = c.code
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
revoke all on function public.app_questions(text,int,int,int,int,int,text,int[],int[],text) from public, anon;
grant execute on function public.app_questions(text,int,int,int,int,int,text,int[],int[],text) to authenticated;

-- Stats: add a per-subject summary for the dashboard.
create or replace function public.pp_my_stats(p_subject text default null)
returns jsonb language sql stable security invoker set search_path = public as $$
  with a as (select * from pp_attempts where user_id = auth.uid() and (p_subject is null or subject_code = p_subject)),
  latest as (select distinct on (past_question_id) * from a order by past_question_id, created_at desc)
  select jsonb_build_object(
    'totals', (select jsonb_build_object('attempts', count(*), 'marks', coalesce(sum(marks_awarded),0), 'max', coalesce(sum(marks_max),0),
                      'questions', count(distinct past_question_id)) from a),
    'by_subject', (select coalesce(jsonb_agg(x), '[]') from (
        select subject_code, count(*) attempts, count(distinct past_question_id) questions,
               sum(marks_awarded) marks, sum(marks_max) max,
               round(100.0 * sum(marks_awarded) / nullif(sum(marks_max),0)) accuracy, max(created_at) last_at
        from a group by subject_code) x),
    'by_topic', (select coalesce(jsonb_agg(x order by x.accuracy), '[]') from (
        select a.subject_code, a.unit_id, a.topic_id, t.code as topic_code, t.title as topic_title, u.title as unit_title,
               count(*) as attempts, sum(a.marks_awarded) as marks, sum(a.marks_max) as max,
               round(100.0 * sum(a.marks_awarded) / nullif(sum(a.marks_max),0)) as accuracy,
               (select count(*) from latest l where l.topic_id = a.topic_id and not l.correct) as open_mistakes,
               max(a.created_at) as last_at
        from a left join qb_topics t on t.id = a.topic_id left join qb_topics u on u.id = a.unit_id
        group by a.subject_code, a.unit_id, a.topic_id, t.code, t.title, u.title) x),
    'by_difficulty', (select coalesce(jsonb_agg(x order by x.difficulty), '[]') from (
        select subject_code, difficulty, count(*) attempts, round(100.0*sum(marks_awarded)/nullif(sum(marks_max),0)) accuracy from a group by subject_code, difficulty) x),
    'by_type', (select coalesce(jsonb_agg(x order by x.accuracy), '[]') from (
        select subject_code, question_type, count(*) attempts, round(100.0*sum(marks_awarded)/nullif(sum(marks_max),0)) accuracy from a group by subject_code, question_type) x),
    'daily', (select coalesce(jsonb_agg(x order by x.day), '[]') from (
        select s.local_date as day, sum(s.xp_earned) xp, count(*) sessions from pp_sessions s
        where s.user_id = auth.uid() and s.local_date > current_date - 35 and (p_subject is null or s.subject_code = p_subject)
        group by s.local_date) x),
    'recent', (select coalesce(jsonb_agg(x order by x.finished_at desc), '[]') from (
        select id, mode, subject_code, paper_code, marks_awarded, marks_max, xp_earned, finished_at from pp_sessions
        where user_id = auth.uid() and (p_subject is null or subject_code = p_subject) order by finished_at desc limit 12) x)
  )
$$;
