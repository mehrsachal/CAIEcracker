-- C01 Practice bots (feature study E19, decision 1) and arena settings.
-- Bots are pp_profiles rows with is_bot = true and no sign-in account. They play only in the live arena,
-- always carry a "Practice bot" label for students, and never earn credits or count in any stats.

-- ---------- profiles: is_bot, and bot rows without an auth.users row ----------
alter table public.pp_profiles add column if not exists is_bot boolean not null default false;

-- Real profiles keep their link to auth.users (and are still deleted with the account) through a generated
-- column that is empty for bots, because a foreign key cannot be partial.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'pp_profiles' and column_name = 'auth_user_id') then
    alter table public.pp_profiles
      add column auth_user_id uuid generated always as (case when is_bot then null else user_id end) stored;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pp_profiles_auth_user_fkey') then
    alter table public.pp_profiles add constraint pp_profiles_auth_user_fkey
      foreign key (auth_user_id) references auth.users(id) on delete cascade;
  end if;
  if exists (select 1 from pg_constraint where conname = 'pp_profiles_user_id_fkey' and conrelid = 'public.pp_profiles'::regclass) then
    alter table public.pp_profiles drop constraint pp_profiles_user_id_fkey;
  end if;
end $$;
create index if not exists pp_profiles_bots on public.pp_profiles (user_id) where is_bot;

-- Nobody can turn a real account into a bot (or back), and only admins create bots.
create or replace function public.pp__guard_bot_flag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.is_bot is distinct from old.is_bot then
    raise exception 'is_bot cannot change' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.is_bot then
    if auth.uid() is not null and not pp_is_admin(auth.uid()) then
      raise exception 'Admins only' using errcode = '42501';
    end if;
    if exists (select 1 from auth.users where id = new.user_id) then
      raise exception 'A bot cannot use a real account id' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.pp__guard_bot_flag() from public, anon, authenticated;
drop trigger if exists pp_guard_bot_flag on public.pp_profiles;
create trigger pp_guard_bot_flag before insert or update of is_bot on public.pp_profiles
  for each row execute function public.pp__guard_bot_flag();

create or replace function public.pp__is_bot(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_bot from pp_profiles where user_id = p_uid), false)
$$;
revoke execute on function public.pp__is_bot(uuid) from public, anon, authenticated;

-- ---------- bot settings (admin only) ----------
create table if not exists public.pp_bots (
  user_id uuid primary key references public.pp_profiles(user_id) on delete cascade,
  avatar text not null default '🤖',
  -- accuracy in percent per subject code, plus "default": {"default": 60, "9702": 75}
  skill jsonb not null default '{"default": 60}'::jsonb,
  speed_min_s int not null default 6 check (speed_min_s between 2 and 60),
  speed_max_s int not null default 20 check (speed_max_s between 2 and 90),
  -- hours of the day (Pakistan time, 0 to 23) when the bot plays; empty means any hour
  active_hours int[] not null default '{}',
  paused boolean not null default false,
  duels int not null default 0,
  wins int not null default 0,
  last_duel_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  check (speed_max_s >= speed_min_s),
  check (jsonb_typeof(skill) = 'object')
);
alter table public.pp_bots enable row level security;
revoke all on public.pp_bots from anon, authenticated;

-- ---------- arena settings ----------
insert into public.pp_settings(key, value) values ('arena', '{
  "enabled": true,
  "bots_enabled": true,
  "bot_wait_s": 20,
  "live_questions": 10,
  "link_questions": 10,
  "question_s": 45,
  "boss_enabled": true,
  "challenges_enabled": true,
  "radar_enabled": true,
  "link_days": 7,
  "realtime_cap": 150,
  "boss_min_attempts": 20,
  "boss_reward": 1,
  "boss_school_target": 5,
  "boss_school_bonus": 1
}'::jsonb) on conflict (key) do nothing;

create or replace function public.pp__arena_int(p_key text, p_default int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value ->> p_key)::int from pp_settings where key = 'arena' and jsonb_typeof(value -> p_key) = 'number'), p_default)
$$;
create or replace function public.pp__arena_on(p_key text, p_default boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value ->> p_key)::boolean from pp_settings where key = 'arena' and jsonb_typeof(value -> p_key) = 'boolean'), p_default)
$$;
revoke execute on function public.pp__arena_int(text, int), public.pp__arena_on(text, boolean) from public, anon, authenticated;

-- The set avatars a bot may use (no uploads, no free text).
create or replace function public.pp__bot_avatars() returns text[]
language sql immutable as $$ select array['🤖','🦊','🐼','🦉','🐯','🐙','🐧','🐢','🦁','🐨','🐸','🦝'] $$;
revoke execute on function public.pp__bot_avatars() from public, anon, authenticated;

create or replace function public.admin_arena_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select value from pp_settings where key = 'arena'), '{}'::jsonb);
end $$;

create or replace function public.admin_set_arena_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); k text; v jsonb; cur jsonb;
  lims constant jsonb := '{"bot_wait_s":[3,120],"live_questions":[3,15],"link_questions":[5,20],"question_s":[10,120],
    "link_days":[1,30],"realtime_cap":[0,500],"boss_min_attempts":[5,1000],"boss_reward":[0,10],
    "boss_school_target":[2,500],"boss_school_bonus":[0,10]}';
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'settings must be an object'; end if;
  for k, v in select * from jsonb_each(p) loop
    if k in ('enabled', 'bots_enabled', 'boss_enabled', 'challenges_enabled', 'radar_enabled') then
      if jsonb_typeof(v) <> 'boolean' then raise exception '% must be true or false', k; end if;
    elsif lims ? k then
      if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)
         or (v #>> '{}')::int not between (lims -> k ->> 0)::int and (lims -> k ->> 1)::int then
        raise exception '% must be a whole number from % to %', k, lims -> k ->> 0, lims -> k ->> 1;
      end if;
    else
      raise exception 'Unknown arena setting %', k;
    end if;
  end loop;
  select coalesce(value, '{}'::jsonb) into cur from pp_settings where key = 'arena';
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values ('arena', coalesce(cur, '{}'::jsonb) || p, false, now(), uid)
  on conflict (key) do update set value = coalesce(pp_settings.value, '{}'::jsonb) || p, updated_at = now(), updated_by = uid;
  return admin_arena_settings();
end $$;

-- ---------- admin bot manager ----------
create or replace function public.admin_bots() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h int := extract(hour from now() at time zone 'Asia/Karachi')::int;
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', b.user_id, 'name', p.display_name, 'avatar', b.avatar, 'skill', b.skill,
      'speed_min_s', b.speed_min_s, 'speed_max_s', b.speed_max_s, 'active_hours', b.active_hours,
      'paused', b.paused, 'duels', b.duels, 'wins', b.wins, 'last_duel_at', b.last_duel_at,
      'created_at', b.created_at,
      'on_now', not b.paused and (cardinality(b.active_hours) = 0 or h = any(b.active_hours)))
    order by b.created_at)
    from pp_bots b join pp_profiles p on p.user_id = b.user_id and p.is_bot), '[]'::jsonb);
end $$;

-- Creates (p_id null) or edits a bot. Names are chosen by the admin: 2 to 20 letters, numbers, spaces or . _ ' -
create or replace function public.admin_save_bot(p_id uuid, p_name text, p_avatar text, p_skill jsonb,
  p_speed_min int, p_speed_max int, p_hours int[], p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); v_id uuid := p_id; v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  k text; v jsonb; h int;
begin
  if v_name !~ '^[A-Za-z0-9 ._''-]{2,20}$' then
    raise exception 'Bot names need 2 to 20 letters, numbers or spaces';
  end if;
  if exists (select 1 from pp_profiles where is_bot and lower(display_name) = lower(v_name) and user_id is distinct from p_id) then
    raise exception 'Another bot already has that name';
  end if;
  if coalesce(p_avatar, '') <> all (pp__bot_avatars()) then raise exception 'Pick one of the set avatars'; end if;
  if jsonb_typeof(p_skill) <> 'object' then raise exception 'skill must look like {"default": 60, "9702": 75}'; end if;
  for k, v in select * from jsonb_each(p_skill) loop
    if k <> 'default' and not exists (select 1 from pp_subject_access where subject_code = k) then
      raise exception 'Unknown subject % in skill', k;
    end if;
    if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 5 and 98 then
      raise exception 'Skill for % must be 5 to 98 (percent right)', k;
    end if;
  end loop;
  if p_speed_min is null or p_speed_max is null or p_speed_min not between 2 and 60 or p_speed_max not between p_speed_min and 90 then
    raise exception 'Answer time must be 2 to 90 seconds, slowest at least the fastest';
  end if;
  foreach h in array coalesce(p_hours, '{}') loop
    if h not between 0 and 23 then raise exception 'Hours must be 0 to 23'; end if;
  end loop;

  if v_id is null then
    v_id := gen_random_uuid();
    -- onboarded_at stays empty so a bot is never counted as a student in Admin analytics.
    insert into pp_profiles(user_id, display_name, is_bot, subjects)
    values (v_id, v_name, true, array(select k2 from jsonb_object_keys(p_skill) k2 where k2 <> 'default'));
    insert into pp_bots(user_id, avatar, skill, speed_min_s, speed_max_s, active_hours, paused, created_by)
    values (v_id, p_avatar, p_skill, p_speed_min, p_speed_max, (select coalesce(array_agg(distinct x order by x), '{}') from unnest(coalesce(p_hours, '{}')) x), coalesce(p_paused, false), uid);
  else
    if not exists (select 1 from pp_bots where user_id = v_id) then raise exception 'No such bot'; end if;
    update pp_profiles set display_name = v_name, updated_at = now(),
      subjects = array(select k2 from jsonb_object_keys(p_skill) k2 where k2 <> 'default')
    where user_id = v_id and is_bot;
    update pp_bots set avatar = p_avatar, skill = p_skill, speed_min_s = p_speed_min, speed_max_s = p_speed_max,
      active_hours = (select coalesce(array_agg(distinct x order by x), '{}') from unnest(coalesce(p_hours, '{}')) x),
      paused = coalesce(p_paused, false), updated_at = now()
    where user_id = v_id;
  end if;
  return admin_bots();
end $$;

create or replace function public.admin_pause_bot(p_id uuid, p_paused boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  update pp_bots set paused = coalesce(p_paused, true), updated_at = now() where user_id = p_id;
  return admin_bots();
end $$;

-- Deleting a bot keeps finished duels readable for the students who played it (their row keeps the
-- name it showed), and removes the bot's own rows.
create or replace function public.admin_delete_bot(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_profiles where user_id = p_id and is_bot;
  return admin_bots();
end $$;

revoke all on function public.admin_arena_settings(), public.admin_set_arena_settings(jsonb), public.admin_bots(),
  public.admin_save_bot(uuid, text, text, jsonb, int, int, int[], boolean), public.admin_pause_bot(uuid, boolean),
  public.admin_delete_bot(uuid) from public, anon;
grant execute on function public.admin_arena_settings(), public.admin_set_arena_settings(jsonb), public.admin_bots(),
  public.admin_save_bot(uuid, text, text, jsonb, int, int, int[], boolean), public.admin_pause_bot(uuid, boolean),
  public.admin_delete_bot(uuid) to authenticated;
