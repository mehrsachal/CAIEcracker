-- J02: free students can open 100 questions a day (Sachal, 26 Dec: "100 a day"; was 60).
-- Only moves the value if it is still the old default, so an admin's own choice is kept.
update public.pp_settings set value = '100' where key = 'scan_limit_free' and value::text in ('60', '"60"');
insert into public.pp_settings(key, value) values ('scan_limit_free', '100') on conflict (key) do nothing;

create or replace function public.pp__scan_limit(p_uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from pp_admins where user_id = p_uid) then 1000000
    else greatest(
      pp__setting_int('scan_limit_free', 100),
      coalesce((select max(coalesce(pl.daily_scan_limit, pp__setting_int('scan_limit_paid', 300)))
                from pp_subscriptions s join pp_plans pl on pl.id = s.plan_id
                where s.user_id = p_uid and s.status in ('active', 'trialing', 'past_due')), 0),
      coalesce((select max(coalesce(pl.daily_scan_limit, pp__setting_int('scan_limit_paid', 300)))
                from pp_payments p join pp_plans pl on pl.id = p.plan_id
                where p.user_id = p_uid and p.kind in ('pack', 'subscription') and p.created_at > now() - interval '30 days'
                  and coalesce(p.status, 'paid') not in ('refunded', 'disputed', 'failed')), 0))
  end
$$;
revoke execute on function public.pp__scan_limit(uuid) from public, anon, authenticated;

-- Today's use, limit and when the count starts again, for the start sheet's warning.
create or replace function public.app_scan_quota() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('limit', pp__scan_limit(auth.uid()),
    'used', coalesce((select parts from pp_scan_usage where user_id = auth.uid() and day = (now() at time zone 'utc')::date), 0),
    'resets_at', ((now() at time zone 'utc')::date + 1)::timestamp at time zone 'utc')
  where auth.uid() is not null
$$;
revoke execute on function public.app_scan_quota() from public, anon;
grant execute on function public.app_scan_quota() to authenticated;
