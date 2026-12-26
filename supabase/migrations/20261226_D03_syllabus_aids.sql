-- Group D (quiz and marking), part 3: syllabus status (B12), keyword bingo and hint ladder data (B8, B9).
-- Syllabus status is tagged by admins per topic or per question part (valid, tweaked, retired). Retired parts are
-- skipped when a quiz is built; full papers keep them and the player shows a badge. Content starts empty: the bank
-- has no part-level syllabus data yet (checked 25 Dec).
-- Keywords and hints are filled once by scripts/generate-aids.mjs (a paid AI pass, not run). They come from mark
-- schemes, so they follow the same lock as the questions.

create table if not exists public.pp_syllabus_tags (
  id bigint generated always as identity primary key,
  topic_id integer,
  past_question_id integer,
  code text,                              -- the part's code when tagged by part, for display
  status text not null check (status in ('valid', 'tweaked', 'retired')),
  note text check (note is null or length(note) <= 200),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check ((topic_id is null) <> (past_question_id is null))
);
create unique index if not exists pp_syllabus_tags_topic on public.pp_syllabus_tags(topic_id) where topic_id is not null;
create unique index if not exists pp_syllabus_tags_part on public.pp_syllabus_tags(past_question_id) where past_question_id is not null;
alter table public.pp_syllabus_tags enable row level security;
revoke all on public.pp_syllabus_tags from anon, authenticated;

create table if not exists public.pp_question_aids (
  past_question_id integer primary key,
  keywords jsonb not null default '[]'::jsonb check (jsonb_typeof(keywords) = 'array' and jsonb_array_length(keywords) <= 12),
  hints jsonb not null default '[]'::jsonb check (jsonb_typeof(hints) = 'array' and jsonb_array_length(hints) <= 3),
  trap text check (trap is null or length(trap) <= 200),   -- shortened examiner warning (B10, later pass)
  model text,
  generated_at timestamptz not null default now(),
  reviewed boolean not null default false
);
alter table public.pp_question_aids enable row level security;
revoke all on public.pp_question_aids from anon, authenticated;

-- Compliance switch (security review C10): keyword bingo and the hint ladder are derived from Cambridge mark
-- schemes, so they stay off until Sachal turns them on in Admin > Access. Off hides them in the app (the server
-- stops sending them) and blocks generating them (the trigger below refuses new or changed aids).
insert into public.pp_settings(key, value, is_public) values ('study_aids_enabled', 'false', true)
on conflict (key) do nothing;

create or replace function public.pp__study_aids_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from pp_settings where key = 'study_aids_enabled'), false)
$$;
revoke execute on function public.pp__study_aids_on() from public, anon, authenticated;

create or replace function public.pp__aids_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not pp__study_aids_on() then
    raise exception 'Keyword bingo and hints are switched off in Admin > Access. Turn them on there before generating.'
      using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.pp__aids_guard() from public, anon, authenticated;
create or replace trigger pp_question_aids_guard before insert or update of keywords, hints, trap on public.pp_question_aids
  for each row execute function public.pp__aids_guard();

-- Part tag wins over topic tag; no tag means valid.
create or replace function public.pp__syllabus(p_pq integer) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('status', s.status, 'note', s.note) from pp_syllabus_tags s where s.past_question_id = p_pq),
    (select jsonb_build_object('status', s.status, 'note', s.note) from qb_past_questions pq
       join pp_syllabus_tags s on s.topic_id = pq.topic_id where pq.id = p_pq))
$$;
revoke execute on function public.pp__syllabus(integer) from public, anon, authenticated;

-- Extras for the questions on screen, in one call per quiz: syllabus badge, keywords, hints, short trap line.
-- Only for parts this account can see now (open subject, handed out by the server, or an earlier attempt).
create or replace function public.app_question_extras(p_ids integer[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_aids boolean := pp__study_aids_on();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return '{}'::jsonb; end if;
  if cardinality(p_ids) > 200 then raise exception 'Too many questions' using errcode = 'P0001'; end if;
  return coalesce((
    select jsonb_object_agg(x.id::text, x.e) from (
      select i.id, jsonb_strip_nulls(jsonb_build_object(
               'syllabus', case when (pp__syllabus(i.id)->>'status') in ('tweaked', 'retired') then pp__syllabus(i.id) end,
               'keywords', case when v_aids and jsonb_array_length(a.keywords) > 0 then a.keywords end,
               'hints', case when v_aids and jsonb_array_length(a.hints) > 0 then a.hints end,
               'trap', case when v_aids then a.trap end)) as e
      from (select distinct unnest(p_ids) as id) i
      left join pp_question_aids a on a.past_question_id = i.id
      where pp__can_see_part(uid, i.id)
         or exists (select 1 from pp_attempts t join qb_past_questions pq on pq.id = t.past_question_id
                    where t.user_id = uid and t.past_question_id = i.id and pp__subject_open(pq.subject_code, uid))
    ) x where x.e <> '{}'::jsonb), '{}'::jsonb);
end $$;
revoke execute on function public.app_question_extras(integer[]) from public, anon;
grant execute on function public.app_question_extras(integer[]) to authenticated;

-- ---------- admin tagging ----------
create or replace function public.admin_syllabus_tags(p_subject text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(row_to_json(x) order by x.subject_code, x.label) from (
    select s.id, s.status, s.note, s.topic_id, s.past_question_id, s.updated_at,
           coalesce(t.subject_code, pq.subject_code) as subject_code,
           case when s.topic_id is not null then coalesce(t.code || ' ', '') || t.title else coalesce(s.code, pq.code) end as label,
           case when s.topic_id is not null then 'topic' else 'part' end as scope
    from pp_syllabus_tags s
    left join qb_topics t on t.id = s.topic_id
    left join qb_past_questions pq on pq.id = s.past_question_id
    where p_subject is null or coalesce(t.subject_code, pq.subject_code) = p_subject) x), '[]'::jsonb);
end $$;
revoke execute on function public.admin_syllabus_tags(text) from public, anon;
grant execute on function public.admin_syllabus_tags(text) to authenticated;

-- Tag a topic (p_topic_id) or every part with a question code (p_code, e.g. "9702/22/M/J/23 Q1(a)").
create or replace function public.admin_set_syllabus_tag(p_topic_id integer, p_code text, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); n int := 0; r record; v_note text := nullif(left(btrim(coalesce(p_note, '')), 200), '');
begin
  if p_status not in ('valid', 'tweaked', 'retired') then raise exception 'status must be valid, tweaked or retired'; end if;
  if (p_topic_id is null) = (nullif(btrim(coalesce(p_code, '')), '') is null) then raise exception 'give a topic or a question code'; end if;
  if p_topic_id is not null then
    if not exists (select 1 from qb_topics where id = p_topic_id) then raise exception 'topic not found'; end if;
    insert into pp_syllabus_tags(topic_id, status, note, updated_by) values (p_topic_id, p_status, v_note, uid)
    on conflict (topic_id) where topic_id is not null
    do update set status = excluded.status, note = excluded.note, updated_at = now(), updated_by = uid;
    n := 1;
  else
    for r in select id, code from qb_past_questions where code = btrim(p_code) loop
      insert into pp_syllabus_tags(past_question_id, code, status, note, updated_by) values (r.id, r.code, p_status, v_note, uid)
      on conflict (past_question_id) where past_question_id is not null
      do update set status = excluded.status, note = excluded.note, updated_at = now(), updated_by = uid;
      n := n + 1;
    end loop;
    if n = 0 then raise exception 'no question part has that code'; end if;
  end if;
  return jsonb_build_object('tagged', n);
end $$;
revoke execute on function public.admin_set_syllabus_tag(integer, text, text, text) from public, anon;
grant execute on function public.admin_set_syllabus_tag(integer, text, text, text) to authenticated;

create or replace function public.admin_clear_syllabus_tag(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_syllabus_tags where id = p_id;
  return jsonb_build_object('ok', found);
end $$;
revoke execute on function public.admin_clear_syllabus_tag(bigint) from public, anon;
grant execute on function public.admin_clear_syllabus_tag(bigint) to authenticated;

-- app_questions from migration 18, unchanged except for one filter: retired parts are skipped.
-- (Merge note: if another group also redefines app_questions, keep both changes.)
create or replace function public.app_questions(p_subject text, p_unit_id integer default null, p_topic_id integer default null,
  p_dmin integer default 1, p_dmax integer default 5, p_limit integer default 6, p_mode text default 'new',
  p_exclude integer[] default '{}', p_components integer[] default null, p_kind text default null)
returns setof jsonb language plpgsql security definer set search_path = public as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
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
    left join pp_syllabus_tags sp on sp.past_question_id = pq.id
    left join pp_syllabus_tags st on st.topic_id = pq.topic_id
    where public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
      and pq.subject_code = any(v_open)
      and coalesce(nullif(pq.marks, 0), nullif(c.marks, 0)) is not null
      and (p_subject is null or pq.subject_code = p_subject)
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and (p_components is null or cardinality(p_components) = 0 or pq.component = any(p_components))
      and (p_kind is null or (p_kind = 'mcq' and c.answer_type = 'mcq') or (p_kind = 'written' and coalesce(c.answer_type,'') <> 'mcq'))
      and not (pq.id = any(coalesce(p_exclude, '{}')))
      and (p_mode <> 'mistakes' or lt.correct = false)
      and coalesce(sp.status, st.status, 'valid') <> 'retired'
  ), picked as (
    select p.id, row_number() over (order by (p.tried_at is not null), (p.correct is true), random()) rn
    from pool p order by rn limit greatest(1, least(p_limit, 40))
  )
  select array_agg(id order by rn) into ids from picked;
  if ids is null then return; end if;
  ids := pp__grant_scans(uid, ids, true, false);
  perform pp__mark_served(uid, ids, 'lesson', null);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;
