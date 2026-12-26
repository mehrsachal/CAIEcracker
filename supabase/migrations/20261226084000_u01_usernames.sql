-- U01: usernames (ledger 63; Sachal 26 Dec, "Pickijg username is kuaybkn sign up and can be changed free once and then for 19 credits").
-- A username is chosen during first setup (required) and by existing students without one at their next visit.
-- The first change is free; each later change costs credits (Admin setting username_change_credits, 19 to start),
-- charged in the same step as the change, so a refused or taken name costs nothing. At most one change a day, and an
-- old name is held for its owner for 30 days so nobody can take it to pose as them. A name removed by an admin is
-- held from everyone, and the replacement is free without using the free change. Replaces the 30-day wait.

alter table public.pp_profiles add column if not exists username_free_used boolean not null default false;

create table if not exists public.pp_username_holds (
  username text primary key check (username ~ '^[a-z0-9_.]{3,20}$'),
  user_id uuid references auth.users(id) on delete cascade,   -- null: held from everyone (removed by an admin)
  until timestamptz not null
);
alter table public.pp_username_holds enable row level security;
revoke all on public.pp_username_holds from anon, authenticated;

insert into public.pp_settings(key, value, is_public) values ('username_change_credits', '19', false) on conflict (key) do nothing;

-- A ledger kind for the change, so it shows as "Username change" in the student's credit history.
do $$
declare def text; vals text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
  where conrelid = 'public.pp_credit_ledger'::regclass and conname = 'pp_credit_ledger_kind_check';
  vals := array(select distinct v from unnest(
    coalesce(array(select m[1] from regexp_matches(coalesce(def, ''), '''([a-z_]+)''', 'g') m), '{}')
    || coalesce(string_to_array(substring(coalesce(def, '') from '\{([a-z_,]+)\}'), ','), '{}')
    || array['signup', 'purchase', 'subscription', 'admin', 'reward', 'ai_check', 'refund', 'reversal', 'teacher', 'teacher_pool', 'voucher', 'bonus', 'username']) v
    where v <> '');
  alter table public.pp_credit_ledger drop constraint if exists pp_credit_ledger_kind_check;
  execute format('alter table public.pp_credit_ledger add constraint pp_credit_ledger_kind_check check (kind = any (%L::text[]))', vals);
end $$;

-- Why a name can't be used by this student, or null when it can.
create or replace function public.pp__username_why(p_name text, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p_name !~ '^[a-z0-9_.]{3,20}$' or p_name ~ '^[._]|[._]$|\.\.' then 'format'
    when not pp__name_ok(p_name) or p_name ~ '(admin|caiecracker|cracker|support|moderator|official|staff|cambridge|^nib$|bot$|^bot|system|^root$|teacher)' then 'not_allowed'
    when exists (select 1 from pp_profiles where username = p_name and user_id <> p_user) then 'taken'
    when exists (select 1 from pp_username_holds where username = p_name and until > now() and user_id is distinct from p_user) then 'taken'
  end
$$;
revoke execute on function public.pp__username_why(text, uuid) from public, anon, authenticated;

create or replace function public.pp__username_message(p_why text) returns text
language sql immutable as $$
  select case p_why when 'format' then 'Use 3 to 20 letters, numbers, dots or underscores.'
    when 'not_allowed' then 'Please pick a different username.' when 'taken' then 'That username is taken.' end
$$;

-- Live check while the student types, with a few free names that don't give away who they are.
create or replace function public.app_username_check(p_username text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v text := lower(btrim(coalesce(p_username, ''))); why text; s text; sugg text[] := '{}'; i int := 0;
  adj text[] := array['quiet', 'swift', 'bright', 'calm', 'brave', 'clever', 'lucky', 'sunny', 'steady', 'keen', 'bold', 'neat'];
  noun text[] := array['comet', 'falcon', 'pencil', 'atom', 'orbit', 'maple', 'tiger', 'delta', 'pixel', 'quasar', 'river', 'cedar'];
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not pp__rate_ok(uid, 'username_check', 120, interval '1 hour') then
    return jsonb_build_object('ok', false, 'why', 'slow', 'message', 'Too many checks. Wait a minute and try again.', 'suggestions', '[]'::jsonb);
  end if;
  why := case when v = '' then 'format' else pp__username_why(v, uid) end;
  if v = (select username from pp_profiles where user_id = uid) then why := null; end if;
  while coalesce(array_length(sugg, 1), 0) < 3 and i < 25 loop
    i := i + 1;
    s := adj[1 + floor(random() * array_length(adj, 1))::int] || '_' || noun[1 + floor(random() * array_length(noun, 1))::int] || (10 + floor(random() * 90)::int)::text;
    if pp__username_why(s, uid) is null and not s = any(sugg) then sugg := sugg || s; end if;
  end loop;
  return jsonb_build_object('ok', why is null, 'why', why, 'message', pp__username_message(why), 'suggestions', to_jsonb(sugg));
end $$;
revoke execute on function public.app_username_check(text) from public, anon;
grant execute on function public.app_username_check(text) to authenticated;

drop function if exists public.app_set_username(text);
-- p_price is the price the student was shown; a paid change goes ahead only if it still matches.
create or replace function public.app_set_username(p_username text, p_price int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v text := lower(btrim(coalesce(p_username, ''))); p pp_profiles; why text; price int;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  if v = p.username then return app_social_me(); end if;
  why := pp__username_why(v, uid);
  if why is not null then raise exception '%', pp__username_message(why); end if;
  if p.username is not null and p.username_changed_at > now() - interval '1 day' then
    raise exception 'You can change your username once a day. Try again tomorrow.';
  end if;
  if not pp__rate_ok(uid, 'username', 10, interval '1 day') then raise exception 'Too many tries today. Try again tomorrow.'; end if;
  price := case when p.username is null or not p.username_free_used then 0 else greatest(pp__setting_int('username_change_credits', 19), 0) end;
  if price > 0 then
    if p_price is distinct from price then raise exception 'A username change costs % credits now. Check and try again.', price; end if;
    begin
      perform pp__credit(uid, -price, 'username', 'username:' || v, 'Username change');
    exception when others then
      if sqlerrm like '%insufficient_credits%' then raise exception 'You need % credits to change your username.', price; end if;
      raise;
    end;
  end if;
  delete from pp_username_holds where until < now();
  if p.username is not null then
    insert into pp_username_holds(username, user_id, until) values (p.username, uid, now() + interval '30 days')
    on conflict (username) do update set user_id = excluded.user_id, until = excluded.until where pp_username_holds.user_id is not null;
  end if;
  delete from pp_username_holds where username = v and user_id = uid;
  update pp_profiles set username = v, updated_at = now(),
    username_changed_at = case when p.username is null then username_changed_at else now() end,
    username_free_used = username_free_used or p.username is not null
  where user_id = uid;
  return app_social_me();
exception when unique_violation then raise exception 'That username is taken.';
end $$;
revoke execute on function public.app_set_username(text, int) from public, anon;
grant execute on function public.app_set_username(text, int) to authenticated;

create or replace function public.app_social_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles; s pp_schools; v_minor boolean;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into p from pp_profiles where user_id = uid;
  if not found then return jsonb_build_object('ready', false); end if;
  select * into s from pp_schools where id = p.school_id;
  v_minor := pp__is_minor(uid);
  return jsonb_build_object(
    'ready', true,
    'username', p.username, 'display_name', p.display_name,
    -- Usernames (ledger 63): a name is chosen at sign-up; the first change is free, then each costs credits, at most one a day.
    'username_can_change', p.username is null or p.username_changed_at is null or p.username_changed_at < now() - interval '1 day',
    'username_next_change_at', case when p.username is not null and p.username_changed_at > now() - interval '1 day' then p.username_changed_at + interval '1 day' end,
    'username_price', case when p.username is null or not p.username_free_used then 0 else pp__setting_int('username_change_credits', 19) end,
    'is_searchable', p.is_searchable,
    'flag_country', p.flag_country, 'flag_hidden', p.flag_hidden, 'flag_confirmed', p.flag_confirmed,
    'flag_can_change', not p.flag_confirmed or p.flag_changed_at is null,
    'school', case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'city', s.city, 'country', s.country) end,
    'school_can_change', p.school_changed_at is null or p.school_changed_at < now() - interval '30 days',
    'city', p.city, 'show_city', p.show_city,
    'discord_username', p.discord_username, 'show_discord', p.show_discord,
    'ask_discord', p.discord_username is not null and not p.discord_asked,
    'profile_visibility', p.profile_visibility, 'effective_visibility', pp__vis(uid),
    'share_activity', p.share_activity, 'show_grades', p.show_grades, 'show_study_time', p.show_study_time,
    'near_you', p.near_you and not v_minor,
    'minor', v_minor,
    'requests_in', (select count(*) from pp_friend_links f where f.status = 'pending' and f.requester <> uid and (f.a = uid or f.b = uid)
                     and not pp__blocked(uid, f.requester)),
    'has_practised', exists (select 1 from pp_sessions where user_id = uid and finished_at is not null));
end $$;
revoke execute on function public.app_social_me() from public, anon;
grant execute on function public.app_social_me() to authenticated;

create or replace function public.admin_report_action(p_report bigint, p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); r pp_reports;
begin
  select * into r from pp_reports where id = p_report for update;
  if not found then raise exception 'No such report'; end if;
  case p_action
    when 'dismiss' then null;
    when 'clear_username' then
      if r.target_user is null then raise exception 'Not a student report'; end if;
      -- The removed name is kept from everyone; the student picks a new one for free, and keeps their free change.
      insert into pp_username_holds(username, user_id, until)
      select username, null, now() + interval '10 years' from pp_profiles where user_id = r.target_user and username is not null
      on conflict (username) do update set user_id = null, until = excluded.until;
      update pp_profiles set username = null, username_changed_at = null where user_id = r.target_user;
    when 'clear_details' then
      if r.target_user is null then raise exception 'Not a student report'; end if;
      update pp_profiles set city = null, show_city = false, discord_username = null, show_discord = false where user_id = r.target_user;
    when 'block_school' then
      if r.target_school is null then raise exception 'Not a school report'; end if;
      perform admin_school_action(r.target_school, 'hide');
    else raise exception 'Unknown action';
  end case;
  update pp_reports set status = case when p_action = 'dismiss' then 'dismissed' else 'actioned' end, handled_at = now(), handled_by = uid
  where status = 'open' and coalesce(target_user::text, target_school::text) = coalesce(r.target_user::text, r.target_school::text);
  return admin_social_queue();
end $$;
revoke execute on function public.admin_report_action(bigint, text) from public, anon;
grant execute on function public.admin_report_action(bigint, text) to authenticated;

-- Admin: the price of a change after the free one.
create or replace function public.admin_username_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object('change_credits', pp__setting_int('username_change_credits', 19),
    'held', (select count(*) from pp_username_holds where until > now()),
    'paid_changes_30d', (select count(*) from pp_credit_ledger where kind = 'username' and created_at > now() - interval '30 days'));
end $$;
revoke execute on function public.admin_username_settings() from public, anon;
grant execute on function public.admin_username_settings() to authenticated;

create or replace function public.admin_set_username_price(p_credits int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if p_credits is null or p_credits not between 0 and 500 then raise exception 'Use 0 to 500 credits'; end if;
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values ('username_change_credits', to_jsonb(p_credits), false, now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_username_settings();
end $$;
revoke execute on function public.admin_set_username_price(int) from public, anon;
grant execute on function public.admin_set_username_price(int) to authenticated;

-- Help page: the 30-day rule is gone.
update public.pp_support_articles set body = replace(body,
  'You can change your username once every 30 days and your school 30 days after the last change.',
  'You choose a username when you sign up. Your first change is free. After that, each change costs credits, and you can change it at most once a day. Your school can be changed 30 days after the last change.')
where slug = 'username';
update public.pp_support_articles set body = body || ' We ask your age range (not your birth date) at sign-up to set safer defaults for younger students. Only you see it. You can move to a younger range at any time; a change to an older range can be made once, then again 30 days after the last one.'
where slug = 'username' and body not like '%age range%';

-- ---------- Age range (Sachal 26 Dec, "Ask age range and school year") ----------
-- Asked at set-up and once from existing students: no birth date. It decides the under-16 rules together with the school
-- year, and the stricter of the two wins. No answer and "Prefer not to say" count as under 16. Nobody else sees it.
-- No parent accounts or approval steps (Sachal: "add precautionary banners but no need to make it complicated").
alter table public.pp_profiles add column if not exists age_range text check (age_range is null or age_range in ('u13', '13_15', '16_17', '18_plus', 'na'));
alter table public.pp_profiles add column if not exists age_range_changed_at timestamptz;
do $$
declare e text := $e$((school_year is null) or (school_year <> all (array[12, 13])) or (coalesce(level, '') = any (array['O', 'both']))
                     or (coalesce(age_range, '') <> all (array['16_17', '18_plus'])))$e$;
begin
  if current_setting('server_version_num')::int >= 170000 then
    execute 'alter table public.pp_profiles alter column under16 set expression as (' || e || ')';
  else   -- the local test database (PostgreSQL 16) has no SET EXPRESSION
    alter table public.pp_profiles drop column under16;
    execute 'alter table public.pp_profiles add column under16 boolean generated always as (' || e || ') stored';
  end if;
end $$;
-- Search already hides under-16s from strangers, so existing choices are left as they are until a student answers.

create or replace function public.pp__age_rank(p text) returns int language sql immutable as $$
  select case p when '18_plus' then 3 when '16_17' then 2 when '13_15' then 1 else 0 end
$$;

create or replace function public.app_set_age_range(p_range text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_range is null or p_range not in ('u13', '13_15', '16_17', '18_plus', 'na') then raise exception 'Pick one of the age ranges.'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  if p.age_range is not distinct from p_range then return jsonb_build_object('ok', true); end if;
  -- The first answer is free. A change to a younger range takes effect at once; a change to an older range is
  -- allowed once, then 30 days after the last one, so it can't be switched back and forth (security, 26 Dec).
  if p.age_range is not null and pp__age_rank(p_range) > pp__age_rank(p.age_range) then
    if p.age_range_changed_at > now() - interval '30 days' then
      raise exception 'You can change your age range again 30 days after the last change.';
    end if;
    update pp_profiles set age_range_changed_at = now() where user_id = uid;
  end if;
  update pp_profiles set age_range = p_range, updated_at = now() where user_id = uid;
  update pp_profiles set is_searchable = false where user_id = uid and under16 and is_searchable;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.app_set_age_range(text) from public, anon;
grant execute on function public.app_set_age_range(text) to authenticated;

-- What a student still has to tell us (asked once at their next visit): a username and an age range.
create or replace function public.app_basics_needed() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('username', p.username is null, 'age_range', p.age_range is null)
  from pp_profiles p where p.user_id = auth.uid()
$$;
revoke execute on function public.app_basics_needed() from public, anon;
grant execute on function public.app_basics_needed() to authenticated;

-- Admin: totals only, never per student.
create or replace function public.admin_age_totals() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
    select coalesce(age_range, 'not_asked') k, count(*) n from pp_profiles where not coalesce(is_bot, false) group by 1) x);
end $$;
revoke execute on function public.admin_age_totals() from public, anon;
grant execute on function public.admin_age_totals() to authenticated;

-- ---------- Referral code at sign-up (Sachal 26 Dec, "Show option to add referral code when signing up, auto filled if from an invite link") ----------
create table if not exists public.pp_rate_anon (key text primary key, window_start timestamptz not null, n int not null);
alter table public.pp_rate_anon enable row level security;
revoke all on public.pp_rate_anon from anon, authenticated;

-- Before sign-up: who invited them, by username only. Limited per connection (the last forwarded address, which the
-- proxy adds), so codes can't be fished for names. It says nothing about other kinds of code (security, 26 Dec).
create or replace function public.app_invite_preview(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := upper(btrim(coalesce(p_code, ''))); t pp_profiles; n int;
  xff text := coalesce((current_setting('request.headers', true))::jsonb ->> 'x-forwarded-for', '');
  k text := 'invite:' || md5(coalesce(nullif(btrim((regexp_split_to_array(xff, ','))[cardinality(regexp_split_to_array(xff, ','))]), ''), 'none'));
begin
  insert into pp_rate_anon as r (key, window_start, n) values (k, now(), 1)
  on conflict (key) do update set n = case when r.window_start < now() - interval '1 hour' then 1 else r.n + 1 end,
    window_start = case when r.window_start < now() - interval '1 hour' then now() else r.window_start end
  returning r.n into n;
  if n > 20 then return jsonb_build_object('ok', false, 'reason', 'slow'); end if;
  if c !~ '^[0-9A-Z]{4,24}$' then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  select * into t from pp_profiles where invite_code = c and not coalesce(is_bot, false);
  if t.user_id is not null then
    return jsonb_build_object('ok', true, 'by', t.username, 'credits', coalesce((pp__rule(array['invite', 'invitee']) #>> '{}')::int, 5));
  end if;
  return jsonb_build_object('ok', false, 'reason', 'bad_code');
end $$;
revoke execute on function public.app_invite_preview(text) from public;
grant execute on function public.app_invite_preview(text) to anon, authenticated;

-- After sign-in (or later from Credits within 7 days): one inviter per student, never themselves or a bot.
create or replace function public.app_claim_invite(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); inv uuid; made timestamptz; c text := upper(btrim(coalesce(p_code, '')));
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__code_guard(uid, 'invite');
  if exists (select 1 from pp_invites where invitee = uid) then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
  select created_at into made from auth.users where id = uid;
  if made < now() - interval '7 days' then return jsonb_build_object('ok', false, 'reason', 'too_late'); end if;
  if c ~ '^[0-9A-Z]{7,12}$' then select user_id into inv from pp_profiles where invite_code = c and not coalesce(is_bot, false); end if;
  if inv is null then
    insert into pp_code_tries(user_id, kind) values (uid, 'invite');
    if exists (select 1 from pp_vouchers where code = c) then return jsonb_build_object('ok', false, 'reason', 'voucher'); end if;
    if exists (select 1 from pp_class_codes where code = c) then return jsonb_build_object('ok', false, 'reason', 'class'); end if;
    return jsonb_build_object('ok', false, 'reason', 'bad_code');
  end if;
  if inv = uid then return jsonb_build_object('ok', false, 'reason', 'own'); end if;
  insert into pp_invites(invitee, inviter) values (uid, inv) on conflict do nothing;
  return jsonb_build_object('ok', true, 'by', (select username from pp_profiles where user_id = inv));
end $$;

create or replace function public.app_referral_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('can_add', not exists (select 1 from pp_invites where invitee = auth.uid())
           and (select created_at from auth.users where id = auth.uid()) > now() - interval '7 days')
$$;
revoke execute on function public.app_referral_status() from public, anon;
grant execute on function public.app_referral_status() to authenticated;

-- ---------- Practice bots on weekly leaderboards (Sachal 26 Dec: "Labelled bots but I want to fill leaderboards from day one") ----------
-- Thousands of bots made by code from a seed: no AI, no answer rows. A bot's week is worked out from its seed and the
-- date when a board is read. Every bot carries a "bot" tag wherever it shows; bots are kept in their own table, so they
-- are never students, never in friend search or suggestions, school boards, Admin figures or public counts.
insert into public.pp_settings(key, value, is_public) values
  ('sim_bots', '{"enabled": true, "count": 3000, "group_size": 30, "drop_at_real": 20}', false)
on conflict (key) do nothing;

create table if not exists public.pp_sim_bots (
  id int primary key,
  handle text not null unique,
  avatar text not null,
  level text not null check (level in ('O', 'A')),
  subjects text[] not null,
  diligence real not null,      -- chance of studying on a weekday
  weekend real not null,        -- the same at the weekend
  intensity real not null,      -- questions on a study day
  accuracy real not null,       -- share of marks on a normal day
  study_hour int not null,      -- Pakistan hour the day's work counts from
  holiday_rate real not null,   -- share of weeks off
  active boolean not null default true
);
alter table public.pp_sim_bots enable row level security;
revoke all on public.pp_sim_bots from anon, authenticated;

create table if not exists public.pp_league_members (
  week_start date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  level text not null,
  grp int not null,
  primary key (week_start, user_id)
);
create index if not exists pp_league_grp on public.pp_league_members(week_start, level, grp);
alter table public.pp_league_members enable row level security;
revoke all on public.pp_league_members from anon, authenticated;

-- A number from 0 to 1 that is always the same for the same text.
create or replace function public.pp__sim_r(p text) returns float8 language sql immutable as $$
  select (('x' || substr(md5(p), 1, 8))::bit(32)::bigint)::float8 / 4294967296.0
$$;

-- Makes bots up to p_count (ids 1..p_count active, the rest paused). Traits come only from each bot's id.
create or replace function public.pp__sim_bots_fill(p_count int) returns int
language plpgsql security definer set search_path = public as $$
declare adj text[] := array['steady', 'quiet', 'swift', 'bright', 'calm', 'brave', 'keen', 'bold', 'lucky', 'sunny', 'clever', 'early',
  'night', 'humble', 'eager', 'patient', 'curious', 'nimble', 'cosmic', 'silver']; noun text[] := array['comet', 'orbit', 'falcon', 'atom',
  'pixel', 'quasar', 'maple', 'cedar', 'delta', 'vector', 'prism', 'photon', 'magnet', 'tiger', 'heron', 'river', 'summit', 'lantern', 'kite', 'beacon'];
  emo text[] := array['🦊', '🐼', '🦉', '🐢', '🐧', '🦁', '🐬', '🦋', '🐝', '🐙', '🦜', '🐨'];
  a_subj text[]; o_subj text[]; n int;
begin
  a_subj := coalesce(array(select code from qb_subjects where code ~ '^9' order by code), '{}');
  o_subj := coalesce(array(select code from qb_subjects where code !~ '^9' order by code), '{}');
  if cardinality(a_subj) = 0 then a_subj := array['9702']; end if;
  if cardinality(o_subj) = 0 then o_subj := a_subj; end if;
  insert into pp_sim_bots(id, handle, avatar, level, subjects, diligence, weekend, intensity, accuracy, study_hour, holiday_rate)
  select i,
    adj[1 + floor(pp__sim_r(i || 'a') * 20)::int] || '_' || noun[1 + floor(pp__sim_r(i || 'n') * 20)::int] || '_' || i,
    emo[1 + floor(pp__sim_r(i || 'e') * 12)::int],
    lv,
    array(select distinct s from unnest(array[pool[1 + floor(pp__sim_r(i || 's1') * cardinality(pool))::int],
                                              pool[1 + floor(pp__sim_r(i || 's2') * cardinality(pool))::int],
                                              pool[1 + floor(pp__sim_r(i || 's3') * cardinality(pool))::int]]) s),
    0.15 + 0.7 * pp__sim_r(i || 'd'),                -- from rarely to almost every day
    0.1 + 0.8 * pp__sim_r(i || 'w'),
    4 + 26 * power(pp__sim_r(i || 'q'), 1.6),       -- most do a little, a few do a lot
    0.35 + 0.5 * pp__sim_r(i || 'c'),
    case when pp__sim_r(i || 'h') < 0.6 then 16 + floor(pp__sim_r(i || 'h2') * 7)::int else 6 + floor(pp__sim_r(i || 'h3') * 10)::int end,
    0.05 + 0.15 * pp__sim_r(i || 'o')
  from generate_series(1, greatest(0, least(p_count, 20000))) i
  cross join lateral (select case when pp__sim_r(i || 'l') < 0.6 then 'A' else 'O' end lv) l
  cross join lateral (select case when l.lv = 'A' then a_subj else o_subj end pool) p
  on conflict (id) do nothing;
  update pp_sim_bots set active = id <= p_count where active is distinct from (id <= p_count);
  get diagnostics n = row_count;
  return (select count(*) from pp_sim_bots where active)::int;
end $$;
revoke execute on function public.pp__sim_bots_fill(int) from public, anon, authenticated;

-- One bot's week so far: questions, marks and the marks available, from its seed and the date only.
create or replace function public.pp__sim_week(b pp_sim_bots, p_week date, p_subject text) returns table(n int, marks int, maxm int)
language sql stable as $$
  with d as (
    select (p_week + k) as day from generate_series(0, 6) k
    where (p_week + k) < (now() at time zone 'Asia/Karachi')::date
       or ((p_week + k) = (now() at time zone 'Asia/Karachi')::date and extract(hour from now() at time zone 'Asia/Karachi') >= b.study_hour)
  ), s as (
    select d.day, pp__sim_r(b.id || ':' || d.day) r1, pp__sim_r(b.id || '#' || d.day) r2, pp__sim_r(b.id || '%' || d.day) r3
    from d
    where pp__sim_r(b.id || 'hol' || p_week) >= b.holiday_rate       -- a week off now and then
      and (p_subject is null or p_subject = any(b.subjects))
  ), q as (
    select round(b.intensity * (0.4 + 1.2 * r2) / case when p_subject is null then 1 else greatest(cardinality(b.subjects), 1) end)::int qn, r3
    from s where r1 < case when extract(isodow from s.day) >= 6 then b.weekend else b.diligence end
  )
  select coalesce(sum(qn), 0)::int, coalesce(sum(round(qn * 3 * least(0.98, greatest(0.05, b.accuracy + (r3 - 0.5) * 0.35)))), 0)::int,
         coalesce(sum(qn * 3), 0)::int
  from q
$$;
revoke execute on function public.pp__sim_week(pp_sim_bots, date, text) from public, anon, authenticated;

-- Puts the student in this week's group of their level (real students first, up to the group size).
create or replace function public.pp__league_group(p_uid uuid, p_week date) returns pp_league_members
language plpgsql security definer set search_path = public as $$
declare m pp_league_members; lv text; sz int := coalesce((pp__setting('sim_bots') ->> 'group_size')::int, 30); g int;
begin
  select * into m from pp_league_members where week_start = p_week and user_id = p_uid;
  if found then return m; end if;
  perform pg_advisory_xact_lock(hashtext('league:' || p_week));
  select * into m from pp_league_members where week_start = p_week and user_id = p_uid;
  if found then return m; end if;
  select case when coalesce(level, 'A') = 'O' then 'O' else 'A' end into lv from pp_profiles where user_id = p_uid;
  select grp into g from pp_league_members where week_start = p_week and level = lv group by grp having count(*) < sz order by grp desc limit 1;
  if g is null then select coalesce(max(grp), 0) + 1 into g from pp_league_members where week_start = p_week; end if;
  insert into pp_league_members(week_start, user_id, level, grp) values (p_week, p_uid, lv, g) returning * into m;
  return m;
end $$;
revoke execute on function public.pp__league_group(uuid, date) from public, anon, authenticated;

-- The weekly group board: real students and, while the group is short of real ones, labelled bots of the same level.
-- Rewards and badges go by rank among real students only (real_rank).
create or replace function public.app__league_rows(p_viewer uuid, p_subject text, p_week date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m pp_league_members; cfg jsonb := pp__setting('sim_bots'); sz int; drop_at int; real_n int; k int;
begin
  m := pp__league_group(p_viewer, p_week);
  sz := coalesce((cfg ->> 'group_size')::int, 30); drop_at := coalesce((cfg ->> 'drop_at_real')::int, 20);
  select count(*) into real_n from pp_league_members where week_start = p_week and level = m.level and grp = m.grp;
  k := case when coalesce((cfg ->> 'enabled')::boolean, false) is not true or real_n >= drop_at then 0 else greatest(sz - real_n, 0) end;
  return (
    with peo as (
      select w.user_id, sum(w.verified_marks) marks, sum(w.verified_max) maxm, sum(w.verified_n) n
      from pp_league_members lm join pp_social_weekly w on w.user_id = lm.user_id and w.week_start = p_week
      where lm.week_start = p_week and lm.level = m.level and lm.grp = m.grp and w.verified_n > 0
        and (p_subject is null or w.subject_code = p_subject)
        and (w.user_id = p_viewer or not pp__blocked(p_viewer, w.user_id))
      group by w.user_id
    ), bots as (
      select b.id, b.handle, b.avatar, x.n, x.marks, x.maxm
      from (select * from pp_sim_bots where active and level = m.level and (p_subject is null or p_subject = any(subjects))
            order by md5(p_week || ':' || m.level || ':' || m.grp || ':' || id) limit k) b
      cross join lateral pp__sim_week(b, p_week, p_subject) x
      where x.n > 0
    ), allr as (
      select user_id, null::int bot_id, null::text handle, null::text avatar, marks, maxm, n from peo
      union all select null, id, handle, avatar, marks, maxm, n from bots
    ), r as (
      select a.*, rank() over (order by marks desc, case when maxm > 0 then marks / maxm end desc nulls last) rk,
        case when user_id is not null then rank() over (partition by (user_id is not null) order by marks desc) end real_rk
      from allr a
    ), j as (
      select r.*, jsonb_build_object('rank', rk, 'real_rank', real_rk, 'marks', marks, 'questions', n,
        'accuracy', case when maxm > 0 then round(100 * marks / maxm) end,
        'who', case when user_id is not null then pp__person(p_viewer, user_id)
                    else jsonb_build_object('name', handle, 'avatar', avatar, 'bot', true, 'named', true, 'me', false) end) o
      from r
    )
    select jsonb_build_object('rows', coalesce((select jsonb_agg(o order by rk) from (select * from j order by rk limit 30) t), '[]'::jsonb),
      'me', (select o from j where user_id = p_viewer), 'total', (select count(*) from j),
      'bots', (select count(*) from j where user_id is null), 'real', real_n,
      'note', 'Rewards and badges go by rank among real students. Bots are marked.'));
end $$;
revoke execute on function public.app__league_rows(uuid, text, date) from public, anon, authenticated;

create or replace function public.app_leaderboard(p_scope text, p_subject text default null, p_week_offset int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); wk date := pp__week(coalesce(p_week_offset, 0)); users uuid[]; me pp_profiles;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_subject is not null and (p_subject !~ '^[0-9]{4}$' or not pp__subject_open(p_subject, uid)) then
    return jsonb_build_object('scope', p_scope, 'rows', '[]'::jsonb, 'locked', true);
  end if;
  select * into me from pp_profiles where user_id = uid;
  case p_scope
    when 'league' then
      if coalesce(p_week_offset, 0) <> 0 then return jsonb_build_object('scope', p_scope, 'rows', '[]'::jsonb); end if;
      return jsonb_build_object('scope', p_scope, 'subject', p_subject, 'week', wk) || app__league_rows(uid, p_subject, wk);
    when 'friends' then
      users := array(select case when f.a = uid then f.b else f.a end from pp_friend_links f
                     where f.status = 'accepted' and (f.a = uid or f.b = uid)) || uid;
    when 'school' then
      if me.school_id is null then return jsonb_build_object('scope', p_scope, 'rows', '[]'::jsonb, 'needs', 'school'); end if;
      users := array(select user_id from pp_profiles where school_id = me.school_id and not is_bot);
    else raise exception 'Unknown board.';
  end case;
  return jsonb_build_object('scope', p_scope, 'subject', p_subject, 'week', wk) || app__board_rows(uid, users, p_subject, wk, 10);
end $$;
revoke execute on function public.app_leaderboard(text, text, int) from public, anon;
grant execute on function public.app_leaderboard(text, text, int) to authenticated;

-- Admin: bots on their own line, never inside student figures.
create or replace function public.admin_sim_bots() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare wk date := pp__week(0);
begin
  perform pp__require_admin();
  return jsonb_build_object('settings', pp__setting('sim_bots'),
    'bots', (select count(*) from pp_sim_bots where active),
    'groups', (select count(distinct (level, grp)) from pp_league_members where week_start = wk),
    'students_in_groups', (select count(*) from pp_league_members where week_start = wk));
end $$;
revoke execute on function public.admin_sim_bots() from public, anon;
grant execute on function public.admin_sim_bots() to authenticated;

create or replace function public.admin_set_sim_bots(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); k text; lim jsonb := '{"count": [0, 20000], "group_size": [5, 50], "drop_at_real": [1, 50]}';
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Bad settings'; end if;
  for k in select jsonb_object_keys(p) loop
    if k = 'enabled' then
      if jsonb_typeof(p -> k) <> 'boolean' then raise exception 'enabled must be on or off'; end if;
    elsif lim ? k then
      if jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric not between (lim -> k ->> 0)::numeric and (lim -> k ->> 1)::numeric then
        raise exception '% must be between % and %', k, lim -> k ->> 0, lim -> k ->> 1;
      end if;
    else raise exception 'Unknown setting %', k;
    end if;
  end loop;
  update pp_settings set value = value || p, updated_at = now(), updated_by = uid where key = 'sim_bots';
  if p ? 'count' then perform pp__sim_bots_fill((p ->> 'count')::int); end if;
  return admin_sim_bots();
end $$;
revoke execute on function public.admin_set_sim_bots(jsonb) from public, anon;
grant execute on function public.admin_set_sim_bots(jsonb) to authenticated;

select pp__sim_bots_fill(3000);
