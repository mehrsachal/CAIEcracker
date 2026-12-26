-- B01 Social core: profile columns, schools, friends, blocks, reports, weekly rollup, feed, kudos.
-- Feature study E1 to E9, F5, decisions 1 to 3. Everything is read and written through app_* / admin_* RPCs
-- (B02, B03); the tables have RLS on and no policies, so the browser can't read them directly.

create extension if not exists pg_trgm with schema extensions;

-- ---------- profile columns (owned by the social helper; is_bot is shared) ----------
alter table public.pp_profiles
  add column if not exists is_bot boolean not null default false,
  add column if not exists username text,
  add column if not exists username_changed_at timestamptz,
  add column if not exists is_searchable boolean not null default true,
  add column if not exists flag_country text,
  add column if not exists flag_hidden boolean not null default false,
  add column if not exists flag_confirmed boolean not null default false,
  add column if not exists flag_changed_at timestamptz,
  add column if not exists school_id bigint,
  add column if not exists school_changed_at timestamptz,
  add column if not exists city text,
  add column if not exists show_city boolean not null default false,
  add column if not exists discord_username text,
  add column if not exists show_discord boolean not null default false,
  add column if not exists discord_asked boolean not null default false,
  add column if not exists profile_visibility text not null default 'auto',
  add column if not exists share_activity boolean not null default true,
  -- privacy switches from spec 05: predicted grades off, study time on, "Near you" on (16+ only, enforced in code)
  add column if not exists show_grades boolean not null default false,
  add column if not exists show_study_time boolean not null default true,
  add column if not exists near_you boolean not null default true;

do $$ begin
  alter table public.pp_profiles drop constraint if exists pp_profiles_username_chk;
  alter table public.pp_profiles add constraint pp_profiles_username_chk check (username is null or username ~ '^[a-z0-9_.]{3,20}$');
  alter table public.pp_profiles drop constraint if exists pp_profiles_flag_chk;
  alter table public.pp_profiles add constraint pp_profiles_flag_chk check (flag_country is null or flag_country ~ '^[A-Z]{2}$');
  alter table public.pp_profiles drop constraint if exists pp_profiles_city_chk;
  alter table public.pp_profiles add constraint pp_profiles_city_chk check (city is null or char_length(city) between 2 and 40);
  alter table public.pp_profiles drop constraint if exists pp_profiles_discord_chk;
  alter table public.pp_profiles add constraint pp_profiles_discord_chk check (discord_username is null or discord_username ~ '^[a-z0-9_.]{2,32}$');
  alter table public.pp_profiles drop constraint if exists pp_profiles_visibility_chk;
  alter table public.pp_profiles add constraint pp_profiles_visibility_chk check (profile_visibility in ('auto','public','school','friends'));
end $$;
create unique index if not exists pp_profiles_username_uq on public.pp_profiles (username) where username is not null;
create index if not exists pp_profiles_school on public.pp_profiles (school_id) where school_id is not null;

-- ---------- schools ----------
create table if not exists public.pp_schools (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 3 and 120),
  city text check (city is null or char_length(city) <= 60),
  country text not null check (country ~ '^[A-Z]{2}$'),
  osm_id text unique check (osm_id is null or osm_id ~ '^[nwr][0-9]{1,12}$'),
  source text not null default 'osm' check (source in ('osm','student','admin')),
  added_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  hidden boolean not null default false,
  merged_into bigint references public.pp_schools(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists pp_schools_search on public.pp_schools
  using gin ((lower(name || ' ' || coalesce(city, ''))) extensions.gin_trgm_ops) where not hidden and merged_into is null;
create index if not exists pp_schools_queue on public.pp_schools (created_at) where reviewed_at is null and source = 'student';
alter table public.pp_schools enable row level security;
revoke all on public.pp_schools from anon, authenticated;

do $$ begin
  alter table public.pp_profiles drop constraint if exists pp_profiles_school_fk;
  alter table public.pp_profiles add constraint pp_profiles_school_fk foreign key (school_id) references public.pp_schools(id) on delete set null;
end $$;

-- ---------- friends, blocks, reports ----------
create table if not exists public.pp_friend_links (
  a uuid not null references auth.users(id) on delete cascade,
  b uuid not null references auth.users(id) on delete cascade,
  requester uuid not null,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  primary key (a, b),
  check (a < b),
  check (requester in (a, b))
);
create index if not exists pp_friend_links_b on public.pp_friend_links (b);
create index if not exists pp_friend_links_req on public.pp_friend_links (requester, created_at);
alter table public.pp_friend_links enable row level security;
revoke all on public.pp_friend_links from anon, authenticated;

create table if not exists public.pp_blocks (
  blocker uuid not null references auth.users(id) on delete cascade,
  blocked uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index if not exists pp_blocks_blocked on public.pp_blocks (blocked);
alter table public.pp_blocks enable row level security;
revoke all on public.pp_blocks from anon, authenticated;

create table if not exists public.pp_reports (
  id bigint generated always as identity primary key,
  reporter uuid not null references auth.users(id) on delete cascade,
  target_user uuid references auth.users(id) on delete cascade,
  target_school bigint references public.pp_schools(id) on delete cascade,
  reason text not null check (reason in ('rude_name','fake_profile','pretending','unsafe','spam','wrong_school','other')),
  context text not null default 'profile' check (context in ('profile','search','feed','board','school','duel','suggestion')),
  status text not null default 'open' check (status in ('open','actioned','dismissed')),
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid,
  check ((target_user is null) <> (target_school is null))
);
create unique index if not exists pp_reports_once on public.pp_reports (reporter, coalesce(target_user::text, target_school::text)) where status = 'open';
create index if not exists pp_reports_open on public.pp_reports (created_at) where status = 'open';
alter table public.pp_reports enable row level security;
revoke all on public.pp_reports from anon, authenticated;

-- Simple per-user counters for rate limits (search, requests, reports, school adds).
create table if not exists public.pp_rate (
  user_id uuid not null references auth.users(id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null default now(),
  n int not null default 0,
  primary key (user_id, bucket)
);
alter table public.pp_rate enable row level security;
revoke all on public.pp_rate from anon, authenticated;

-- ---------- weekly rollup (study time + verified marks per user, week, subject) ----------
-- Kept up to date by a statement trigger on pp_attempts, so boards never scan raw attempts.
create table if not exists public.pp_social_weekly (
  week_start date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_code text not null,
  questions int not null default 0,
  verified_n int not null default 0,
  verified_marks numeric not null default 0,
  verified_max numeric not null default 0,
  study_ms bigint not null default 0,
  primary key (week_start, user_id, subject_code)
);
create index if not exists pp_social_weekly_user on public.pp_social_weekly (user_id, week_start);
alter table public.pp_social_weekly enable row level security;
revoke all on public.pp_social_weekly from anon, authenticated;

-- ---------- feed (fixed templates only) and kudos ----------
create table if not exists public.pp_feed (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('paper_done','quiz_great','streak','badge','duel_win','new_best','boss_full')),
  subject_code text check (subject_code is null or subject_code ~ '^[0-9]{4}$'),
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and length(data::text) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists pp_feed_user on public.pp_feed (user_id, id desc);
create index if not exists pp_feed_created on public.pp_feed (created_at);
alter table public.pp_feed enable row level security;
revoke all on public.pp_feed from anon, authenticated;

create table if not exists public.pp_kudos (
  feed_id bigint not null references public.pp_feed(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reaction smallint not null default 0 check (reaction between 0 and 4), -- 👏 🔥 💪 🎯 🧠
  created_at timestamptz not null default now(),
  primary key (feed_id, user_id)
);
create index if not exists pp_kudos_user on public.pp_kudos (user_id, created_at);
alter table public.pp_kudos enable row level security;
revoke all on public.pp_kudos from anon, authenticated;

insert into public.pp_settings(key, value, is_public) values
  ('school_rank_min_students', '5', false),
  ('social_friend_cap', '300', false)
on conflict (key) do nothing;

-- ---------- internal helpers ----------
-- Under 16 (feature study decision 2): one rule for the whole app, kept in the engine's generated column
-- pp_profiles.under16 (migration A01): Years 9 to 11, Other, unknown and O Level count as under 16; only
-- Years 12 and 13 count as 16 or over. No profile row counts as under 16.
create or replace function public.pp__is_minor(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.under16 from pp_profiles p where p.user_id = p_uid), true)
$$;

-- Who can see a profile: 'public' (16+ only), 'school' (friends and own school), 'friends'.
-- Security review B2-H1 / B2-M1: 'auto' (the default) means friends only for under-16s and school only for 16+.
-- 'public' needs the student to pick it and is never honoured for an under-16 (it falls back to friends only).
create or replace function public.pp__vis(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
           when p.profile_visibility = 'friends' then 'friends'
           when p.profile_visibility = 'school' then 'school'
           when pp__is_minor(p.user_id) then 'friends'
           when p.profile_visibility = 'public' then 'public'
           else 'school' end
  from pp_profiles p where p.user_id = p_uid
$$;

-- Security review B2-H1: under-16s can't be found by username unless they turn it on; 16+ can be by default.
-- Set when the profile is made and whenever school year or level moves a student between the two groups
-- (the same rule as the generated column pp_profiles.under16 in A01, which BEFORE triggers can't read yet).
create or replace function public.pp__profile_age_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare u_new boolean; u_old boolean;
begin
  u_new := new.school_year is null or new.school_year not in (12, 13) or coalesce(new.level, '') in ('O', 'both');
  if tg_op = 'INSERT' then
    new.is_searchable := not u_new and not coalesce(new.is_bot, false);
  else
    u_old := old.school_year is null or old.school_year not in (12, 13) or coalesce(old.level, '') in ('O', 'both');
    if u_new is distinct from u_old then new.is_searchable := not u_new and not new.is_bot; end if;
  end if;
  return new;
end $$;
revoke execute on function public.pp__profile_age_defaults() from public, anon, authenticated;
create or replace trigger pp_profiles_age_defaults before insert or update of school_year, level on public.pp_profiles
  for each row execute function public.pp__profile_age_defaults();
-- profiles that exist before this migration: under-16s start hidden from search
update public.pp_profiles set is_searchable = false where under16 and is_searchable;

create or replace function public.pp__are_friends(p_x uuid, p_y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pp_friend_links f where f.a = least(p_x, p_y) and f.b = greatest(p_x, p_y) and f.status = 'accepted')
$$;

create or replace function public.pp__blocked(p_x uuid, p_y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pp_blocks k where (k.blocker = p_x and k.blocked = p_y) or (k.blocker = p_y and k.blocked = p_x))
$$;

create or replace function public.pp__same_school(p_x uuid, p_y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pp_profiles a join pp_profiles b on b.user_id = p_y
                 where a.user_id = p_x and a.school_id is not null and a.school_id = b.school_id)
$$;

create or replace function public.pp__can_see(p_viewer uuid, p_target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_target is null then false
    when p_viewer = p_target then true
    when p_viewer is null then coalesce(pp__vis(p_target), 'friends') = 'public'
    when pp__blocked(p_viewer, p_target) then false
    else case coalesce(pp__vis(p_target), 'friends')
           when 'public' then true
           when 'school' then pp__are_friends(p_viewer, p_target) or pp__same_school(p_viewer, p_target)
           else pp__are_friends(p_viewer, p_target) end
  end
$$;

-- A person as another student sees them in a list. Hidden people come back with no name or id.
create or replace function public.pp__person(p_viewer uuid, p_target uuid, p_show_username boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when pp__can_see(p_viewer, p_target) then jsonb_build_object(
      'user_id', p.user_id, 'username', p.username, 'name', coalesce(nullif(p.display_name, ''), p.username),
      'flag', case when p.flag_hidden or not p.flag_confirmed then null else p.flag_country end, 'named', true, 'me', p.user_id = p_viewer,
      'bot', p.is_bot)
    when p_show_username then jsonb_build_object('user_id', p.user_id, 'username', p.username, 'name', p.username,
      'flag', null, 'named', true, 'me', false, 'bot', p.is_bot)
    else jsonb_build_object('named', false, 'name', 'A student', 'me', false)
  end
  from pp_profiles p where p.user_id = p_target
$$;

-- Country for boards and suggestions: the school's country, else the flag the student chose.
create or replace function public.pp__country(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(s.country, p.flag_country) from pp_profiles p left join pp_schools s on s.id = p.school_id where p.user_id = p_uid
$$;

create or replace function public.pp__week(p_offset int default 0) returns date
language sql stable as $$ select (date_trunc('week', now() at time zone 'UTC'))::date - 7 * greatest(0, least(p_offset, 8)) $$;

create or replace function public.pp__rate_ok(p_uid uuid, p_bucket text, p_max int, p_window interval) returns boolean
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  insert into pp_rate as r (user_id, bucket, window_start, n) values (p_uid, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update set
    n = case when r.window_start < now() - p_window then 1 else r.n + 1 end,
    window_start = case when r.window_start < now() - p_window then now() else r.window_start end
  returning n into v;
  return v <= p_max;
end $$;

-- Name filter for usernames, school names and cities: no rude words (English and Roman Urdu),
-- no links, emails or phone numbers. Short words match whole words only, to avoid "Scunthorpe" problems.
create or replace function public.pp__name_ok(p_text text) returns boolean
language plpgsql immutable set search_path = public as $$
declare t text; squashed text; w text;
  long_words text[] := array['fuck','bitch','nigger','nigga','whore','slut','porn','rapist','penis','vagina',
    'pussy','bastard','wanker','motherf','asshole','dickhead','retard','faggot','chutiya','chutia','chootia','bhenchod','behenchod',
    'benchod','bhenchodd','madarchod','maderchod','madarjat','haramzada','haramzadi','haramkhor','harami','bhosdi','bhosda','gaandu',
    'gandu','randi','kanjar','kanjri','lauda','lawda','lodu','chodu','tatti','hitler','isis','terrorist','sexy','xxx','onlyfans'];
  short_words text[] := array['shit','cunt','fuk','ass','sex','dick','cock','tits','lund','gand','kutta','kutti','suar','khota','fck','wtf','stfu','kys','nazi','pimp'];
begin
  if p_text is null then return true; end if;
  t := lower(p_text);
  if t ~ '(https?:|www\.|\.(com|net|org|pk|gg|io|me)\b|@|discord\.gg|t\.me|wa\.me|[0-9][0-9 ()+-]{7,}[0-9])' then return false; end if;
  t := translate(t, '013457@$!|', 'oieastasii');
  squashed := regexp_replace(t, '[^a-z]', '', 'g');
  foreach w in array long_words loop
    if position(w in squashed) > 0 then return false; end if;
  end loop;
  t := ' ' || regexp_replace(t, '[^a-z]+', ' ', 'g') || ' ';
  foreach w in array short_words loop
    if position(' ' || w || ' ' in t) > 0 or position(' ' || w || 's ' in t) > 0 then return false; end if;
  end loop;
  return true;
end $$;

create or replace function public.pp__norm_name(p_text text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9 ]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;

-- ---------- weekly rollup trigger ----------
-- Verified = multiple choice marked by the server or AI-checked. Self-marked answers count towards
-- questions and study time only. Study time per question is capped at 15 minutes so it can't be padded.
create or replace function public.pp__social_rollup_attempts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into pp_social_weekly as w (week_start, user_id, subject_code, questions, verified_n, verified_marks, verified_max, study_ms)
  select (date_trunc('week', n.created_at at time zone 'UTC'))::date, n.user_id, coalesce(n.subject_code, '0000'),
         count(*) filter (where not coalesce(n.skipped, false)),
         count(*) filter (where not coalesce(n.skipped, false) and n.marking_method in ('auto', 'ai')),
         coalesce(sum(n.marks_awarded) filter (where not coalesce(n.skipped, false) and n.marking_method in ('auto', 'ai')), 0),
         coalesce(sum(n.marks_max) filter (where not coalesce(n.skipped, false) and n.marking_method in ('auto', 'ai')), 0),
         coalesce(sum(least(greatest(coalesce(n.time_ms, 0), 0), 900000)) filter (where not coalesce(n.skipped, false)), 0)
  from new_rows n where n.user_id is not null
    and not exists (select 1 from pp_profiles b where b.user_id = n.user_id and b.is_bot)
  group by 1, 2, 3
  on conflict (week_start, user_id, subject_code) do update set
    questions = w.questions + excluded.questions, verified_n = w.verified_n + excluded.verified_n,
    verified_marks = w.verified_marks + excluded.verified_marks, verified_max = w.verified_max + excluded.verified_max,
    study_ms = w.study_ms + excluded.study_ms;
  return null;
exception when others then
  return null; -- never block saving a session
end $$;
drop trigger if exists pp_social_rollup on public.pp_attempts;
create trigger pp_social_rollup after insert on public.pp_attempts
  referencing new table as new_rows for each statement execute function public.pp__social_rollup_attempts();

-- Backfill the last 8 weeks once.
insert into public.pp_social_weekly (week_start, user_id, subject_code, questions, verified_n, verified_marks, verified_max, study_ms)
select (date_trunc('week', a.created_at at time zone 'UTC'))::date, a.user_id, coalesce(a.subject_code, '0000'),
       count(*) filter (where not coalesce(a.skipped, false)),
       count(*) filter (where not coalesce(a.skipped, false) and a.marking_method in ('auto', 'ai')),
       coalesce(sum(a.marks_awarded) filter (where not coalesce(a.skipped, false) and a.marking_method in ('auto', 'ai')), 0),
       coalesce(sum(a.marks_max) filter (where not coalesce(a.skipped, false) and a.marking_method in ('auto', 'ai')), 0),
       coalesce(sum(least(greatest(coalesce(a.time_ms, 0), 0), 900000)) filter (where not coalesce(a.skipped, false)), 0)
from public.pp_attempts a
where a.created_at > now() - interval '8 weeks' and a.user_id is not null
group by 1, 2, 3
on conflict (week_start, user_id, subject_code) do nothing;

-- ---------- feed posting (fixed templates; data holds numbers and short codes only) ----------
create or replace function public.pp__feed_post(p_uid uuid, p_kind text, p_subject text, p_data jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; k text; v jsonb;
begin
  if p_uid is null or p_kind not in ('paper_done','quiz_great','streak','badge','duel_win','new_best','boss_full') then return null; end if;
  if not exists (select 1 from pp_profiles where user_id = p_uid and share_activity and not is_bot) then return null; end if;
  if jsonb_typeof(coalesce(p_data, '{}')) <> 'object' then return null; end if;
  for k, v in select key, value from jsonb_each(coalesce(p_data, '{}')) loop
    if k !~ '^[a-z_]{1,20}$' then return null; end if;
    if jsonb_typeof(v) = 'number' then continue; end if;
    if jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[A-Za-z0-9_/.:-]{1,40}$' then continue; end if;
    return null;
  end loop;
  -- at most 4 posts a day per student, so a busy day doesn't flood friends' feeds
  if (select count(*) from pp_feed where user_id = p_uid and created_at > now() - interval '1 day') >= 4 then return null; end if;
  insert into pp_feed(user_id, kind, subject_code, data) values (p_uid, p_kind, case when p_subject ~ '^[0-9]{4}$' then p_subject end, coalesce(p_data, '{}'))
  returning id into v_id;
  return v_id;
exception when others then return null;
end $$;

-- After a session: a full paper, or a quiz of 5+ checked answers at 80% or more.
-- Scores are from checked marks only (multiple choice or AI), never self-marked ones.
create or replace function public.pp__social_after_session() returns trigger
language plpgsql security definer set search_path = public as $$
declare vn int; vm numeric; vx numeric; tx numeric;
begin
  -- pp_sessions.finished_at is never null (it defaults to now() on insert and the saver sets it again in the
  -- same transaction), so "the session was just saved" is the moment its totals arrive: marks_max goes from 0.
  -- A late AI mark (app_attach_ai_check) changes marks_awarded only, so it never posts twice.
  if new.finished_at is null or coalesce(old.marks_max, 0) <> 0 or coalesce(new.marks_max, 0) = 0 then return new; end if;
  select count(*) filter (where not skipped and marking_method in ('auto','ai')),
         coalesce(sum(marks_awarded) filter (where not skipped and marking_method in ('auto','ai')), 0),
         coalesce(sum(marks_max) filter (where not skipped and marking_method in ('auto','ai')), 0),
         coalesce(sum(marks_max), 0)
    into vn, vm, vx, tx
  from pp_attempts where session_id = new.id;
  if new.mode = 'paper' then
    -- the score shows only when every mark on the paper was checked (multiple choice or AI), never self-marked
    perform pp__feed_post(new.user_id, 'paper_done', new.subject_code,
      jsonb_strip_nulls(jsonb_build_object('paper', case when new.paper_code ~ '^[A-Za-z0-9_/.:-]{1,40}$' then new.paper_code end,
        'marks', case when vx > 0 and vx = tx then vm end, 'max', case when vx > 0 and vx = tx then vx end)));
  elsif vn >= 5 and vx > 0 and vm * 5 >= vx * 4 then
    perform pp__feed_post(new.user_id, 'quiz_great', new.subject_code, jsonb_build_object('n', vn, 'pct', round(100 * vm / vx)));
  end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists pp_social_after_session on public.pp_sessions;
create trigger pp_social_after_session after update of marks_max, finished_at on public.pp_sessions
  for each row execute function public.pp__social_after_session();

create or replace function public.pp__social_after_streak() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.streak > coalesce(old.streak, 0) and new.streak in (3, 7, 14, 30, 50, 100, 200, 365) then
    perform pp__feed_post(new.user_id, 'streak', null, jsonb_build_object('days', new.streak));
  end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists pp_social_after_streak on public.pp_profiles;
create trigger pp_social_after_streak after update of streak on public.pp_profiles
  for each row execute function public.pp__social_after_streak();

-- Badge earned -> feed item. The badges table belongs to the engine helper; the trigger is added only if it exists
-- (re-running this file after the engine's migration adds it).
create or replace function public.pp__social_after_badge() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pp__feed_post(new.user_id, 'badge', null, jsonb_build_object('badge', new.badge_id));
  return new;
exception when others then return new;
end $$;
do $$ begin
  if to_regclass('public.pp_user_badges') is not null then
    execute 'drop trigger if exists pp_social_after_badge on public.pp_user_badges';
    execute 'create trigger pp_social_after_badge after insert on public.pp_user_badges for each row execute function public.pp__social_after_badge()';
  end if;
end $$;

-- Internal helpers are not callable from the browser.
revoke execute on function public.pp__is_minor(uuid), public.pp__vis(uuid), public.pp__are_friends(uuid, uuid),
  public.pp__blocked(uuid, uuid), public.pp__same_school(uuid, uuid), public.pp__can_see(uuid, uuid),
  public.pp__person(uuid, uuid, boolean), public.pp__country(uuid), public.pp__week(int),
  public.pp__rate_ok(uuid, text, int, interval), public.pp__name_ok(text), public.pp__norm_name(text),
  public.pp__social_rollup_attempts(), public.pp__feed_post(uuid, text, text, jsonb),
  public.pp__social_after_session(), public.pp__social_after_streak(), public.pp__social_after_badge()
  from public, anon, authenticated;
