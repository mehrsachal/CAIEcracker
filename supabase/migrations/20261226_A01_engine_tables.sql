-- Progress and background engine (feature study C1 to C16, section 4), part 1: profile columns and every
-- engine table. Functions come in A02 to A09. Every table has RLS on and no direct grants: the app reads and
-- writes only through app_* / admin_* functions.

-- ---------- profile: daily minutes goal, exam, school year, targets, nudges ----------
alter table public.pp_profiles
  add column if not exists daily_goal_min smallint not null default 15,
  add column if not exists exam_series text,
  add column if not exists exam_year smallint,
  add column if not exists school_year smallint,
  add column if not exists target_grades jsonb not null default '{}'::jsonb,
  add column if not exists nudges_off boolean not null default false,
  -- Bots are added by the arena helper; declared here too so the engine can always exclude them.
  add column if not exists is_bot boolean not null default false;

-- A target grade map like {"9702":"A"}: subject codes to a grade, at most 20.
create or replace function public.pp__valid_targets(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p) = 'object' and length(p::text) <= 400
     and not exists (select 1 from jsonb_each(p) e
                     where e.key !~ '^[0-9]{4}$' or jsonb_typeof(e.value) <> 'string'
                        or (e.value #>> '{}') not in ('A*','A','B','C','D','E'))
$$;

do $$ begin
  alter table public.pp_profiles add constraint pp_profiles_goal_min_chk check (daily_goal_min between 5 and 120);
exception when duplicate_object then null; end $$;
do $$ begin
  -- Same letters as qb_papers.session: m = Feb/March, s = May/June, w = Oct/Nov.
  alter table public.pp_profiles add constraint pp_profiles_exam_series_chk check (exam_series is null or exam_series in ('m','s','w'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.pp_profiles add constraint pp_profiles_exam_year_chk check (exam_year is null or exam_year between 2025 and 2035);
exception when duplicate_object then null; end $$;
do $$ begin
  -- School year as the age band (decision 2; never a birth date). Setup chips: Year 9, 10, 11, 12, 13 and Other (stored as 0).
  alter table public.pp_profiles add constraint pp_profiles_school_year_chk check (school_year is null or school_year = 0 or school_year between 9 and 13);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.pp_profiles add constraint pp_profiles_targets_chk check (public.pp__valid_targets(target_grades));
exception when duplicate_object then null; end $$;

-- Under 16, derived conservatively (one rule for the whole app; social's pp__is_minor reads this column):
-- only Years 12 and 13 count as 16 or over. Years 9 to 11, Other, not answered yet and O Level students
-- (level 'O' or 'both') all get the stricter defaults (feature study decision 2, spec 08).
alter table public.pp_profiles
  add column if not exists under16 boolean generated always as
    (school_year is null or school_year not in (12, 13) or coalesce(level, '') in ('O', 'both')) stored;

grant update (daily_goal_min, exam_series, exam_year, school_year, target_grades, nudges_off) on public.pp_profiles to authenticated;

-- ---------- event log (C11): raw rows kept 30 days, rolled up nightly ----------
create table if not exists public.pp_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  day date not null,                         -- the student's local day
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  screen text check (screen is null or length(screen) <= 30),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object' and length(props::text) <= 600));
create index if not exists pp_events_user_at_idx on public.pp_events (user_id, at desc);
create index if not exists pp_events_at_idx on public.pp_events (at);

create table if not exists public.pp_event_daily (
  day date not null, kind text not null, screen text not null default '',
  n int not null, users int not null, primary key (day, kind, screen));

-- ---------- badges (C1) ----------
create table if not exists public.pp_badges (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text not null check (length(name) between 1 and 40),
  description text not null check (length(description) between 1 and 140),
  icon text not null default '🏅' check (length(icon) <= 8),
  category text not null default 'practice' check (category in ('start','streak','practice','papers','mastery','checked','drills','time')),
  criteria jsonb not null,
  sort int not null default 100,
  active boolean not null default true,
  updated_at timestamptz not null default now());
create table if not exists public.pp_user_badges (
  user_id uuid not null references auth.users(id) on delete cascade, badge_id text not null references public.pp_badges(id) on delete cascade,
  earned_at timestamptz not null default now(), primary key (user_id, badge_id));

-- ---------- segments, exam frequency, peer stats (C6, C9, C10) ----------
-- Segment keys: 't:<topic id>', 'c:<subject>:<component>', 'p:<paper code>'.
create table if not exists public.pp_seg_freq (
  seg text primary key, subject_code text not null, kind text not null check (kind in ('t','c')), ref int not null,
  papers int not null, share numeric not null, avg_marks numeric not null, refreshed_at timestamptz not null default now());
create index if not exists pp_seg_freq_subject_idx on public.pp_seg_freq (subject_code, kind);

create table if not exists public.pp_segment_best (
  user_id uuid not null references auth.users(id) on delete cascade, seg text not null,
  best_pct numeric not null, best_marks numeric not null, best_max numeric not null, best_at timestamptz not null,
  last_pct numeric not null, last_marks numeric not null, last_max numeric not null, last_at timestamptz not null,
  n int not null default 1, primary key (user_id, seg));
create index if not exists pp_segment_best_seg_idx on public.pp_segment_best (seg);

create table if not exists public.pp_segment_stats (
  seg text primary key, students int not null, hist int[] not null, refreshed_at timestamptz not null default now());

-- ---------- grade thresholds and exam dates (C5, C7, C8) ----------
-- Left empty on purpose: thresholds come from Cambridge's published tables, entered in Admin.
create table if not exists public.pp_grade_thresholds (
  id bigint generated always as identity primary key,
  subject_code text not null check (subject_code ~ '^[0-9]{4}$'),
  year smallint not null check (year between 2000 and 2040),
  series text not null check (series in ('m','s','w')),
  component smallint not null check (component between 1 and 9),
  variant smallint check (variant is null or variant between 1 and 9),
  grade text not null check (grade in ('A*','A','B','C','D','E','F','G')),
  raw_mark int not null check (raw_mark between 0 and 500),
  max_mark int check (max_mark is null or max_mark between 1 and 500),
  updated_at timestamptz not null default now(), updated_by uuid);
create unique index if not exists pp_grade_thresholds_uq on public.pp_grade_thresholds
  (subject_code, year, series, component, coalesce(variant, 0), grade);

create table if not exists public.pp_exam_dates (
  id bigint generated always as identity primary key,
  series text not null check (series in ('m','s','w')),
  year smallint not null check (year between 2025 and 2040),
  subject_code text check (subject_code is null or subject_code ~ '^[0-9]{4}$'),
  component smallint check (component is null or component between 1 and 9),
  exam_date date not null,
  updated_at timestamptz not null default now());
create unique index if not exists pp_exam_dates_uq on public.pp_exam_dates
  (series, year, coalesce(subject_code, ''), coalesce(component, 0));

-- ---------- result-screen payload cache (one per finished session, kept 30 days) ----------
create table if not exists public.pp_session_engine (
  session_id uuid primary key references public.pp_sessions(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade, payload jsonb not null, created_at timestamptz not null default now());
create index if not exists pp_session_engine_created_idx on public.pp_session_engine (created_at);

-- ---------- nudges (C11) ----------
create table if not exists public.pp_nudge_rules (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  message text not null check (length(message) between 1 and 160),
  action text not null check (action in ('today','plan','focus','badges','progress','drill','friends')),
  action_label text not null check (length(action_label) between 1 and 30),
  cond jsonb not null,
  priority int not null default 100,
  active boolean not null default true,
  updated_at timestamptz not null default now());
create table if not exists public.pp_nudge_log (
  user_id uuid not null references auth.users(id) on delete cascade, day date not null, rule_id text, kind text not null, text text not null,
  action text not null, action_label text not null, props jsonb not null default '{}'::jsonb,
  shown_at timestamptz not null default now(), dismissed_at timestamptz, tapped_at timestamptz,
  primary key (user_id, day));
create index if not exists pp_nudge_log_dismissed_idx on public.pp_nudge_log (user_id, dismissed_at) where dismissed_at is not null;

-- ---------- warm-up flash drills (C14) ----------
create table if not exists public.pp_drill_cards (
  id bigint generated always as identity primary key,
  subject_code text not null check (subject_code ~ '^[0-9]{4}$'),
  deck text not null check (deck in ('formulas','units','tests','identities','facts')),
  prompt text not null check (length(prompt) between 1 and 160),
  answer text not null check (length(answer) between 1 and 80),
  wrong text[] not null check (cardinality(wrong) between 2 and 3),
  active boolean not null default true,
  created_at timestamptz not null default now());
create unique index if not exists pp_drill_cards_uq on public.pp_drill_cards (subject_code, prompt);
create table if not exists public.pp_drill_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade, subject_code text not null, deck text,
  correct int not null, total int not null, ms int not null, local_date date not null,
  created_at timestamptz not null default now());
create index if not exists pp_drill_runs_user_idx on public.pp_drill_runs (user_id, created_at desc);

-- ---------- parent report links (C15) ----------
create table if not exists public.pp_parent_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade, token_hash bytea not null unique,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '90 days',
  revoked_at timestamptz, views int not null default 0, last_viewed_at timestamptz);
create index if not exists pp_parent_links_user_idx on public.pp_parent_links (user_id);

-- Every per-student row goes when the account is deleted (foreign keys above cascade from auth.users).
-- Lock every new table: RLS on, no policies, no direct grants.
do $$ declare t text; begin
  foreach t in array array['pp_events','pp_event_daily','pp_badges','pp_user_badges','pp_seg_freq','pp_segment_best','pp_segment_stats',
                           'pp_grade_thresholds','pp_exam_dates','pp_session_engine','pp_nudge_rules','pp_nudge_log',
                           'pp_drill_cards','pp_drill_runs','pp_parent_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------- shared helpers ----------
-- Study time for one part, from the quiz's own time_ms (C12). Capped (3 min, or 4 min a mark, at most 30 min)
-- so leaving a question open can't pad the number.
create or replace function public.pp__part_ms(p_ms int, p_max numeric) returns int
language sql immutable set search_path = public as $$
  select least(greatest(coalesce(p_ms, 0), 0), least(1800000, greatest(180000, (coalesce(p_max, 1) * 240000)::int)))
$$;

-- Minutes and parts per local day for one student (quiz parts plus warm-up drills).
create or replace function public.pp__study_days(p_uid uuid, p_from date, p_to date)
returns table(day date, ms bigint, parts int) language sql stable security definer set search_path = public as $$
  select d, sum(ms)::bigint, sum(parts)::int from (
    select s.local_date d, sum(pp__part_ms(a.time_ms, a.marks_max)) ms, count(*) filter (where not a.skipped) parts
    from pp_sessions s join pp_attempts a on a.session_id = s.id
    where s.user_id = p_uid and s.local_date between p_from and p_to
    group by s.local_date
    union all
    select r.local_date, sum(least(r.ms, 120000)), 0 from pp_drill_runs r
    where r.user_id = p_uid and r.local_date between p_from and p_to group by r.local_date
  ) x group by d
$$;

-- Whole minutes studied by one student between two days (for the friends view, C12).
create or replace function public.pp__study_minutes(p_uid uuid, p_from date, p_to date) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((sum(ms) / 60000)::int, 0) from pp__study_days(p_uid, p_from, p_to)
$$;

create or replace function public.pp__grade_rank(g text) returns int
language sql immutable set search_path = public as $$
  select case g when 'A*' then 8 when 'A' then 7 when 'B' then 6 when 'C' then 5 when 'D' then 4
                when 'E' then 3 when 'F' then 2 when 'G' then 1 else 0 end
$$;
create or replace function public.pp__rank_grade(r int) returns text
language sql immutable set search_path = public as $$
  select case r when 8 then 'A*' when 7 then 'A' when 6 then 'B' when 5 then 'C' when 4 then 'D'
                when 3 then 'E' when 2 then 'F' when 1 then 'G' else 'U' end
$$;

do $$ declare f text; begin
  -- pp__valid_targets stays callable: the profile check constraint runs it as the updating user.
  foreach f in array array['pp__part_ms(integer, numeric)','pp__study_days(uuid, date, date)',
                           'pp__study_minutes(uuid, date, date)','pp__grade_rank(text)','pp__rank_grade(integer)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;
