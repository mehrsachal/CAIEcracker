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

-- Sachal's screenshots (26 Dec): Me showed a 2-day streak but only one day on the grid. A day with under a minute of
-- study was rounded down to 0 minutes and drawn empty, though it counted for the streak. Any study now shows at least 1.
create or replace function public.pp__social_days(p_uid uuid, p_days int default 35) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n int := least(greatest(coalesce(p_days, 35), 7), 70); today date; res jsonb;
begin
  today := coalesce(pp__today(p_uid), current_date);
  select jsonb_agg(case when coalesce(s.ms, 0) > 0 or coalesce(s.parts, 0) > 0 then greatest(1, (s.ms / 60000)::int) else 0 end order by g.d)
    into res
  from generate_series(today - (n - 1), today, interval '1 day') g(d)
  left join pp__study_days(p_uid, today - (n - 1), today) s on s.day = g.d::date;
  return res;
end $$;
revoke execute on function public.pp__social_days(uuid, int) from public, anon, authenticated;

-- Age range from Me (tester U4) without opening a way round the under-16 rules (coordinator, 26 Dec):
-- a student can always move to a younger range; between the two older ranges, or within the younger ones, an older
-- range waits 30 days after the last raise; but moving from under 16 (or "prefer not to say") to 16 or over can't be
-- done by the student once answered. Support makes that change with admin_set_age_range after a word with them.
create or replace function public.app_set_age_range(p_range text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p pp_profiles;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_range is null or p_range not in ('u13', '13_15', '16_17', '18_plus', 'na') then raise exception 'Pick one of the age ranges.'; end if;
  perform pp__setup_user(uid, null);
  select * into p from pp_profiles where user_id = uid for update;
  if p.age_range is not distinct from p_range then return jsonb_build_object('ok', true); end if;
  if p.age_range is not null and pp__age_rank(p_range) > pp__age_rank(p.age_range) then
    if pp__age_rank(p.age_range) <= 1 and pp__age_rank(p_range) >= 2 then
      raise exception 'To change to 16 or over, ask us from Help and we''ll sort it.';
    end if;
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

-- Support's fix for a wrong answer. Admin only; it returns nothing about the student.
create or replace function public.admin_set_age_range(p_user uuid, p_range text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if p_range is null or p_range not in ('u13', '13_15', '16_17', '18_plus', 'na') then raise exception 'Pick one of the age ranges.'; end if;
  update pp_profiles set age_range = p_range, age_range_changed_at = now(), updated_at = now()
   where user_id = p_user and not coalesce(is_bot, false);
  if not found then raise exception 'No such student.'; end if;
  update pp_profiles set is_searchable = false where user_id = p_user and under16 and is_searchable;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.admin_set_age_range(uuid, text) from public, anon;
grant execute on function public.admin_set_age_range(uuid, text) to authenticated;

-- Time zone (26 Dec): Sachal's own profile was switched to UTC on Dec 25 by a test in our cloud browser, which runs in
-- UTC, and the 7-day lock then kept it there, so his days started at 5 AM. A device that reports plain UTC no longer
-- replaces a real place's time zone (real students in Britain report Europe/London).
create or replace function public.pp__guard_timezone()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.timezone is distinct from old.timezone then
    if not exists (select 1 from pg_timezone_names where name = new.timezone)
       or (new.timezone in ('UTC', 'Etc/UTC', 'Etc/GMT', 'GMT') and old.timezone is not null and old.timezone not in ('UTC', 'Etc/UTC', 'Etc/GMT', 'GMT'))
       or (old.tz_changed_at is not null and old.tz_changed_at > now() - interval '7 days') then
      new.timezone := old.timezone;
    else
      new.tz_changed_at := now();
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.pp__guard_timezone() from public, anon, authenticated;

-- ======================= one set of packages, priced by how the student pays =======================
-- Sachal, 26 Dec: "Show same packages to all students irrespective of location and then update price and currency
-- based on the payment provider they select." Each package has a card price for Stripe (price_cents in currency,
-- dollars) and a rupee price for Safepay (price_pkr, in paisa). An empty price hides that way of paying for it. Credits,
-- picture answers and the daily limit are the package's, whichever way it is paid. The provider column is no longer used.
alter table public.pp_plans add column if not exists price_pkr int check (price_pkr is null or price_pkr between 10000 and 100000000);
alter table public.pp_plans alter column price_cents drop not null;
-- The one rupee package (Demo) keeps its rupee price and gets no card price.
update public.pp_plans set price_pkr = price_cents, price_cents = null, currency = 'usd', provider = 'stripe'
 where provider = 'safepay' and price_pkr is null;
alter table public.pp_plans drop constraint if exists pp_plans_has_price;
alter table public.pp_plans add constraint pp_plans_has_price check (price_cents is not null or price_pkr is not null or stripe_price_id is not null);

-- The rupee price the server charges: the package's own, less a held percent voucher. Never from the browser.
create or replace function public.srv_safepay_quote(p_user uuid, p_plan text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl record; disc jsonb; pct int; amt int;
begin
  select * into pl from pp_plans where id = p_plan and active and price_pkr is not null;
  if not found then raise exception 'no_plan'; end if;
  disc := srv_discount_for_checkout(p_user, p_plan);
  pct := least(greatest(coalesce((disc->>'percent')::int, 0), 0), 90);
  amt := case when pct > 0 then greatest((round(pl.price_pkr * (100 - pct) / 100.0 / 100.0) * 100)::int, 100) else pl.price_pkr end;
  return jsonb_build_object('amount_paisa', amt, 'percent', pct, 'voucher_redemption', case when pct > 0 then disc->>'id' end);
end $$;
revoke execute on function public.srv_safepay_quote(uuid, text) from public, anon, authenticated;
grant execute on function public.srv_safepay_quote(uuid, text) to service_role;

create or replace function public.srv_safepay_order(p_tracker text, p_user uuid, p_plan text, p_amount int default null)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare pl record; q jsonb; v_env text := coalesce(pp__setting('safepay_env') #>> '{}', 'sandbox');
begin
  if v_env <> 'production' and not exists (select 1 from pp_admins where user_id = p_user) then
    raise exception 'sandbox_admin_only';
  end if;
  select * into pl from pp_plans where id = p_plan and active and price_pkr is not null;
  if not found then raise exception 'no_plan'; end if;
  q := srv_safepay_quote(p_user, pl.id);
  if p_amount is not null and p_amount <> (q->>'amount_paisa')::int then raise exception 'price_changed'; end if;
  -- The voucher is taken by this order now, so it can't take money off a second order or a card checkout too (N01).
  if nullif(q->>'voucher_redemption', '') is not null
     and not srv_discount_take((q->>'voucher_redemption')::bigint, p_user, 'safepay:' || p_tracker) then
    raise exception 'price_changed';
  end if;
  insert into pp_safepay_orders(tracker, user_id, plan_id, amount_paisa, currency, credits, env, list_paisa, voucher_redemption)
  values (p_tracker, p_user, pl.id, (q->>'amount_paisa')::int, 'pkr', pl.credits, case when v_env = 'production' then 'production' else 'sandbox' end,
          pl.price_pkr, nullif(q->>'voucher_redemption', '')::bigint);
  return jsonb_build_object('ok', true, 'amount_paisa', (q->>'amount_paisa')::int);
end $function$;
revoke execute on function public.srv_safepay_order(text, uuid, text, int) from public, anon, authenticated;
grant execute on function public.srv_safepay_order(text, uuid, text, int) to service_role;

-- Safepay can't renew by itself, so a monthly plan paid through Safepay is one month, paid once: its credits now,
-- the paid daily limit for 30 days (as for any pack) and its picture answers for 30 days.
create or replace function public.srv_safepay_paid(p_tracker text, p_amount integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare o record; bal int; is_admin boolean; monthly boolean;
begin
  select * into o from pp_safepay_orders where tracker = p_tracker for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_order'); end if;
  if o.status = 'paid' then return jsonb_build_object('ok', true, 'duplicate', true, 'user', o.user_id); end if;
  if p_amount is null or not (p_amount >= o.amount_paisa or p_amount::bigint * 100 = o.amount_paisa) then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;
  update pp_safepay_orders set status = 'paid', paid_at = now() where tracker = p_tracker;
  if o.voucher_redemption is not null then perform srv_discount_used(o.voucher_redemption, o.user_id, 'safepay:' || p_tracker); end if;
  if o.env = 'sandbox' then
    insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits)
    values (o.user_id, 'safepay-test:' || p_tracker, o.plan_id, 'test', o.amount_paisa, o.currency, 0)
    on conflict (stripe_ref) do nothing;
    is_admin := exists (select 1 from pp_admins where user_id = o.user_id);
    if is_admin then
      bal := pp__credit(o.user_id, o.credits, 'admin', 'safepay-test:' || p_tracker, 'Test credits (Safepay sandbox)');
    end if;
    return jsonb_build_object('ok', true, 'test', true, 'credits', bal, 'user', o.user_id);
  end if;
  monthly := exists (select 1 from pp_plans where id = o.plan_id and kind = 'subscription');
  insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits)
  values (o.user_id, 'safepay:' || p_tracker, o.plan_id, 'pack', o.amount_paisa, o.currency, o.credits)
  on conflict (stripe_ref) do nothing;
  bal := pp__credit(o.user_id, o.credits, 'purchase', 'safepay:' || p_tracker,
                    case when monthly then 'Monthly plan, one month (Safepay)' else 'Credit pack (Safepay)' end);
  return jsonb_build_object('ok', true, 'credits', bal, 'user', o.user_id);
end $function$;
revoke execute on function public.srv_safepay_paid(text, integer) from public, anon, authenticated;
grant execute on function public.srv_safepay_paid(text, integer) to service_role;

-- A pack's picture answers stay until used; a month bought through Safepay gives its month's worth, for 30 days.
create or replace function public.pp__photo_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int; k text;
begin
  if new.kind = 'pack' then
    select photo_answers, kind into n, k from pp_plans where id = new.plan_id;
    if coalesce(n, 0) > 0 then
      insert into pp_photo_grants(user_id, amount, source, expires_at)
      values (new.user_id, n, 'pay:' || left(new.stripe_ref, 120), case when k = 'subscription' then now() + interval '30 days' end)
      on conflict (user_id, source) do nothing;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.pp__photo_on_payment() from public, anon, authenticated;

-- Upgrade sheets show the same packages with both prices.
create or replace function public.app_upgrade_pitch(p_feature text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); b pp_mk_banners; paid boolean;
begin
  if uid is null or p_feature not in ('photo_answers', 'ai_checks', 'daily_limit', 'good_result', 'last_credit') then return null; end if;
  if pp__is_minor(uid) then return jsonb_build_object('minor', true, 'feature', p_feature); end if;
  paid := exists (select 1 from pp_subscriptions where user_id = uid and status in ('active', 'trialing') and current_period_end > now());
  if paid and p_feature in ('good_result', 'last_credit') then return null; end if;
  select * into b from pp_mk_banners where placement = 'upgrade' and feature = p_feature and active and now() between starts_at and ends_at
    and (audience = 'all' or audience = 'signed_in' or (audience = 'free' and not paid) or (audience = 'paid' and paid))
  order by priority desc, id limit 1;
  if b.id is null then return null; end if;
  return jsonb_build_object('banner_id', b.id, 'feature', p_feature, 'title', b.title, 'body', b.body, 'cta_label', b.cta_label,
    'frequency', b.frequency,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'credits', credits, 'price_cents', price_cents,
                                                           'currency', currency, 'price_pkr', price_pkr, 'photo_answers', photo_answers) order by sort, id)
                       from pp_plans where active and (p_feature <> 'photo_answers' or photo_answers > 0)), '[]'::jsonb));
end $$;
revoke execute on function public.app_upgrade_pitch(text) from public, anon;
grant execute on function public.app_upgrade_pitch(text) to authenticated;

-- The titration table drill had a large empty band under the mean titre line (Sachal's screenshot, 26 Dec):
-- the drawing is cut from 300 to 240 units tall and its spots are moved to match. Runs once (only on the old size).
update public.pp_drills d
   set svg = replace(replace(d.svg, 'viewBox="0 0 400 300"', 'viewBox="0 0 400 240"'), 'height="300"', 'height="240"'),
       spec = jsonb_set(d.spec, '{spots}', (
         select jsonb_agg(s || jsonb_build_object('y', round((s->>'y')::numeric * 300 / 240, 3)) order by o)
         from jsonb_array_elements(d.spec->'spots') with ordinality e(s, o)))
 where d.slug = '9701-results-table' and d.svg like '%viewBox="0 0 400 300"%' and jsonb_typeof(d.spec->'spots') = 'array';
