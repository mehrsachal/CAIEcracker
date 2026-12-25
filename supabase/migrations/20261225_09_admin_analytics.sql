-- Admin analytics: money in and out, costs, live activity, theme of the day, where users are, when they practise.
insert into pp_settings(key, value, is_public) values
  ('ai_price_in_per_m', '0.10'::jsonb, false),
  ('ai_price_out_per_m', '0.50'::jsonb, false),
  ('hosting_monthly_usd', '0'::jsonb, false)
on conflict (key) do nothing;

create or replace function public.admin_analytics(p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d int := least(greatest(coalesce(p_days, 30), 7), 365);
  since date := (now() at time zone 'utc')::date - (d - 1);
  pin numeric := coalesce((pp__setting('ai_price_in_per_m') #>> '{}')::numeric, 0.10);
  pout numeric := coalesce((pp__setting('ai_price_out_per_m') #>> '{}')::numeric, 0.50);
  host numeric := coalesce((pp__setting('hosting_monthly_usd') #>> '{}')::numeric, 0);
  res jsonb;
begin
  perform pp__require_admin();
  with days as (select generate_series(since, (now() at time zone 'utc')::date, interval '1 day')::date as dy),
  money_in as (
    select (created_at at time zone 'utc')::date as dy, currency, sum(amount_cents)::numeric / 100 amt
    from pp_payments where status in ('paid', 'succeeded', 'complete', 'completed') and created_at >= since
    group by 1, 2),
  ai_cost as (
    select (created_at at time zone 'utc')::date as dy,
           sum(coalesce(input_tokens, 0)) * pin / 1e6 + sum(coalesce(output_tokens, 0)) * pout / 1e6 usd, count(*) n
    from pp_ai_checks where created_at >= since group by 1),
  signups as (select (created_at at time zone 'utc')::date as dy, count(*) n from auth.users where created_at >= since group by 1),
  active as (select (created_at at time zone 'utc')::date as dy, count(distinct user_id) users, count(*) attempts,
                    coalesce(sum(time_ms), 0) / 3600000.0 hours
             from pp_attempts where created_at >= since group by 1),
  sess as (select (finished_at at time zone 'utc')::date as dy, count(*) filter (where mode = 'paper') papers,
                  count(*) filter (where mode <> 'paper') quizzes
           from pp_sessions where finished_at >= since group by 1)
  select jsonb_build_object(
    'days', d,
    'daily', (select jsonb_agg(jsonb_build_object(
        'day', days.dy,
        'in_usd', coalesce((select sum(amt) from money_in m where m.dy = days.dy and m.currency = 'usd'), 0),
        'in_other', coalesce((select jsonb_object_agg(m.currency, m.amt) from money_in m where m.dy = days.dy and m.currency <> 'usd'), '{}'::jsonb),
        'ai_usd', round(coalesce(a.usd, 0), 4), 'ai_checks', coalesce(a.n, 0),
        'hosting_usd', round(host * 12 / 365, 4),
        'signups', coalesce(s.n, 0), 'active_users', coalesce(ac.users, 0), 'attempts', coalesce(ac.attempts, 0),
        'hours', round(coalesce(ac.hours, 0), 2), 'quizzes', coalesce(se.quizzes, 0), 'papers', coalesce(se.papers, 0)) order by days.dy)
      from days left join ai_cost a on a.dy = days.dy left join signups s on s.dy = days.dy
      left join active ac on ac.dy = days.dy left join sess se on se.dy = days.dy),
    'totals', jsonb_build_object(
      'users', (select count(*) from auth.users),
      'users_confirmed', (select count(*) from auth.users where email_confirmed_at is not null),
      'onboarded', (select count(*) from pp_profiles where onboarded_at is not null),
      'subscribers', (select count(*) from pp_subscriptions where status in ('active', 'trialing')),
      'credits_outstanding', (select coalesce(sum(balance), 0) from pp_wallets)),
    'live', jsonb_build_object(
      'practising_now', (select count(distinct user_id) from pp_served where served_at > now() - interval '15 minutes'),
      'questions_last_hour', (select count(*) from pp_attempts where created_at > now() - interval '1 hour'),
      'attempts_today', (select count(*) from pp_attempts where created_at >= (now() at time zone 'utc')::date),
      'quizzes_today', (select count(*) from pp_sessions where mode <> 'paper' and finished_at >= (now() at time zone 'utc')::date),
      'papers_today', (select count(*) from pp_sessions where mode = 'paper' and finished_at >= (now() at time zone 'utc')::date),
      'ai_checks_today', (select count(*) from pp_ai_checks where created_at >= (now() at time zone 'utc')::date)),
    'theme', jsonb_build_object(
      'topics', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select t.title, a.subject_code, count(*) n from pp_attempts a join qb_topics t on t.id = coalesce(a.topic_id, a.unit_id)
          where a.created_at > now() - interval '24 hours' group by 1, 2 order by 3 desc limit 5) x),
      'subjects', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select subject_code, count(*) n from pp_attempts where created_at > now() - interval '24 hours' group by 1 order by 2 desc limit 5) x),
      'struggles', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select s, count(*) n from pp_profiles, unnest(struggles) s group by 1 order by 2 desc limit 6) x),
      'goals', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
          select goal, count(*) n from pp_profiles where goal is not null group by 1 order by 2 desc) x)),
    'timezones', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select coalesce(timezone, 'unknown') tz, count(*) n from pp_profiles group by 1 order by 2 desc limit 200) x),
    'hours_utc', (select coalesce(jsonb_agg(x order by h), '[]'::jsonb) from (
        select extract(hour from created_at at time zone 'utc')::int h, count(*) n from pp_attempts where created_at >= since group by 1) x),
    'hours_local', (select coalesce(jsonb_agg(x order by h), '[]'::jsonb) from (
        select extract(hour from a.created_at at time zone coalesce(p.timezone, 'UTC'))::int h, count(*) n
        from pp_attempts a left join pp_profiles p on p.user_id = a.user_id where a.created_at >= since group by 1) x),
    'weekday_local', (select coalesce(jsonb_agg(x order by dow), '[]'::jsonb) from (
        select extract(isodow from a.created_at at time zone coalesce(p.timezone, 'UTC'))::int dow, count(*) n
        from pp_attempts a left join pp_profiles p on p.user_id = a.user_id where a.created_at >= since group by 1) x),
    'settings', jsonb_build_object('ai_price_in_per_m', pin, 'ai_price_out_per_m', pout, 'hosting_monthly_usd', host)
  ) into res;
  return res;
end $$;
revoke all on function public.admin_analytics(int) from public, anon;
grant execute on function public.admin_analytics(int) to authenticated;

-- allow the three cost settings in admin_set_setting
create or replace function public.admin_set_cost_setting(p_key text, p_value numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if p_key not in ('ai_price_in_per_m', 'ai_price_out_per_m', 'hosting_monthly_usd') then raise exception 'Unknown setting %', p_key; end if;
  if p_value is null or p_value < 0 or p_value > 100000 then raise exception 'value must be 0 to 100000'; end if;
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values (p_key, to_jsonb(p_value), false, now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_get_settings();
end $$;
revoke all on function public.admin_set_cost_setting(text, numeric) from public, anon;
grant execute on function public.admin_set_cost_setting(text, numeric) to authenticated;
