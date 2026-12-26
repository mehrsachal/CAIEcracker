-- B02 Social core: student-facing RPCs (app_*). Every one checks auth.uid(), hides blocked people and bots,
-- follows the under-16 rules (feature study decision 2) and counts only checked marks on boards.
-- Per-subject numbers show only for subjects open to the viewer (licence lock, pp__subject_open).

-- ---------- my social settings ----------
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
    'username_can_change', p.username is null or p.username_changed_at is null or p.username_changed_at < now() - interval '30 days',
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

-- Settings a student changes from the privacy screen. Unknown keys are ignored; bad values are refused.
create or replace function public.app_social_save(p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles; v text; v_minor boolean;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'Nothing to save'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  v_minor := pp__is_minor(uid);

  if p_patch ? 'is_searchable' then p.is_searchable := coalesce((p_patch->>'is_searchable')::boolean, true); end if;
  if p_patch ? 'flag_hidden' then p.flag_hidden := coalesce((p_patch->>'flag_hidden')::boolean, false); end if;
  if p_patch ? 'share_activity' then p.share_activity := coalesce((p_patch->>'share_activity')::boolean, true); end if;
  if p_patch ? 'show_grades' then p.show_grades := coalesce((p_patch->>'show_grades')::boolean, false); end if;
  if p_patch ? 'show_study_time' then p.show_study_time := coalesce((p_patch->>'show_study_time')::boolean, true); end if;
  if p_patch ? 'near_you' then
    if coalesce((p_patch->>'near_you')::boolean, false) and v_minor then raise exception '"Near you" is for students aged 16 and over.'; end if;
    p.near_you := coalesce((p_patch->>'near_you')::boolean, false);
  end if;
  if p_patch ? 'show_city' then p.show_city := coalesce((p_patch->>'show_city')::boolean, false); end if;
  if p_patch ? 'city' then
    v := nullif(btrim(regexp_replace(coalesce(p_patch->>'city', ''), '\s+', ' ', 'g')), '');
    if v is not null and (v !~ '^[[:alpha:] .''-]{2,40}$' or not pp__name_ok(v)) then raise exception 'Please type just the name of your city.'; end if;
    p.city := v;
    if v is null then p.show_city := false; end if;
  end if;
  if p_patch ? 'profile_visibility' then
    v := p_patch->>'profile_visibility';
    if v not in ('auto','public','school','friends') then raise exception 'Pick who can see your profile.'; end if;
    if v = 'public' and v_minor then raise exception 'Students under 16 can show their profile to friends and their school only.'; end if;
    p.profile_visibility := v;
  end if;
  if p_patch ? 'discord_username' then
    v := nullif(lower(btrim(coalesce(p_patch->>'discord_username', ''))), '');
    if v is not null and v !~ '^[a-z0-9_.]{2,32}$' then raise exception 'That doesn''t look like a Discord username.'; end if;
    if v is distinct from p.discord_username then
      p.discord_username := v; p.show_discord := false; p.discord_asked := false; -- ask again, off until they say yes
    end if;
  end if;
  if p_patch ? 'show_discord' then
    p.show_discord := coalesce((p_patch->>'show_discord')::boolean, false) and p.discord_username is not null;
    p.discord_asked := true;
  end if;
  if p_patch ? 'discord_asked' and coalesce((p_patch->>'discord_asked')::boolean, false) then p.discord_asked := true; end if;

  update pp_profiles set is_searchable = p.is_searchable, flag_hidden = p.flag_hidden, share_activity = p.share_activity,
    show_city = p.show_city, city = p.city, profile_visibility = p.profile_visibility, discord_username = p.discord_username,
    show_discord = p.show_discord, discord_asked = p.discord_asked, show_grades = p.show_grades,
    show_study_time = p.show_study_time, near_you = p.near_you, updated_at = now()
  where user_id = uid;
  return app_social_me();
end $$;

-- Username: 3 to 20 lowercase letters, numbers, dots or underscores. Change it at most once every 30 days (spec 05).
create or replace function public.app_set_username(p_username text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v text := lower(btrim(coalesce(p_username, ''))); p pp_profiles;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  if v = p.username then return app_social_me(); end if;
  if v !~ '^[a-z0-9_.]{3,20}$' or v ~ '^[._]|[._]$|\.\.' then
    raise exception 'Use 3 to 20 letters, numbers, dots or underscores.';
  end if;
  if not pp__name_ok(v) or v ~ '(admin|caiecracker|cracker|support|moderator|official|staff|cambridge|^nib$|bot$|^bot|system|^root$|teacher)' then
    raise exception 'Please pick a different username.';
  end if;
  if p.username is not null and p.username_changed_at is not null and p.username_changed_at > now() - interval '30 days' then
    raise exception 'You can change your username again 30 days after the last change.';
  end if;
  if not pp__rate_ok(uid, 'username', 10, interval '1 day') then raise exception 'Too many tries today. Try again tomorrow.'; end if;
  if exists (select 1 from pp_profiles where username = v and user_id <> uid) then raise exception 'That username is taken.'; end if;
  update pp_profiles set username = v, username_changed_at = case when p.username is null then null else now() end, updated_at = now()
  where user_id = uid;
  return app_social_me();
exception when unique_violation then raise exception 'That username is taken.';
end $$;

-- Flag: confirmed once (suggested from the device's country), then can be changed one more time. Hiding is separate.
create or replace function public.app_set_flag(p_country text, p_hidden boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v text := upper(btrim(coalesce(p_country, ''))); p pp_profiles;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if v !~ '^[A-Z]{2}$' then raise exception 'Pick a country.'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  if not p.flag_confirmed then
    -- first confirm (sign-up): the suggestion or another pick. Years 9 to 11 start hidden unless they say show.
    update pp_profiles set flag_country = v, flag_confirmed = true,
      flag_hidden = coalesce(p_hidden, pp__is_minor(uid)), updated_at = now() where user_id = uid;
  elsif p.flag_country = v then
    if p_hidden is not null then update pp_profiles set flag_hidden = p_hidden, updated_at = now() where user_id = uid; end if;
  elsif p.flag_changed_at is null then
    update pp_profiles set flag_country = v, flag_changed_at = now(), flag_hidden = coalesce(p_hidden, flag_hidden), updated_at = now()
    where user_id = uid;
  else
    raise exception 'You have already changed your flag once. You can still hide it.';
  end if;
  return app_social_me();
end $$;

-- Member count as a band: exact counts under 20 are never shown (spec 06).
create or replace function public.pp__band(p_n bigint) returns text
language sql immutable as $$
  select case when p_n >= 500 then '500+' when p_n >= 100 then '100+' when p_n >= 50 then '50+' when p_n >= 20 then '20+' else null end
$$;
revoke execute on function public.pp__band(bigint) from public, anon, authenticated;

-- ---------- schools ----------
create or replace function public.app_school_search(p_query text, p_country text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); q text := pp__norm_name(p_query); pat text; c text := upper(nullif(btrim(coalesce(p_country, '')), ''));
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if char_length(q) < 2 then return '[]'::jsonb; end if;
  if c is not null and c !~ '^[A-Z]{2}$' then c := null; end if;
  pat := '%' || replace(q, ' ', '%') || '%';
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'city', city, 'country', country, 'band', pp__band(students)) order by rk, name)
    from (
      select s.id, s.name, s.city, s.country,
        (select count(*) from pp_profiles p where p.school_id = s.id and not p.is_bot) as students,
        case when lower(s.name) like q || '%' then 0 when lower(s.name) like '%' || q || '%' then 1 else 2 end
          + case when c is not null and s.country <> c then 3 else 0 end as rk
      from pp_schools s
      where not s.hidden and s.merged_into is null
        and lower(s.name || ' ' || coalesce(s.city, '')) like pat
      order by rk, s.name limit 20) x), '[]'::jsonb);
end $$;

-- A student's school goes live at once and lands in the admin queue. Exact duplicates return the existing school.
create or replace function public.app_school_add(p_name text, p_city text, p_country text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n text; ct text; c text := upper(btrim(coalesce(p_country, ''))); v_id bigint;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  n := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  ct := nullif(btrim(regexp_replace(coalesce(p_city, ''), '\s+', ' ', 'g')), '');
  if char_length(n) < 4 or char_length(n) > 120 or n !~ '^[[:alnum:] .,''&()/-]+$' then
    raise exception 'Please type your school''s full name.';
  end if;
  if ct is null or ct !~ '^[[:alpha:] .''-]{2,40}$' then raise exception 'Please add the city your school is in.'; end if;
  if c !~ '^[A-Z]{2}$' then raise exception 'Pick a country.'; end if;
  if not pp__name_ok(n) or not pp__name_ok(ct) then raise exception 'Please check the school name. It can''t include rude words, links or numbers to call.'; end if;
  select id into v_id from pp_schools
  where country = c and not hidden and merged_into is null and pp__norm_name(name) = pp__norm_name(n)
    and (city is null or pp__norm_name(city) = pp__norm_name(ct)) limit 1;
  if v_id is not null then return jsonb_build_object('id', v_id, 'existing', true); end if;
  if not pp__rate_ok(uid, 'school_add', 3, interval '30 days') then raise exception 'You have added 3 schools this month. Ask us if yours is still missing.'; end if;
  insert into pp_schools(name, city, country, source, added_by) values (n, initcap(ct), c, 'student', uid) returning id into v_id;
  return jsonb_build_object('id', v_id, 'existing', false);
end $$;

create or replace function public.app_set_school(p_school bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles; s pp_schools; v_id bigint; hops int := 0;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  if p_school is not null then
    select * into s from pp_schools where id = p_school;
    if not found then raise exception 'That school isn''t available.'; end if;
    while s.merged_into is not null and hops < 5 loop
      select * into s from pp_schools where id = s.merged_into;
      hops := hops + 1;
    end loop;
    if s.hidden or s.merged_into is not null then raise exception 'That school isn''t available.'; end if;
    v_id := s.id;
  end if;
  if v_id is not distinct from p.school_id then return app_social_me(); end if;
  -- Security review B2-H1: one change every 30 days. Joining or switching waits 30 days after the last change
  -- (the first pick included); leaving is always allowed but also starts the wait, so leave-and-rejoin can't skip it.
  if v_id is not null and p.school_changed_at is not null and p.school_changed_at > now() - interval '30 days' then
    raise exception 'You can change your school 30 days after the last change.';
  end if;
  update pp_profiles set school_id = v_id, school_changed_at = now(), updated_at = now() where user_id = uid;
  return app_social_me();
end $$;

-- School page = club. Members see the weekly board; outsiders see counts only, never names.
create or replace function public.app_school_page(p_school bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); s pp_schools; v_member boolean; wk date := pp__week(0);
  v_min int := pp__setting_int('school_rank_min_students', 5); v_students bigint; v_active bigint; res jsonb; mem uuid[];
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into s from pp_schools where id = p_school;
  if not found or (s.hidden and s.merged_into is null) then return jsonb_build_object('removed', true); end if;
  if s.merged_into is not null then return jsonb_build_object('moved_to', s.merged_into); end if;
  v_member := exists (select 1 from pp_profiles where user_id = uid and school_id = s.id);
  mem := array(select p.user_id from pp_profiles p where p.school_id = s.id and not p.is_bot);
  v_students := coalesce(array_length(mem, 1), 0);
  select count(distinct w.user_id) into v_active from pp_social_weekly w
  where w.week_start = wk and w.user_id = any(mem) and w.questions > 0;

  with wkrows as (
    select w.* from pp_social_weekly w
    where w.week_start = wk and w.user_id = any(mem) and pp__subject_open(w.subject_code, uid)
  ), ranks as (
    -- schools in the same country ranked by checked marks; only schools with enough active students count
    select x.subject_code, x.rk, x.n_schools from (
      select p.school_id, w.subject_code,
             rank() over (partition by w.subject_code order by sum(w.verified_marks) desc) as rk,
             count(*) over (partition by w.subject_code) as n_schools
      from pp_social_weekly w
      join pp_profiles p on p.user_id = w.user_id and not p.is_bot and p.school_id is not null
      join pp_schools sc on sc.id = p.school_id and sc.country = s.country and not sc.hidden
      where w.week_start = wk and w.verified_n > 0 and pp__subject_open(w.subject_code, uid)
      group by p.school_id, w.subject_code
      having count(distinct w.user_id) >= v_min) x
    where x.school_id = s.id and x.rk <= 20
  )
  select jsonb_build_object(
    'id', s.id, 'name', s.name, 'city', s.city, 'country', s.country, 'member', v_member,
    'band', pp__band(v_students), 'has_students', v_students > 0,
    'active_this_week', least(v_active, v_min), 'unlock_at', v_min, 'unlocked', v_active >= v_min,
    'week', case when v_active >= v_min then jsonb_build_object(
      'papers', (select count(*) from pp_sessions ss where ss.user_id = any(mem) and ss.mode = 'paper' and ss.finished_at >= wk::timestamptz
                   and pp__subject_open(ss.subject_code, uid)),
      'questions', coalesce((select sum(questions) from wkrows), 0),
      'study_minutes', coalesce((select round(sum(study_ms) / 60000.0) from wkrows), 0)) end,
    'ranks', case when v_active >= v_min then
      coalesce((select jsonb_agg(jsonb_build_object('subject', subject_code, 'rank', rk, 'of', n_schools) order by rk) from ranks), '[]'::jsonb) end,
    'board', case when v_member then app__board_rows(uid, mem, null, wk, 10) end,
    'wins', case when v_member then coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'subject', f.subject_code, 'data', f.data, 'at', f.created_at,
                                          'who', pp__person(uid, f.user_id)) order by f.id desc)
      from (select * from pp_feed f where f.user_id = any(mem) and f.created_at > now() - interval '30 days'
              and app__feed_visible(uid, f.user_id, f.subject_code)
            order by f.id desc limit 5) f), '[]'::jsonb) end)
  into res;
  return res;
end $$;

-- ---------- boards (weekly, checked marks only, no global board) ----------
-- Internal: ranks the given students by checked marks this week, naming only people the viewer may see.
create or replace function public.app__board_rows(p_viewer uuid, p_users uuid[], p_subject text, p_week date, p_limit int default 10) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (
    select w.user_id, sum(w.verified_marks) as marks, sum(w.verified_max) as maxm, sum(w.verified_n) as n
    from pp_social_weekly w
    join pp_profiles p on p.user_id = w.user_id and not p.is_bot
    where w.week_start = p_week and w.user_id = any(p_users) and w.verified_n > 0
      and (p_subject is null or w.subject_code = p_subject) and pp__subject_open(w.subject_code, p_viewer)
      and (w.user_id = p_viewer or not pp__blocked(p_viewer, w.user_id))
    group by w.user_id
  ), r as (
    select t.*, rank() over (order by marks desc, case when maxm > 0 then marks / maxm end desc nulls last) as rk from t
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('rank', rk, 'marks', marks, 'questions', n,
              'accuracy', case when maxm > 0 then round(100 * marks / maxm) end, 'who', pp__person(p_viewer, user_id)) order by rk)
            from (select * from r order by rk limit greatest(1, least(coalesce(p_limit, 10), 50))) top), '[]'::jsonb),
    'me', (select jsonb_build_object('rank', rk, 'marks', marks, 'questions', n,
              'accuracy', case when maxm > 0 then round(100 * marks / maxm) end, 'who', pp__person(p_viewer, user_id)) from r where user_id = p_viewer),
    'total', (select count(*) from r))
$$;
revoke execute on function public.app__board_rows(uuid, uuid[], text, date, int) from public, anon, authenticated;

create or replace function public.app_leaderboard(p_scope text, p_subject text default null, p_week_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); wk date := pp__week(coalesce(p_week_offset, 0)); users uuid[]; me pp_profiles;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_subject is not null and (p_subject !~ '^[0-9]{4}$' or not pp__subject_open(p_subject, uid)) then
    return jsonb_build_object('scope', p_scope, 'rows', '[]'::jsonb, 'locked', true);
  end if;
  select * into me from pp_profiles where user_id = uid;
  -- Friends and school only: no global or region board (spec 04).
  case p_scope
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

-- ---------- people ----------
create or replace function public.app_user_search(p_query text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q text := lower(btrim(coalesce(p_query, '')));
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  q := regexp_replace(ltrim(q, '@'), '[^a-z0-9_.]', '', 'g');
  if char_length(q) < 3 then return '[]'::jsonb; end if;
  if not pp__rate_ok(uid, 'user_search', 60, interval '1 hour') then raise exception 'Too many searches. Try again in a while.'; end if;
  return coalesce((
    select jsonb_agg(pp__person(uid, p.user_id, true) || jsonb_build_object('relation', app__relation(uid, p.user_id))
                     order by (p.username = q) desc, p.username)
    from (select * from pp_profiles p
          where p.username like replace(q, '_', '\_') || '%'
            and p.is_searchable and not p.is_bot and p.user_id <> uid and not pp__blocked(uid, p.user_id)
            -- security review B2-H1: an under-16 shows only to friends, to under-16s at the same school,
            -- and to someone who joined through that student's own invite link
            and (not p.under16 or pp__are_friends(uid, p.user_id)
                 or (pp__is_minor(uid) and pp__same_school(uid, p.user_id))
                 or exists (select 1 from pp_invites i where i.inviter = p.user_id and i.invitee = uid))
          order by (p.username = q) desc, p.username limit 10) p), '[]'::jsonb);
end $$;

create or replace function public.app__relation(p_viewer uuid, p_target uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select case when f.status = 'accepted' then 'friend'
                               when f.requester = p_viewer then 'requested' else 'asked_you' end
                   from pp_friend_links f where f.a = least(p_viewer, p_target) and f.b = greatest(p_viewer, p_target)), 'none')
$$;
revoke execute on function public.app__relation(uuid, uuid) from public, anon, authenticated;

create or replace function public.app_friend_request(p_username text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_profiles; f pp_friend_links;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into t from pp_profiles where username = lower(btrim(ltrim(coalesce(p_username, ''), '@')));
  if not found or t.is_bot or t.user_id = uid or pp__blocked(uid, t.user_id) then raise exception 'We couldn''t find that student.'; end if;
  if not exists (select 1 from pp_profiles where user_id = uid and username is not null) then raise exception 'Pick a username first.'; end if;
  select * into f from pp_friend_links where a = least(uid, t.user_id) and b = greatest(uid, t.user_id) for update;
  if found then
    if f.status = 'accepted' then return jsonb_build_object('relation', 'friend'); end if;
    if f.requester = uid then return jsonb_build_object('relation', 'requested'); end if;
    update pp_friend_links set status = 'accepted', responded_at = now() where a = f.a and b = f.b;
    return jsonb_build_object('relation', 'friend');
  end if;
  -- security review B2-H1: a new request to an under-16 only from an under-16 at the same school, or from someone
  -- who joined through that student's own invite link (app_friend_by_invite covers the link for older accounts).
  -- Anyone else gets the same answer as a username that doesn't exist.
  if pp__is_minor(t.user_id) and not (pp__is_minor(uid) and pp__same_school(uid, t.user_id))
     and not exists (select 1 from pp_invites i where i.inviter = t.user_id and i.invitee = uid) then
    raise exception 'We couldn''t find that student.';
  end if;
  return app__friend_ask(uid, t.user_id);
end $$;

-- Inserts a new pending request after the friend cap and daily limit. Callers have done every other check.
create or replace function public.app__friend_ask(p_uid uuid, p_target uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cap int := pp__setting_int('social_friend_cap', 300);
begin
  if (select count(*) from pp_friend_links where (a = p_uid or b = p_uid)) >= cap then raise exception 'You have reached the most friends you can add.'; end if;
  if not pp__rate_ok(p_uid, 'friend_request', 20, interval '1 day') then raise exception 'You have sent a lot of requests today. Try again tomorrow.'; end if;
  insert into pp_friend_links(a, b, requester) values (least(p_uid, p_target), greatest(p_uid, p_target), p_uid)
  on conflict do nothing;
  return jsonb_build_object('relation', 'requested');
end $$;
revoke execute on function public.app__friend_ask(uuid, uuid) from public, anon, authenticated;

-- Opening a friend's own invite link (#/join/CODE) asks them to be friends, for new and existing accounts alike.
-- This is the one way for a stranger to reach an under-16: through a link that student chose to share.
create or replace function public.app_friend_by_invite(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_profiles; f pp_friend_links; c text := upper(btrim(coalesce(p_code, '')));
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if c !~ '^[0-9A-F]{7}$' then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  select * into t from pp_profiles where invite_code = c;
  if not found or t.is_bot or t.user_id = uid or pp__blocked(uid, t.user_id) then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  if not exists (select 1 from pp_profiles where user_id = uid and username is not null) then
    return jsonb_build_object('ok', false, 'reason', 'need_username');
  end if;
  select * into f from pp_friend_links where a = least(uid, t.user_id) and b = greatest(uid, t.user_id) for update;
  if found then
    if f.status = 'pending' and f.requester <> uid then
      update pp_friend_links set status = 'accepted', responded_at = now() where a = f.a and b = f.b;
      return jsonb_build_object('ok', true, 'relation', 'friend');
    end if;
    return jsonb_build_object('ok', true, 'relation', case when f.status = 'accepted' then 'friend' else 'requested' end);
  end if;
  return jsonb_build_object('ok', true) || app__friend_ask(uid, t.user_id);
end $$;

create or replace function public.app_friend_respond(p_user uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_accept then
    update pp_friend_links set status = 'accepted', responded_at = now()
    where a = least(uid, p_user) and b = greatest(uid, p_user) and status = 'pending' and requester = p_user;
  else
    delete from pp_friend_links where a = least(uid, p_user) and b = greatest(uid, p_user) and status = 'pending' and requester = p_user;
  end if;
  return jsonb_build_object('relation', app__relation(uid, p_user));
end $$;

create or replace function public.app_friend_remove(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  delete from pp_friend_links where a = least(uid, p_user) and b = greatest(uid, p_user);
  return jsonb_build_object('relation', 'none');
end $$;

create or replace function public.app_block(p_user uuid, p_block boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_user is null or p_user = uid then raise exception 'Pick someone to block.'; end if;
  if p_block then
    if not exists (select 1 from pp_profiles where user_id = p_user) then raise exception 'We couldn''t find that student.'; end if;
    insert into pp_blocks(blocker, blocked) values (uid, p_user) on conflict do nothing;
    delete from pp_friend_links where a = least(uid, p_user) and b = greatest(uid, p_user);
  else
    delete from pp_blocks where blocker = uid and blocked = p_user;
  end if;
  return jsonb_build_object('blocked', p_block);
end $$;

create or replace function public.app_blocked_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', p.user_id, 'username', p.username) order by k.created_at desc), '[]'::jsonb)
  from pp_blocks k join pp_profiles p on p.user_id = k.blocked where k.blocker = auth.uid()
$$;

create or replace function public.app_report(p_user uuid, p_school bigint, p_reason text, p_context text default 'profile') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if (p_user is null) = (p_school is null) or p_user = uid then raise exception 'Pick what to report.'; end if;
  if p_reason not in ('rude_name','fake_profile','pretending','unsafe','spam','wrong_school','other') then raise exception 'Pick a reason.'; end if;
  if coalesce(p_context, 'profile') not in ('profile','search','feed','board','school','duel','suggestion') then p_context := 'profile'; end if;
  if not pp__rate_ok(uid, 'report', 10, interval '1 day') then raise exception 'Thanks. We have your reports for today.'; end if;
  insert into pp_reports(reporter, target_user, target_school, reason, context) values (uid, p_user, p_school, p_reason, coalesce(p_context, 'profile'))
  on conflict do nothing;
  return jsonb_build_object('ok', true);
exception when foreign_key_violation then raise exception 'We couldn''t find that.';
end $$;

-- Friends list with this week's study time and checked marks, plus requests.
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
      select jsonb_agg(pp__person(uid, f.requester, true) order by f.created_at desc)
      from pp_friend_links f where f.status = 'pending' and f.requester <> uid and (f.a = uid or f.b = uid) and not pp__blocked(uid, f.requester)), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(pp__person(uid, case when f.a = uid then f.b else f.a end, true) order by f.created_at desc)
      from pp_friend_links f where f.status = 'pending' and f.requester = uid), '[]'::jsonb),
    'my_week', jsonb_build_object(
      'study_minutes', coalesce((select round(sum(study_ms) / 60000.0) from pp_social_weekly where user_id = uid and week_start = wk), 0),
      'marks', coalesce((select sum(verified_marks) from pp_social_weekly where user_id = uid and week_start = wk and pp__subject_open(subject_code, uid)), 0)));
end $$;

-- Minutes studied per day for the last n days, oldest first (quiz time). Uses the engine helper's pp__study_days
-- when it exists (adds warm-up drills), else reads sessions directly.
create or replace function public.pp__social_days(p_uid uuid, p_days int default 35) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n int := least(greatest(coalesce(p_days, 35), 7), 70); today date; res jsonb;
begin
  today := coalesce(pp__today(p_uid), current_date);
  if to_regprocedure('public.pp__study_days(uuid,date,date)') is not null then
    begin
      execute 'select jsonb_agg(coalesce((s.ms / 60000)::int, 0) order by g.d)
               from generate_series($2 - ($3 - 1), $2, interval ''1 day'') g(d)
               left join public.pp__study_days($1, $2 - ($3 - 1), $2) s on s.day = g.d::date'
        into res using p_uid, today, n;
      return res;
    exception when others then res := null;
    end;
  end if;
  select jsonb_agg(coalesce((x.ms / 60000)::int, 0) order by g.d) into res
  from generate_series(today - (n - 1), today, interval '1 day') g(d)
  left join (select s.local_date, sum(least(greatest(coalesce(a.time_ms, 0), 0), 900000)) ms
             from pp_sessions s join pp_attempts a on a.session_id = s.id
             where s.user_id = p_uid and s.local_date between today - (n - 1) and today and not coalesce(a.skipped, false)
             group by s.local_date) x on x.local_date = g.d::date;
  return res;
end $$;
revoke execute on function public.pp__social_days(uuid, int) from public, anon, authenticated;

-- Suggestions: same school for everyone; same city for students 16+ (both sides). Never distance.
-- Shown only after the first finished quiz, so the first minutes stay about study.
create or replace function public.app_friend_suggestions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); me pp_profiles; v_adult boolean; ctry text;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not exists (select 1 from pp_sessions where user_id = uid and finished_at is not null) then
    return jsonb_build_object('rows', '[]'::jsonb, 'after_first_quiz', true);
  end if;
  select * into me from pp_profiles where user_id = uid;
  v_adult := not pp__is_minor(uid);
  ctry := pp__country(uid);
  return jsonb_build_object('rows', coalesce((
    select jsonb_agg(pp__person(uid, c.user_id, true) || jsonb_build_object('reason', c.reason) order by c.ord, c.act desc nulls last)
    from (select * from (
      select distinct on (p.user_id) p.user_id,
        case when me.school_id is not null and p.school_id = me.school_id then 'school' else 'city' end as reason,
        case when me.school_id is not null and p.school_id = me.school_id then 0 else 1 end as ord,
        (select sum(w.questions) from pp_social_weekly w where w.user_id = p.user_id and w.week_start >= pp__week(3)) as act
      from pp_profiles p
      where p.user_id <> uid and not p.is_bot and p.is_searchable and p.username is not null
        and ((me.school_id is not null and p.school_id = me.school_id and (not p.under16 or not v_adult))
          or (v_adult and me.near_you and p.near_you and me.city is not null and ctry is not null and lower(p.city) = lower(me.city)
              and pp__country(p.user_id) = ctry and not pp__is_minor(p.user_id)))
        and not exists (select 1 from pp_friend_links f where f.a = least(uid, p.user_id) and f.b = greatest(uid, p.user_id))
        and not pp__blocked(uid, p.user_id)
      order by p.user_id, ord
      limit 200) c0
    order by c0.ord, c0.act desc nulls last limit 20) c), '[]'::jsonb), 'after_first_quiz', false);
end $$;

-- A profile as the viewer may see it. Grids and badges come from other helpers' functions when they exist.
create or replace function public.app__profile_extras(p_uid uuid, p_viewer uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p pp_profiles; b jsonb; g jsonb; is_self boolean := p_viewer is not null and p_viewer = p_uid;
begin
  select * into p from pp_profiles where user_id = p_uid;
  if to_regclass('public.pp_user_badges') is not null and to_regclass('public.pp_badges') is not null then
    begin
      execute 'select coalesce(jsonb_agg(jsonb_build_object(''id'', b.id, ''name'', b.name, ''icon'', b.icon, ''description'', b.description,
                 ''category'', b.category, ''earned_at'', u.earned_at) order by u.earned_at desc), ''[]''::jsonb)
               from public.pp_user_badges u join public.pp_badges b on b.id = u.badge_id where u.user_id = $1'
        into b using p_uid;
    exception when others then b := null;
    end;
  end if;
  -- predicted grades only if the student turned them on (off by default), from the engine helper when it exists
  if (is_self or p.show_grades) and to_regprocedure('public.pp__subject_grade(uuid,text,integer)') is not null then
    begin
      execute 'select coalesce(jsonb_agg(jsonb_build_object(''subject'', c, ''grade'', public.pp__subject_grade($1, c, 0))) filter
                 (where public.pp__subject_grade($1, c, 0) is not null), ''[]''::jsonb)
               from unnest(coalesce($2, array[]::text[])) c where public.pp__subject_open(c, $3)'
        into g using p_uid, p.subjects, coalesce(p_viewer, p_uid);
    exception when others then g := null;
    end;
  end if;
  return jsonb_build_object('badges', b, 'grades', g,
    'grid', case when is_self or p.show_study_time then pp__social_days(p_uid, 35) end);
end $$;
revoke execute on function public.app__profile_extras(uuid, uuid) from public, anon, authenticated;

create or replace function public.app_profile_view(p_username text default null, p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles; sc pp_schools; fr boolean; wk date := pp__week(0); is_self boolean;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_user is not null then select * into p from pp_profiles where user_id = p_user;
  else select * into p from pp_profiles where username = lower(btrim(ltrim(coalesce(p_username, ''), '@'))); end if;
  if not found or (p.user_id <> uid and pp__blocked(uid, p.user_id)) then return jsonb_build_object('visible', false, 'private', true); end if;
  is_self := p.user_id = uid;
  if not pp__can_see(uid, p.user_id) then
    return jsonb_build_object('visible', false, 'private', true, 'user_id', p.user_id, 'username', p.username,
      'relation', app__relation(uid, p.user_id), 'bot', p.is_bot);
  end if;
  fr := pp__are_friends(uid, p.user_id);
  select * into sc from pp_schools where id = p.school_id and not hidden;
  return jsonb_build_object('visible', true, 'me', is_self, 'user_id', p.user_id, 'username', p.username,
    'name', coalesce(nullif(p.display_name, ''), p.username), 'bot', p.is_bot, 'level', p.level,
    'flag', case when p.flag_hidden or not p.flag_confirmed then null else p.flag_country end,
    'school', case when sc.id is null then null else jsonb_build_object('id', sc.id, 'name', sc.name, 'city', sc.city, 'country', sc.country) end,
    -- city goes to friends only, and only when switched on
    'city', case when is_self or (p.show_city and fr) then p.city end,
    'discord', case when is_self or (p.show_discord and fr) then p.discord_username end,
    'relation', case when is_self then 'self' else app__relation(uid, p.user_id) end,
    'streak', case when p.last_active >= current_date - 1 then p.streak else 0 end, 'best_streak', p.best_streak,
    'week', jsonb_build_object(
      'study_minutes', case when is_self or p.show_study_time then
         coalesce((select round(sum(study_ms) / 60000.0) from pp_social_weekly where user_id = p.user_id and week_start = wk), 0) end,
      'marks', coalesce((select sum(verified_marks) from pp_social_weekly where user_id = p.user_id and week_start = wk and pp__subject_open(subject_code, uid)), 0)))
    || app__profile_extras(p.user_id, uid);
end $$;

-- Public link (#/u/username): works signed out, only for 16+ students whose profile is public.
-- Never shows the user id, Discord, or anything for under-16s.
create or replace function public.app_public_profile(p_username text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p pp_profiles; sc pp_schools; viewer uuid := auth.uid();
begin
  select * into p from pp_profiles where username = lower(btrim(ltrim(coalesce(p_username, ''), '@'))) and not is_bot;
  if not found or pp__vis(p.user_id) <> 'public' or pp__is_minor(p.user_id)
     or (viewer is not null and pp__blocked(viewer, p.user_id)) then
    return jsonb_build_object('visible', false);
  end if;
  select * into sc from pp_schools where id = p.school_id and not hidden;
  return jsonb_build_object('visible', true, 'username', p.username, 'name', coalesce(nullif(p.display_name, ''), p.username),
    'flag', case when p.flag_hidden or not p.flag_confirmed then null else p.flag_country end,
    'school', case when sc.id is null then null else jsonb_build_object('name', sc.name, 'country', sc.country) end,
    'streak', case when p.last_active >= current_date - 1 then p.streak else 0 end, 'best_streak', p.best_streak)
    -- security review B2-M1: the signed-out page never shows the study grid
    || (app__profile_extras(p.user_id, null) - 'grid');
end $$;

-- ---------- feed and kudos ----------
create or replace function public.app__feed_visible(p_viewer uuid, p_actor uuid, p_subject text) returns boolean
language sql stable security definer set search_path = public as $$
  select (p_subject is null or pp__subject_open(p_subject, p_viewer))
     and (p_actor = p_viewer or (not pp__blocked(p_viewer, p_actor)
          and (pp__are_friends(p_viewer, p_actor) or (pp__same_school(p_viewer, p_actor) and pp__can_see(p_viewer, p_actor)))))
$$;
revoke execute on function public.app__feed_visible(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.app_feed(p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); me pp_profiles; ids uuid[];
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into me from pp_profiles where user_id = uid;
  ids := array(
    select case when f.a = uid then f.b else f.a end from pp_friend_links f where f.status = 'accepted' and (f.a = uid or f.b = uid)
    union
    select p.user_id from pp_profiles p where me.school_id is not null and p.school_id = me.school_id and not p.is_bot
    union select uid);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'subject', x.subject_code, 'data', x.data, 'at', x.created_at,
             'who', pp__person(uid, x.user_id),
             'kudos', (select count(*) from pp_kudos k where k.feed_id = x.id),
             'reactions', (select jsonb_agg(c order by r) from (select r, (select count(*) from pp_kudos k where k.feed_id = x.id and k.reaction = r) c
                            from generate_series(0, 4) r) rr),
             'mine', (select k.reaction from pp_kudos k where k.feed_id = x.id and k.user_id = uid)) order by x.id desc)
    from (
      select f.* from pp_feed f
      where f.user_id = any(ids) and (p_before is null or f.id < p_before) and f.created_at > now() - interval '30 days'
        and app__feed_visible(uid, f.user_id, f.subject_code)
      order by f.id desc limit 20) x), '[]'::jsonb);
end $$;

-- One reaction per student per item from a fixed set of five (0 👏, 1 🔥, 2 💪, 3 🎯, 4 🧠).
-- Tapping your current reaction takes it back; tapping another switches it.
create or replace function public.app_kudos(p_feed bigint, p_reaction int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); f pp_feed; cur smallint; v smallint;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_reaction is null or p_reaction not between 0 and 4 then raise exception 'Pick a reaction.'; end if;
  v := p_reaction;
  select * into f from pp_feed where id = p_feed;
  if not found or f.user_id = uid or not app__feed_visible(uid, f.user_id, f.subject_code) then raise exception 'That post isn''t available.'; end if;
  select reaction into cur from pp_kudos where feed_id = p_feed and user_id = uid;
  if cur = v then
    delete from pp_kudos where feed_id = p_feed and user_id = uid;
    v := null;
  elsif cur is not null then
    update pp_kudos set reaction = v, created_at = now() where feed_id = p_feed and user_id = uid;
  else
    if not pp__rate_ok(uid, 'kudos', 200, interval '1 day') then raise exception 'That''s a lot of kudos today!'; end if;
    insert into pp_kudos(feed_id, user_id, reaction) values (p_feed, uid, v);
  end if;
  return jsonb_build_object('mine', v, 'kudos', (select count(*) from pp_kudos where feed_id = p_feed),
    'reactions', (select jsonb_agg(c order by r) from (select r, (select count(*) from pp_kudos k where k.feed_id = p_feed and k.reaction = r) c
                  from generate_series(0, 4) r) rr));
end $$;

-- ---------- grants ----------
revoke execute on function public.app_social_me(), public.app_social_save(jsonb), public.app_set_username(text), public.app_set_flag(text, boolean),
  public.app_school_search(text, text), public.app_school_add(text, text, text), public.app_set_school(bigint), public.app_school_page(bigint),
  public.app_leaderboard(text, text, int), public.app_user_search(text), public.app_friend_request(text), public.app_friend_respond(uuid, boolean),
  public.app_friend_remove(uuid), public.app_friend_by_invite(text), public.app_block(uuid, boolean), public.app_blocked_list(), public.app_report(uuid, bigint, text, text),
  public.app_friends(), public.app_friend_suggestions(), public.app_profile_view(text, uuid), public.app_feed(bigint), public.app_kudos(bigint, int),
  public.app_public_profile(text)
  from public, anon;
grant execute on function public.app_social_me(), public.app_social_save(jsonb), public.app_set_username(text), public.app_set_flag(text, boolean),
  public.app_school_search(text, text), public.app_school_add(text, text, text), public.app_set_school(bigint), public.app_school_page(bigint),
  public.app_leaderboard(text, text, int), public.app_user_search(text), public.app_friend_request(text), public.app_friend_respond(uuid, boolean),
  public.app_friend_remove(uuid), public.app_friend_by_invite(text), public.app_block(uuid, boolean), public.app_blocked_list(), public.app_report(uuid, bigint, text, text),
  public.app_friends(), public.app_friend_suggestions(), public.app_profile_view(text, uuid), public.app_feed(bigint), public.app_kudos(bigint, int),
  public.app_public_profile(text)
  to authenticated;
grant execute on function public.app_public_profile(text) to anon;
