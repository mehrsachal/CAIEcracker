-- W01: the View profile page (Sachal, 26 Dec: "the profile should also have a view profile page with badges, grids,
-- bio and option to add profile picture or avatar (set options), study timer etc"; design spec 11 section 12).
-- Avatars are one of 24 drawings we ship (no uploads). Bios: 16 and over write up to 80 characters, checked here;
-- under-16s pick one of 12 set phrases. Up to 3 pinned badges. Time studying (spec 11 sections 13-14): active minutes
-- in the app plus the focus timer, sent by the app in small batches, one row per student per day; it feeds the profile,
-- Me and the share card only, never credits, badges, quests, streaks or boards. Caps: 16 h a day, timer 180 min a day.
-- Own photos are not built yet (Admin switch stays off).

alter table public.pp_profiles add column if not exists avatar_key smallint check (avatar_key between 0 and 29);
alter table public.pp_profiles add column if not exists bio text check (bio is null or char_length(bio) <= 80);
alter table public.pp_profiles add column if not exists bio_phrase smallint check (bio_phrase between 0 and 11);
alter table public.pp_profiles add column if not exists bio_changed_at timestamptz;
alter table public.pp_profiles add column if not exists profile_colour smallint not null default 0 check (profile_colour between 0 and 7);
alter table public.pp_profiles add column if not exists study_min_total int not null default 0 check (study_min_total >= 0);
alter table public.pp_profiles add column if not exists pinned_badges text[] not null default '{}' check (cardinality(pinned_badges) <= 3);

create table if not exists public.pp_active_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  total_min smallint not null default 0 check (total_min between 0 and 960),
  focus_min smallint not null default 0 check (focus_min between 0 and 180),
  by_subject jsonb not null default '{}'::jsonb check (jsonb_typeof(by_subject) = 'object'),
  primary key (user_id, day)
);
alter table public.pp_active_days enable row level security;
revoke all on public.pp_active_days from anon, authenticated;

-- Bios: checked on a squashed copy (lower case, no spaces, dots or zero-width characters, leet digits mapped).
create or replace function public.pp__bio_why(p_bio text) returns text
language plpgsql immutable set search_path = public as $$
declare raw text := lower(coalesce(p_bio, '')); sq text;
begin
  if char_length(btrim(raw)) = 0 then return null; end if;
  if char_length(p_bio) > 80 then return 'Keep it to 80 characters.'; end if;
  sq := translate(regexp_replace(raw, '[\s\.\u200b\u200c\u200d\u2060\ufeff_\-]+', '', 'g'), '013457@$', 'oieastas');
  if raw ~ '[a-z0-9]\s*(\.|\(dot\)|\[dot\])\s*[a-z]{2,}' or raw ~ '@' or raw ~ 'https?|www' or raw ~ '\m[a-z0-9_]+\.(com|net|org|pk|io|me|gg|co)\M'
     or length(regexp_replace(raw, '\D', '', 'g')) >= 7
     or sq ~ '(instagram|insta|snapchat|snap|whatsapp|whtsapp|telegram|tiktok|discord|facebook|fb|twitter|onlyfans|signal|wechat|imo)' then
    return 'Links, numbers and handles are not allowed.';
  end if;
  if not pp__name_ok(raw) or sq ~ '(shit|cunt|fuk|fck|fuck|bitch|dick|porn|sex|chutiya|bhenchod|madarchod|gandu|randi)' then
    return 'Please keep it friendly.';
  end if;
  return null;
end $$;
revoke execute on function public.pp__bio_why(text) from public, anon, authenticated;

-- The 30 avatars: 6 plain monograms, then the cast; the last 6 unlock with badges (the 1st needs 1 badge, the 6th needs 6).
create or replace function public.app_set_look(p_avatar int default null, p_bio text default null, p_phrase int default null,
  p_pinned text[] default null, p_colour int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles; n int; why text; minor boolean;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into p from pp_profiles where user_id = uid for update;
  if not found then raise exception 'Finish setting up first.'; end if;
  minor := pp__is_minor(uid);
  if p_avatar is not null then
    if p_avatar < 0 or p_avatar > 29 then raise exception 'Pick one of the avatars.'; end if;
    if p_avatar >= 24 then
      select count(*) into n from pp_user_badges where user_id = uid;
      if n < p_avatar - 23 then raise exception 'That avatar unlocks with % badges.', p_avatar - 23; end if;
    end if;
    update pp_profiles set avatar_key = p_avatar, updated_at = now() where user_id = uid;
  end if;
  if p_colour is not null then
    if p_colour < 0 or p_colour > 7 then raise exception 'Pick one of the colours.'; end if;
    update pp_profiles set profile_colour = p_colour, updated_at = now() where user_id = uid;
  end if;
  if p_bio is not null or p_phrase is not null then
    if p.bio_changed_at > now() - interval '1 day' then raise exception 'You can change your bio once a day.'; end if;
    if p_phrase is not null then
      if p_phrase < 0 or p_phrase > 11 then raise exception 'Pick one of the phrases.'; end if;
      update pp_profiles set bio = null, bio_phrase = p_phrase, bio_changed_at = now(), updated_at = now() where user_id = uid;
    elsif minor then
      raise exception 'Pick one of the phrases.';
    else
      why := pp__bio_why(p_bio);
      if why is not null then raise exception '%', why; end if;
      update pp_profiles set bio = nullif(btrim(p_bio), ''), bio_phrase = null, bio_changed_at = now(), updated_at = now() where user_id = uid;
    end if;
  end if;
  if p_pinned is not null then
    if cardinality(p_pinned) > 3 then raise exception 'Pin up to 3 badges.'; end if;
    if exists (select 1 from unnest(p_pinned) b where not exists (select 1 from pp_user_badges u where u.user_id = uid and u.badge_id = b)) then
      raise exception 'You can pin only badges you have earned.';
    end if;
    update pp_profiles set pinned_badges = p_pinned, updated_at = now() where user_id = uid;
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.app_set_look(int, text, int, text[], int) from public, anon;
grant execute on function public.app_set_look(int, text, int, text[], int) to authenticated;

-- The whole under-16 rule for a row being written (a BEFORE trigger can't read the generated under16 column): the age
-- range and the school year both have to say 16 or over, at A Level only. Same expression as pp_profiles.under16.
create or replace function public.pp__minor_row(p_age_range text, p_school_year int, p_level text) returns boolean
language sql immutable set search_path = public as $$
  select (p_school_year is null) or (p_school_year not in (12, 13)) or (coalesce(p_level, '') in ('O', 'both'))
      or (coalesce(p_age_range, '') not in ('16_17', '18_plus'))
$$;
revoke execute on function public.pp__minor_row(text, int, text) from public, anon, authenticated;

-- If a student comes under the under-16 rules, a free-text bio goes (under-16s use set phrases only).
create or replace function public.pp__guard_minor_bio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bio is not null and pp__minor_row(new.age_range, new.school_year::int, new.level) then new.bio := null; end if;
  return new;
end $$;
drop trigger if exists pp_profiles_minor_bio on public.pp_profiles;
create trigger pp_profiles_minor_bio before insert or update of age_range, school_year, level, bio on public.pp_profiles
  for each row execute function public.pp__guard_minor_bio();

-- An admin clears a reported bio.
create or replace function public.admin_clear_bio(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  update pp_profiles set bio = null, bio_phrase = null, bio_changed_at = now() where user_id = p_user;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.admin_clear_bio(uuid) from public, anon;
grant execute on function public.admin_clear_bio(uuid) to authenticated;

-- Time studying: the app sends what it counted since the last send (at most once a minute and when hidden).
-- p_subjects maps subject codes to minutes inside p_minutes; p_focus is the timer's part of p_minutes.
-- Works for today and the two days before (an offline phone syncs later). Caps hold whatever the app sends.
create or replace function public.app_time_log(p_day date, p_minutes int, p_focus int default 0, p_subjects jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); today date; m int; f int; subj jsonb := '{}'::jsonb; k text; v int; used int := 0;
  r pp_active_days; add_total int;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  today := coalesce(pp__today(uid), current_date);
  if p_day is null or p_day < today - 2 or p_day > today then raise exception 'Too late to add that day.'; end if;
  if not pp__rate_ok(uid, 'time_log', 120, interval '1 hour') then raise exception 'Too many updates, try again soon.'; end if;
  m := least(greatest(coalesce(p_minutes, 0), 0), 120);
  f := least(greatest(coalesce(p_focus, 0), 0), m);
  if m = 0 then return jsonb_build_object('ok', true, 'day', p_day, 'added', 0); end if;
  if jsonb_typeof(coalesce(p_subjects, '{}'::jsonb)) = 'object' then
    for k, v in select key, least(greatest(coalesce((value #>> '{}')::int, 0), 0), m)
                from jsonb_each(p_subjects) where key ~ '^[0-9]{4}$' and jsonb_typeof(value) = 'number' limit 12 loop
      v := least(v, m - used);
      if v > 0 then subj := subj || jsonb_build_object(k, v); used := used + v; end if;
    end loop;
  end if;
  insert into pp_active_days as a (user_id, day) values (uid, p_day) on conflict (user_id, day) do nothing;
  select * into r from pp_active_days where user_id = uid and day = p_day for update;
  add_total := least(m, 960 - r.total_min);
  f := least(f, 180 - r.focus_min, add_total);
  update pp_active_days set total_min = total_min + add_total, focus_min = focus_min + greatest(f, 0),
    by_subject = (select coalesce(jsonb_object_agg(key, val), '{}'::jsonb) from (
        select key, sum(val)::int val from (
          select key, (value #>> '{}')::int val from jsonb_each(r.by_subject)
          union all select key, (value #>> '{}')::int from jsonb_each(subj)) x group by key) y)
  where user_id = uid and day = p_day;
  update pp_active_days set by_subject = (select jsonb_object_agg(key, least((value #>> '{}')::int, total_min)) from jsonb_each(by_subject))
  where user_id = uid and day = p_day and by_subject <> '{}'::jsonb;
  if add_total > 0 then update pp_profiles set study_min_total = study_min_total + add_total where user_id = uid; end if;
  return jsonb_build_object('ok', true, 'day', p_day, 'added', add_total);
end $$;
revoke execute on function public.app_time_log(date, int, int, jsonb) from public, anon;
grant execute on function public.app_time_log(date, int, int, jsonb) to authenticated;

-- A day's time studying: the active minutes the app counted, or what the student's answers show when that is more
-- (days before this release, or a phone that never sent its minutes).
create or replace function public.pp__day_minutes(p_uid uuid, p_from date, p_to date)
returns table(day date, minutes int, by_subject jsonb)
language sql stable security definer set search_path = public as $$
  select g.d::date, greatest(coalesce(a.total_min, 0), case when coalesce(s.ms, 0) > 0 or coalesce(s.parts, 0) > 0
           then greatest(1, (coalesce(s.ms, 0) / 60000)::int) else 0 end),
         coalesce(a.by_subject, '{}'::jsonb)
  from generate_series(p_from, p_to, interval '1 day') g(d)
  left join pp_active_days a on a.user_id = p_uid and a.day = g.d::date
  left join pp__study_days(p_uid, p_from, p_to) s on s.day = g.d::date
$$;
revoke execute on function public.pp__day_minutes(uuid, date, date) from public, anon, authenticated;

-- The grid (Me, profile, share card): up to 15 weeks of time studying a day. Never read by streaks, boards or badges.
create or replace function public.pp__social_days(p_uid uuid, p_days int default 35) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n int := least(greatest(coalesce(p_days, 35), 7), 105); today date; res jsonb;
begin
  today := coalesce(pp__today(p_uid), current_date);
  select jsonb_agg(minutes order by day) into res from pp__day_minutes(p_uid, today - (n - 1), today);
  return res;
end $$;
revoke execute on function public.pp__social_days(uuid, int) from public, anon, authenticated;

-- Avatars travel with every person card (a number 0 to 29, nothing else).
create or replace function public.pp__person(p_viewer uuid, p_target uuid, p_show_username boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when pp__can_see(p_viewer, p_target) then jsonb_build_object(
      'user_id', p.user_id, 'username', p.username, 'name', coalesce(nullif(p.display_name, ''), p.username),
      'flag', case when p.flag_hidden or not p.flag_confirmed then null else p.flag_country end, 'named', true, 'me', p.user_id = p_viewer,
      'bot', p.is_bot, 'avatar', p.avatar_key)
    when p_show_username then jsonb_build_object('user_id', p.user_id, 'username', p.username, 'name', p.username,
      'flag', null, 'named', true, 'me', false, 'bot', p.is_bot, 'avatar', p.avatar_key)
    else jsonb_build_object('named', false, 'name', 'A student', 'me', false)
  end
  from pp_profiles p where p.user_id = p_target
$$;

-- Profile extras: badges (pinned first) and the count of all badges, grades, subjects with % right, time studying
-- (this week, all time, a 15-week grid, and per subject this week with a 5-week grid), avatar, colour and bio.
create or replace function public.app__profile_extras(p_uid uuid, p_viewer uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p pp_profiles; b jsonb; g jsonb; subj jsonb; is_self boolean := p_viewer is not null and p_viewer = p_uid;
  show_time boolean; today date; wk_from date; t jsonb; grid jsonb; week_min int; post jsonb;
begin
  select * into p from pp_profiles where user_id = p_uid;
  show_time := is_self or p.show_study_time;
  today := coalesce(pp__today(p_uid), current_date);
  wk_from := date_trunc('week', today)::date;
  select coalesce(jsonb_agg(jsonb_build_object('id', bd.id, 'name', bd.name, 'icon', bd.icon, 'description', bd.description,
           'category', bd.category, 'earned_at', u.earned_at, 'pinned', bd.id = any(p.pinned_badges))
           order by (bd.id = any(p.pinned_badges)) desc, u.earned_at desc), '[]'::jsonb)
    into b from pp_user_badges u join pp_badges bd on bd.id = u.badge_id where u.user_id = p_uid;
  if is_self or p.show_grades then
    begin
      select coalesce(jsonb_agg(jsonb_build_object('subject', c, 'grade', pp__subject_grade(p_uid, c, 0)))
               filter (where pp__subject_grade(p_uid, c, 0) is not null), '[]'::jsonb)
        into g from unnest(coalesce(p.subjects, array[]::text[])) c where pp__subject_open(c, coalesce(p_viewer, p_uid));
    exception when others then g := null;
    end;
  end if;
  if show_time then
    select jsonb_agg(minutes order by day), coalesce(sum(minutes) filter (where day >= wk_from), 0)
      into grid, week_min from pp__day_minutes(p_uid, today - 104, today);
  end if;
  -- Subjects: % right from checked answers over 5 weeks; time this week and a 5-week grid from the app's minutes.
  select coalesce(jsonb_agg(jsonb_build_object('subject', c,
           'n', w.n, 'pct', case when w.mx > 0 then round(100 * w.mk / w.mx) end,
           'week_min', case when show_time then (select coalesce(sum((d.by_subject ->> c)::int), 0) from pp__day_minutes(p_uid, wk_from, today) d) end,
           'grid', case when show_time then (select jsonb_agg(coalesce((d.by_subject ->> c)::int, 0) order by d.day) from pp__day_minutes(p_uid, today - 34, today) d) end)
           order by c), '[]'::jsonb)
    into subj
  from unnest(coalesce(p.subjects, array[]::text[])) c
  left join lateral (select sum(verified_n) n, sum(verified_marks) mk, sum(verified_max) mx from pp_social_weekly
        where user_id = p_uid and subject_code = c and week_start >= pp__week(4)) w on true
  where pp__subject_open(c, coalesce(p_viewer, p_uid));
  -- Kudos from the profile go on the student's newest post in the last 2 weeks that the viewer can see.
  if p_viewer is not null and not is_self then
    select jsonb_build_object('id', f.id, 'mine', (select reaction from pp_kudos k where k.feed_id = f.id and k.user_id = p_viewer))
      into post from pp_feed f
     where f.user_id = p_uid and f.created_at > now() - interval '14 days' and app__feed_visible(p_viewer, f.user_id, f.subject_code)
     order by f.created_at desc limit 1;
  end if;
  return jsonb_build_object('last_post', post, 'badges', b, 'badges_total', (select count(*) from pp_badges where active), 'grades', g, 'subjects', subj,
    'time', case when show_time then jsonb_build_object('week_min', week_min, 'total_min', greatest(p.study_min_total, coalesce((select sum(x::int)::int from jsonb_array_elements_text(grid) x(x)), 0)), 'grid', grid) end,
    'avatar', p.avatar_key, 'colour', p.profile_colour, 'bio', p.bio, 'bio_phrase', p.bio_phrase,
    'bio_can_change', is_self and (p.bio_changed_at is null or p.bio_changed_at < now() - interval '1 day'),
    'grid', case when show_time then pp__social_days(p_uid, 35) end);
end $$;
revoke execute on function public.app__profile_extras(uuid, uuid) from public, anon, authenticated;
