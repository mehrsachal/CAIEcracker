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
