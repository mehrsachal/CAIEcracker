-- W02: profile QR code (design spec 11 section 15, Sachal: "Implement", 26 Dec). A friend code is a random token
-- (16 base62 characters from the server's random source), stored only as a hash, resettable. Scanning it opens
-- #/f/<token>; the token only ever makes a friend request. Under-16s: off until they turn it on, then 24 hours.
-- Visitors not signed in see an adult's avatar, username and level (and the invite code for sign-up), and nothing
-- about an under-16. Nobody sees school, flag, city or stats from a code.

create table if not exists public.pp_friend_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash bytea not null unique,
  short_hash bytea unique, -- the 8-character code to type on a laptop (spec 11 section 16), hashed the same way
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
alter table public.pp_friend_codes enable row level security;
revoke all on public.pp_friend_codes from anon, authenticated;

alter table public.pp_code_tries drop constraint if exists pp_code_tries_kind_check;
alter table public.pp_code_tries add constraint pp_code_tries_kind_check check (kind in ('class', 'voucher', 'invite', 'friend_code'));

create or replace function public.pp__friend_token() returns text
language plpgsql volatile set search_path = public as $$
declare a text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'; b bytea := extensions.gen_random_bytes(32); t text := ''; i int := 0; v int;
begin
  while char_length(t) < 16 and i < 32 loop
    v := get_byte(b, i); i := i + 1;
    if v < 248 then t := t || substr(a, (v % 62) + 1, 1); end if; -- 248 = 4 × 62, so no letter is likelier than another
  end loop;
  if char_length(t) < 16 then return pp__friend_token(); end if;
  return t;
end $$;
revoke execute on function public.pp__friend_token() from public, anon, authenticated;

-- The typed code: 8 characters from 32 that can't be mixed up (no 0, O, 1 or I), shown as XXXX-XXXX.
create or replace function public.pp__friend_short() returns text
language plpgsql volatile set search_path = public as $$
declare a text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; b bytea := extensions.gen_random_bytes(8); t text := ''; i int;
begin
  for i in 0..7 loop t := t || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop; -- 256 = 8 × 32, so no bias
  return t;
end $$;
revoke execute on function public.pp__friend_short() from public, anon, authenticated;

create or replace function public.pp__friend_code_owner(p_token text) returns uuid
language sql stable security definer set search_path = public as $$
  select c.user_id from pp_friend_codes c join pp_profiles p on p.user_id = c.user_id
  where ((p_token ~ '^[0-9A-Za-z]{12,32}$' and c.token_hash = sha256(convert_to(p_token, 'UTF8')))
      or (upper(replace(p_token, '-', '')) ~ '^[2-9A-HJ-NP-Z]{8}$' and c.short_hash = sha256(convert_to(upper(replace(p_token, '-', '')), 'UTF8'))))
    and (c.expires_at is null or c.expires_at > now()) and not coalesce(p.is_bot, false)
$$;
revoke execute on function public.pp__friend_code_owner(text) from public, anon, authenticated;

-- My code: p_new makes a fresh token (the old one stops working) and returns it once; the app keeps it on the phone.
-- Under-16s: a new token lasts 24 hours. Otherwise this reports whether a code is on and when it ends.
create or replace function public.app_my_code(p_new boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); tok text; sh text; minor boolean; c pp_friend_codes;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not exists (select 1 from pp_profiles where user_id = uid and username is not null) then raise exception 'Pick a username first.'; end if;
  minor := pp__is_minor(uid);
  if p_new then
    if not pp__rate_ok(uid, 'friend_code_new', 10, interval '1 day') then raise exception 'You have made a lot of new codes today. Try again tomorrow.'; end if;
    tok := pp__friend_token();
    sh := pp__friend_short();
    while exists (select 1 from pp_friend_codes where short_hash = sha256(convert_to(sh, 'UTF8'))) loop sh := pp__friend_short(); end loop;
    insert into pp_friend_codes(user_id, token_hash, short_hash, created_at, expires_at)
    values (uid, sha256(convert_to(tok, 'UTF8')), sha256(convert_to(sh, 'UTF8')), now(), case when minor then now() + interval '24 hours' end)
    on conflict (user_id) do update set token_hash = excluded.token_hash, short_hash = excluded.short_hash, created_at = now(), expires_at = excluded.expires_at;
    return jsonb_build_object('token', tok, 'short', left(sh, 4) || '-' || right(sh, 4), 'minor', minor, 'expires_at', case when minor then now() + interval '24 hours' end);
  end if;
  select * into c from pp_friend_codes where user_id = uid;
  return jsonb_build_object('on', c.user_id is not null and (c.expires_at is null or c.expires_at > now()), 'minor', minor, 'expires_at', c.expires_at);
end $$;
revoke execute on function public.app_my_code(boolean) from public, anon;
grant execute on function public.app_my_code(boolean) to authenticated;

create or replace function public.app_my_code_off() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  delete from pp_friend_codes where user_id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.app_my_code_off() from public, anon;
grant execute on function public.app_my_code_off() to authenticated;

-- The link page. Signed in: 30 looks an hour, and wrong codes count towards the same guard as other codes.
-- Not signed in: 20 an hour per address, like the invite preview.
create or replace function public.app_code_preview(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); o uuid; p pp_profiles; n int;
  xff text := coalesce((current_setting('request.headers', true))::jsonb ->> 'x-forwarded-for', '');
  k text := 'fcode:' || md5(coalesce(nullif(btrim((regexp_split_to_array(xff, ','))[cardinality(regexp_split_to_array(xff, ','))]), ''), 'none'));
begin
  if uid is not null then
    perform pp__code_guard(uid, 'friend_code');
    if not pp__rate_ok(uid, 'friend_code_look', 30, interval '1 hour') then return jsonb_build_object('ok', false, 'reason', 'slow'); end if;
  else
    insert into pp_rate_anon as r (key, window_start, n) values (k, now(), 1)
    on conflict (key) do update set n = case when r.window_start < now() - interval '1 hour' then 1 else r.n + 1 end,
      window_start = case when r.window_start < now() - interval '1 hour' then now() else r.window_start end
    returning r.n into n;
    if n > 20 then return jsonb_build_object('ok', false, 'reason', 'slow'); end if;
  end if;
  o := pp__friend_code_owner(coalesce(p_token, ''));
  if o is null then
    if uid is not null then insert into pp_code_tries(user_id, kind) values (uid, 'friend_code'); end if;
    return jsonb_build_object('ok', false, 'reason', 'bad_code');
  end if;
  if uid is not null and (o = uid) then return jsonb_build_object('ok', true, 'own', true); end if;
  if uid is not null and pp__blocked(uid, o) then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  select * into p from pp_profiles where user_id = o;
  if pp__is_minor(o) then
    return jsonb_build_object('ok', true, 'minor', true, 'signed_in', uid is not null,
      'relation', case when uid is not null then app__relation(uid, o) end);
  end if;
  return jsonb_build_object('ok', true, 'minor', false, 'signed_in', uid is not null, 'username', p.username, 'avatar', p.avatar_key, 'colour', p.profile_colour,
    'level', p.level, 'invite_code', case when uid is null then p.invite_code end,
    'relation', case when uid is not null then app__relation(uid, o) end);
end $$;
revoke execute on function public.app_code_preview(text) from public;
grant execute on function public.app_code_preview(text) to anon, authenticated;

-- The only thing a code does: send a friend request through the normal path (blocks, caps, 20 a day).
create or replace function public.app_code_friend_request(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); o uuid; f pp_friend_links;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__code_guard(uid, 'friend_code');
  o := pp__friend_code_owner(coalesce(p_token, ''));
  if o is null then insert into pp_code_tries(user_id, kind) values (uid, 'friend_code'); raise exception 'That code has ended. Ask for a new one.'; end if;
  if o = uid then raise exception 'That''s your own code.'; end if;
  if pp__blocked(uid, o) then raise exception 'That code has ended. Ask for a new one.'; end if;
  if not exists (select 1 from pp_profiles where user_id = uid and username is not null) then raise exception 'Pick a username first.'; end if;
  select * into f from pp_friend_links where a = least(uid, o) and b = greatest(uid, o) for update;
  if found then
    if f.status = 'accepted' then return jsonb_build_object('relation', 'friend'); end if;
    if f.requester = uid then return jsonb_build_object('relation', 'requested'); end if;
    update pp_friend_links set status = 'accepted', responded_at = now() where a = f.a and b = f.b;
    return jsonb_build_object('relation', 'friend');
  end if;
  return app__friend_ask(uid, o);
end $$;
revoke execute on function public.app_code_friend_request(text) from public, anon;
grant execute on function public.app_code_friend_request(text) to authenticated;

-- A code ends if the student turns under 16 (it was made under adult rules) and with the account.
create or replace function public.pp__guard_minor_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pp__minor_row(new.age_range, new.school_year::int, new.level) then
    update pp_friend_codes set expires_at = least(coalesce(expires_at, now() + interval '24 hours'), now() + interval '24 hours') where user_id = new.user_id;
  end if;
  return new;
end $$;
drop trigger if exists pp_profiles_minor_code on public.pp_profiles;
create trigger pp_profiles_minor_code after update of age_range, school_year, level on public.pp_profiles
  for each row when ((old.age_range, old.school_year, old.level) is distinct from (new.age_range, new.school_year, new.level)) execute function public.pp__guard_minor_code();

-- An under-16 asked by code stays unnamed in the sender's list until they accept.
-- Requests a student receives show the sender's age group (under 16 or 16 and over), so an under-16 can judge.
create or replace function public.app_friends() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); wk date := pp__week(0);
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'friends', coalesce((
      select jsonb_agg(pp__person(uid, x.fid, true) || jsonb_build_object(
          'streak', case when p.last_active >= current_date - 1 then p.streak else 0 end,
          'study_minutes', case when p.show_study_time then
             coalesce((select round(sum(w.study_ms) / 60000.0) from pp_social_weekly w where w.user_id = x.fid and w.week_start = wk), 0) end,
          'grid', case when p.show_study_time then pp__social_days(x.fid, 35) end,
          'marks', coalesce((select sum(w.verified_marks) from pp_social_weekly w where w.user_id = x.fid and w.week_start = wk
                              and pp__subject_open(w.subject_code, uid)), 0),
          'school', (select sc.name from pp_schools sc where sc.id = p.school_id and not sc.hidden))
        order by p.username)
      from (select case when f.a = uid then f.b else f.a end as fid from pp_friend_links f
            where f.status = 'accepted' and (f.a = uid or f.b = uid)) x
      join pp_profiles p on p.user_id = x.fid and not p.is_bot
      where not pp__blocked(uid, x.fid)), '[]'::jsonb),
    'incoming', coalesce((
      select jsonb_agg(pp__person(uid, f.requester, true) || jsonb_build_object('age_group', case when pp__is_minor(f.requester) then 'under 16' else '16+' end) order by f.created_at desc)
      from pp_friend_links f where f.status = 'pending' and f.requester <> uid and (f.a = uid or f.b = uid) and not pp__blocked(uid, f.requester)), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(pp__person(uid, t.id, not pp__is_minor(t.id)) order by f.created_at desc)
      from pp_friend_links f cross join lateral (select case when f.a = uid then f.b else f.a end as id) t
      where f.status = 'pending' and f.requester = uid), '[]'::jsonb),
    'my_week', jsonb_build_object(
      'study_minutes', coalesce((select round(sum(study_ms) / 60000.0) from pp_social_weekly where user_id = uid and week_start = wk), 0),
      'marks', coalesce((select sum(verified_marks) from pp_social_weekly where user_id = uid and week_start = wk and pp__subject_open(subject_code, uid)), 0)));
end $$;
