-- V01: fixes from the tester's retest of the usernames release (26 Dec).
-- U2 short swear words inside usernames; U1 a subject filter picks bots that study that subject, at any level;
-- U4 the student's own age range is returned to them so Me can show and change it.

create or replace function public.pp__username_why(p_name text, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p_name !~ '^[a-z0-9_.]{3,20}$' or p_name ~ '^[._]|[._]$|\.\.' then 'format'
    when not pp__name_ok(p_name) or p_name ~ '(admin|caiecracker|cracker|support|moderator|official|staff|cambridge|^nib$|bot$|^bot|system|^root$|teacher)' then 'not_allowed'
    when p_name ~ '(shit|cunt|fuk|fck|kys)' then 'not_allowed'   -- short swear words inside a name (tester U2)
    when exists (select 1 from pp_profiles where username = p_name and user_id <> p_user) then 'taken'
    when exists (select 1 from pp_username_holds where username = p_name and until > now() and user_id is distinct from p_user) then 'taken'
  end
$$;
revoke execute on function public.pp__username_why(text, uuid) from public, anon, authenticated;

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
      from (select * from pp_sim_bots where active and (case when p_subject is null then level = m.level else p_subject = any(subjects) end)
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
    'age_range', p.age_range,   -- only ever returned to the student themselves (tester U4: change it in Me)
    'age_can_raise', p.age_range_changed_at is null or p.age_range_changed_at < now() - interval '30 days',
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
