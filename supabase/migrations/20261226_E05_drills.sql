-- Group E, part 5: practical drills (D1). Original diagrams only, so drills are NOT under the past-paper lock.
-- Four formats, each one SVG plus a small JSON of pin positions (0 to 1 of the picture's width and height):
--   label    {"pins":[{"id","x","y","answer"}], "extra":["distractor", ...]}
--   mistake  {"spots":[{"id","x","y","r","why"}]}
--   audit    {"spots":[{"id","x","y","r","answer","why"}], "options":["...", ...]}
--   order    {"steps":[{"id","text"}]}            (listed in the right order; the phone shuffles them)
-- Graded on the phone. The phone sends back only which items were missed; the server checks them against the
-- drill, stores the attempt, counts it toward the streak and keeps missed items for Focus next.
-- Drill scores are never used in leaderboards, percentiles or duels (self-graded on the phone).

create table if not exists public.pp_drills (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,60}$'),
  subject_code text not null check (subject_code ~ '^[0-9]{4}$'),
  title text not null check (char_length(btrim(title)) between 3 and 100),
  format text not null check (format in ('label', 'mistake', 'audit', 'order')),
  prompt text check (prompt is null or char_length(prompt) <= 300),
  paper text check (paper is null or char_length(paper) <= 40),
  topic_id int,
  difficulty smallint not null default 2 check (difficulty between 1 and 5),
  svg text check (svg is null or (octet_length(svg) <= 150000 and svg ~* '^\s*(<\?xml[^>]*>\s*)?<svg[\s>]'
                   and svg !~* '(<script|<foreignobject|<iframe|<embed|<object|<use[^>]+href\s*=\s*["'']?(https?:|//|data:)|\son[a-z]+\s*=|javascript:|(xlink:)?href\s*=\s*["'']?(https?:|//))')),
  spec jsonb not null default '{}',
  active boolean not null default false,
  sort int not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pp_drills_subject on public.pp_drills(subject_code, sort) where active;
alter table public.pp_drills enable row level security;
revoke all on public.pp_drills from anon, authenticated;

create table if not exists public.pp_drill_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  drill_id bigint not null references public.pp_drills on delete cascade,
  score smallint not null,
  max smallint not null,
  missed text[] not null default '{}',
  time_ms int,
  local_date date not null,
  created_at timestamptz not null default now()
);
create index if not exists pp_drill_attempts_user on public.pp_drill_attempts(user_id, created_at desc);
create index if not exists pp_drill_attempts_drill on public.pp_drill_attempts(drill_id, user_id, created_at desc);
alter table public.pp_drill_attempts enable row level security;
revoke all on public.pp_drill_attempts from anon, authenticated;

-- Item ids a drill is graded on.
create or replace function public.pp__drill_items(p_format text, p_spec jsonb)
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array(select e->>'id' from jsonb_array_elements(
    case p_format when 'label' then p_spec->'pins' when 'order' then p_spec->'steps' else p_spec->'spots' end) e), '{}')
$$;
revoke execute on function public.pp__drill_items(text, jsonb) from public, anon, authenticated;

-- Shape check for a drill's JSON. Returns null when fine, else what is wrong.
create or replace function public.pp__drill_spec_problem(p_format text, p_spec jsonb)
returns text language plpgsql immutable set search_path = public as $$
declare arr jsonb; e jsonb; ids text[] := '{}'; n int;
begin
  arr := case p_format when 'label' then p_spec->'pins' when 'order' then p_spec->'steps' else p_spec->'spots' end;
  if jsonb_typeof(arr) <> 'array' then return 'missing list of items'; end if;
  n := jsonb_array_length(arr);
  if n < (case when p_format = 'order' then 3 else 1 end) or n > 30 then return 'needs 1 to 30 items (3 to 30 steps)'; end if;
  for e in select * from jsonb_array_elements(arr) loop
    if coalesce(e->>'id', '') !~ '^[a-z0-9_-]{1,20}$' then return 'every item needs a short id'; end if;
    if (e->>'id') = any(ids) then return 'item ids must differ'; end if;
    ids := ids || (e->>'id');
    if p_format = 'order' then
      if char_length(coalesce(e->>'text', '')) not between 2 and 200 then return 'every step needs text (up to 200 letters)'; end if;
    else
      if jsonb_typeof(e->'x') <> 'number' or jsonb_typeof(e->'y') <> 'number'
         or (e->>'x')::numeric not between 0 and 1 or (e->>'y')::numeric not between 0 and 1 then
        return 'every pin needs x and y between 0 and 1';
      end if;
    end if;
    if p_format in ('label', 'audit') and char_length(coalesce(e->>'answer', '')) not between 1 and 60 then
      return 'every pin needs an answer (up to 60 letters)';
    end if;
    if p_format in ('mistake', 'audit') and e ? 'r' and (jsonb_typeof(e->'r') <> 'number' or (e->>'r')::numeric not between 0.02 and 0.3) then
      return 'radius r must be 0.02 to 0.3';
    end if;
  end loop;
  if p_format = 'audit' and (jsonb_typeof(p_spec->'options') <> 'array' or jsonb_array_length(p_spec->'options') < 2) then
    return 'an audit needs a list of at least 2 options';
  end if;
  if p_format = 'audit' and exists (select 1 from jsonb_array_elements(arr) e2
       where not (p_spec->'options') ? (e2->>'answer')) then
    return 'every audit answer must be one of the options';
  end if;
  return null;
end $$;
revoke execute on function public.pp__drill_spec_problem(text, jsonb) from public, anon, authenticated;

-- Streak bump shared with quizzes (same rules as pp_complete_session; drills give no XP).
create or replace function public.pp__drill_streak(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d date := pp__today(p_uid); prof pp_profiles; prev int; nxt int; k text; amt int; got int; rewards jsonb := '[]';
begin
  select * into prof from pp_profiles where user_id = p_uid for update;
  if not found then return jsonb_build_object('streak', 0, 'rewards', rewards); end if;
  prev := case when prof.last_active in (d, d - 1) then coalesce(prof.streak, 0) else 0 end;
  nxt := case when prof.last_active = d then greatest(prof.streak, 1)
              when prof.last_active = d - 1 then prof.streak + 1
              when prof.last_active > d then prof.streak
              else 1 end;
  update pp_profiles p set streak = nxt, best_streak = greatest(p.best_streak, nxt),
         last_active = greatest(coalesce(p.last_active, d), d), updated_at = now()
  where p.user_id = p_uid;
  for k, amt in select key, (value #>> '{}')::int from jsonb_each(coalesce(pp__setting('streak_rewards'), '{}'))
                where key ~ '^\d+$' and jsonb_typeof(value) = 'number' loop
    if prev < k::int and nxt >= k::int and amt > 0 then
      got := pp__grant_reward(p_uid, 'streak:' || k || ':' || (d - nxt + 1), amt, k || '-day streak');
      if got > 0 then rewards := rewards || jsonb_build_object('streak', k::int, 'credits', got); end if;
    end if;
  end loop;
  return jsonb_build_object('streak', nxt, 'rewards', rewards);
end $$;
revoke execute on function public.pp__drill_streak(uuid) from public, anon, authenticated;

-- ---------- student RPCs ----------
create or replace function public.app_drills(p_subject text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', d.id, 'slug', d.slug, 'subject_code', d.subject_code, 'title', d.title,
      'format', d.format, 'prompt', d.prompt, 'paper', d.paper, 'difficulty', d.difficulty,
      'items', cardinality(pp__drill_items(d.format, d.spec)),
      'best', a.best, 'last_score', a.last_score, 'last_at', a.last_at, 'tries', coalesce(a.n, 0))
      order by d.subject_code, d.sort, d.id)
    from pp_drills d
    left join lateral (select max(score) best, count(*) n, (array_agg(score order by created_at desc))[1] last_score, max(created_at) last_at
                       from pp_drill_attempts x where x.user_id = uid and x.drill_id = d.id) a on true
    where d.active and (p_subject is null or d.subject_code = p_subject)), '[]');
end $$;
grant execute on function public.app_drills(text) to authenticated;

create or replace function public.app_drill(p_id bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  return (select jsonb_build_object('id', id, 'slug', slug, 'subject_code', subject_code, 'title', title, 'format', format,
            'prompt', prompt, 'paper', paper, 'difficulty', difficulty, 'svg', svg, 'spec', spec)
          from pp_drills where id = p_id and (active or pp_is_admin()));
end $$;
grant execute on function public.app_drill(bigint) to authenticated;

create or replace function public.app_drill_attempt(p_drill bigint, p_missed text[], p_time_ms int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_drills; items text[]; missed text[]; mx int; sc int; today int; st jsonb;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into d from pp_drills where id = p_drill and active;
  if not found then raise exception 'That drill is not available.' using errcode = 'P0001'; end if;
  select count(*) into today from pp_drill_attempts where user_id = uid and created_at > now() - interval '24 hours';
  if today >= 300 then raise exception 'That is a lot of drills today. Take a break and come back tomorrow.' using errcode = 'P0001'; end if;
  items := pp__drill_items(d.format, d.spec);
  mx := cardinality(items);
  missed := array(select distinct m from unnest(coalesce(p_missed, '{}')) m where m = any(items));
  sc := mx - coalesce(cardinality(missed), 0);
  insert into pp_drill_attempts(user_id, drill_id, score, max, missed, time_ms, local_date)
  values (uid, d.id, sc, mx, missed, case when p_time_ms between 0 and 3600000 then p_time_ms end, pp__today(uid));
  st := pp__drill_streak(uid);
  return jsonb_build_object('score', sc, 'max', mx, 'missed', to_jsonb(missed)) || st;
end $$;
grant execute on function public.app_drill_attempt(bigint, text[], int) to authenticated;

-- For Focus next: items the student missed on their latest try of each drill in the last 30 days,
-- most often missed first. Each row names the drill and the item (its label or step text).
create or replace function public.app_drill_focus(p_limit int default 5, p_subject text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(row_to_json(z)::jsonb order by z.misses desc, z.last_missed desc)
    from (
      select l.drill_id, d.title, d.subject_code, d.format, m.item,
             coalesce((select e->>'answer' from jsonb_array_elements(coalesce(d.spec->'pins', d.spec->'spots')) e where e->>'id' = m.item),
                      (select e->>'text' from jsonb_array_elements(d.spec->'steps') e where e->>'id' = m.item)) as label,
             (select count(*) from pp_drill_attempts x where x.user_id = uid and x.drill_id = l.drill_id and m.item = any(x.missed)
                and x.created_at > now() - interval '30 days') as misses,
             l.created_at as last_missed
      from (select distinct on (drill_id) drill_id, missed, created_at from pp_drill_attempts
            where user_id = uid and created_at > now() - interval '30 days' order by drill_id, created_at desc) l
      join pp_drills d on d.id = l.drill_id and d.active and (p_subject is null or d.subject_code = p_subject)
      cross join lateral unnest(l.missed) m(item)
      order by 7 desc, 8 desc
      limit least(greatest(p_limit, 1), 20)) z), '[]');
end $$;
grant execute on function public.app_drill_focus(int, text) to authenticated;

-- Attempts older than a year are removed (scheduled nightly when pg_cron is on; safe to run by hand).
create or replace function public.pp__drill_prune()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from pp_drill_attempts where created_at < now() - interval '365 days';
  get diagnostics n = row_count;
  delete from pp_code_tries where tried_at < now() - interval '2 days';
  return n;
end $$;
revoke execute on function public.pp__drill_prune() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-drill-prune', '40 21 * * *', 'select public.pp__drill_prune()');
  end if;
exception when others then null;
end $$;

-- ---------- admin ----------
create or replace function public.admin_drills(p_subject text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', d.id, 'slug', d.slug, 'subject_code', d.subject_code, 'title', d.title,
      'format', d.format, 'paper', d.paper, 'active', d.active, 'sort', d.sort, 'items', cardinality(pp__drill_items(d.format, d.spec)),
      'svg_kb', round(coalesce(octet_length(d.svg), 0) / 1024.0, 1), 'updated_at', d.updated_at,
      'tries', s.n, 'students', s.u, 'avg_pct', s.pct) order by d.subject_code, d.sort, d.id)
    from pp_drills d
    left join lateral (select count(*) n, count(distinct user_id) u, round(100.0 * avg(score::numeric / nullif(max, 0))) pct
                       from pp_drill_attempts x where x.drill_id = d.id) s on true
    where p_subject is null or d.subject_code = p_subject), '[]');
end $$;
grant execute on function public.admin_drills(text) to authenticated;

create or replace function public.admin_drill_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); did bigint := nullif(p->>'id', '')::bigint; problem text;
begin
  problem := pp__drill_spec_problem(p->>'format', coalesce(p->'spec', '{}'));
  if problem is not null then raise exception 'Drill: %', problem; end if;
  if p->>'format' <> 'order' and coalesce(p->>'svg', '') = '' then raise exception 'Drill: this format needs a picture'; end if;
  if did is null then
    insert into pp_drills(slug, subject_code, title, format, prompt, paper, topic_id, difficulty, svg, spec, active, sort, created_by)
    values (p->>'slug', p->>'subject_code', btrim(p->>'title'), p->>'format', nullif(btrim(p->>'prompt'), ''), nullif(btrim(p->>'paper'), ''),
            nullif(p->>'topic_id', '')::int, coalesce(nullif(p->>'difficulty', '')::smallint, 2), nullif(p->>'svg', ''), p->'spec',
            coalesce((p->>'active')::boolean, false), coalesce(nullif(p->>'sort', '')::int, 0), uid)
    returning id into did;
  else
    update pp_drills set slug = p->>'slug', subject_code = p->>'subject_code', title = btrim(p->>'title'), format = p->>'format',
      prompt = nullif(btrim(p->>'prompt'), ''), paper = nullif(btrim(p->>'paper'), ''), topic_id = nullif(p->>'topic_id', '')::int,
      difficulty = coalesce(nullif(p->>'difficulty', '')::smallint, 2), svg = nullif(p->>'svg', ''), spec = p->'spec',
      active = coalesce((p->>'active')::boolean, false), sort = coalesce(nullif(p->>'sort', '')::int, 0), updated_at = now()
    where id = did;
    if not found then raise exception 'No such drill'; end if;
  end if;
  return jsonb_build_object('id', did);
exception when unique_violation then
  raise exception 'Drill: that short name (slug) is taken';
when check_violation then
  raise exception 'Drill: check the subject code, title, slug (a-z, 0-9, dashes) and that the picture is a plain SVG without scripts or web links';
end $$;
grant execute on function public.admin_drill_save(jsonb) to authenticated;

create or replace function public.admin_drill_delete(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_drills where id = p_id;
  return jsonb_build_object('ok', found);
end $$;
grant execute on function public.admin_drill_delete(bigint) to authenticated;
