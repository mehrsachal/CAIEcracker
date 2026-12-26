create or replace function public.pp__setting(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select value from pp_settings where key = p_key
$$;

create or replace function public.pp__setting_int(p_key text, p_default int)
returns int language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from pp_settings where key = p_key), p_default)
$$;

create or replace function public.pp__today(p_uid uuid)
returns date language plpgsql stable security definer set search_path = public as $$
declare tz text; d date;
begin
  select timezone into tz from pp_profiles where user_id = p_uid;
  begin
    d := (now() at time zone coalesce(tz, 'Asia/Karachi'))::date;
  exception when others then
    d := (now() at time zone 'Asia/Karachi')::date;
  end;
  return d;
end $$;

create or replace function public.pp__credit(p_user uuid, p_delta int, p_kind text, p_ref text,
                                             p_note text default null, p_actor uuid default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_bal int;
begin
  if p_user is null or p_delta = 0 then return null; end if;
  insert into pp_wallets(user_id) values (p_user) on conflict do nothing;
  select balance into v_bal from pp_wallets where user_id = p_user for update;
  if v_bal + p_delta < 0 then
    raise exception 'insufficient_credits' using errcode = 'P0001', hint = 'balance ' || v_bal;
  end if;
  insert into pp_credit_ledger(user_id, delta, kind, source_ref, note, actor)
  values (p_user, p_delta, p_kind, p_ref, left(p_note, 300), p_actor)
  on conflict (user_id, kind, source_ref) do nothing
  returning id into v_id;
  if v_id is null then return null; end if;
  update pp_wallets set balance = balance + p_delta,
         lifetime_purchased = lifetime_purchased + case when p_kind in ('purchase','subscription') then p_delta else 0 end,
         updated_at = now()
  where user_id = p_user returning balance into v_bal;
  update pp_credit_ledger set balance_after = v_bal where id = v_id;
  return v_bal;
end $$;

create or replace function public.pp__grant_reward(p_user uuid, p_ref text, p_amount int, p_note text)
returns int language plpgsql security definer set search_path = public as $$
declare cap int := pp__setting_int('reward_monthly_cap', 8); used int; give int;
begin
  select coalesce(sum(delta), 0) into used from pp_credit_ledger
  where user_id = p_user and kind = 'reward' and created_at >= date_trunc('month', now());
  give := least(p_amount, cap - used);
  if give <= 0 then return 0; end if;
  if pp__credit(p_user, give, 'reward', p_ref, p_note) is null then return 0; end if;
  return give;
end $$;

revoke execute on function public.pp__credit(uuid,int,text,text,text,uuid) from public, anon, authenticated;
revoke execute on function public.pp__grant_reward(uuid,text,int,text) from public, anon, authenticated;
revoke execute on function public.pp__setting(text) from public, anon, authenticated;
revoke execute on function public.pp__setting_int(text,int) from public, anon, authenticated;
revoke execute on function public.pp__today(uuid) from public, anon, authenticated;

create or replace function public.pp__setup_user(p_uid uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare n int := pp__setting_int('signup_credits', 3);
begin
  insert into pp_profiles(user_id, display_name) values (p_uid, left(nullif(p_name, ''), 40))
  on conflict (user_id) do nothing;
  insert into pp_wallets(user_id) values (p_uid) on conflict do nothing;
  if n > 0 then perform pp__credit(p_uid, n, 'signup', 'signup', 'Welcome credits'); end if;
end $$;
revoke execute on function public.pp__setup_user(uuid,text) from public, anon, authenticated;

create or replace function public.pp__on_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform pp__setup_user(new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)));
  return new;
exception when others then
  return new;
end $$;
revoke execute on function public.pp__on_auth_user() from public, anon, authenticated;

drop trigger if exists pp_on_auth_user on auth.users;
create trigger pp_on_auth_user after insert on auth.users
  for each row execute function public.pp__on_auth_user();

select public.pp__setup_user(u.id, coalesce(p.display_name, split_part(u.email, '@', 1)))
from auth.users u left join public.pp_profiles p on p.user_id = u.id;

create or replace function public.app_public_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
         || jsonb_build_object(
              'stripe_ready', exists (select 1 from pp_secret_meta where name = 'stripe_secret_key')
                              and exists (select 1 from pp_secret_meta where name = 'stripe_webhook_secret'),
              'ai_ready', exists (select 1 from pp_secret_meta where name = 'anthropic_api_key'))
  from pp_settings where is_public
$$;

create or replace function public.app_me()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); u record;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not exists (select 1 from pp_profiles where user_id = uid) then
    select email, raw_user_meta_data into u from auth.users where id = uid;
    perform pp__setup_user(uid, coalesce(u.raw_user_meta_data->>'display_name', split_part(u.email, '@', 1)));
  end if;
  return jsonb_build_object(
    'profile', (select to_jsonb(p) from pp_profiles p where p.user_id = uid),
    'credits', coalesce((select balance from pp_wallets where user_id = uid), 0),
    'subscription', (select to_jsonb(s) - 'stripe_subscription_id' from pp_subscriptions s where s.user_id = uid),
    'is_admin', pp_is_admin(uid),
    'settings', app_public_settings());
end $$;
revoke execute on function public.app_me() from public, anon;
grant execute on function public.app_me() to authenticated;
revoke execute on function public.app_public_settings() from public, anon;
grant execute on function public.app_public_settings() to authenticated;

create or replace function public.app_credit_history(p_limit int default 30)
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'delta', delta, 'kind', kind, 'note', note, 'balance_after', balance_after, 'created_at', created_at)
  from pp_credit_ledger where user_id = auth.uid() order by created_at desc limit least(greatest(p_limit, 1), 100)
$$;
revoke execute on function public.app_credit_history(int) from public, anon;
grant execute on function public.app_credit_history(int) to authenticated;

create or replace function public.pp__require_admin()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if not pp_is_admin(auth.uid()) then raise exception 'Admins only' using errcode = '42501'; end if;
  return auth.uid();
end $$;
revoke execute on function public.pp__require_admin() from public, anon, authenticated;

create or replace function public.admin_get_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}') from pp_settings),
    'secrets', (select coalesce(jsonb_object_agg(name, jsonb_build_object('last4', last4, 'updated_at', updated_at)), '{}') from pp_secret_meta));
end $$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value);
begin
  case p_key
    when 'ai_enabled' then if t <> 'boolean' then raise exception 'ai_enabled must be true or false'; end if;
    when 'ai_model' then
      if t <> 'string' or (p_value #>> '{}') !~ '^claude-[a-z0-9.-]{3,60}$' then raise exception 'model must be a Claude model id'; end if;
    when 'ai_effort' then
      if t <> 'string' or (p_value #>> '{}') not in ('low','medium','high','xhigh','max') then raise exception 'effort must be low, medium, high, xhigh or max'; end if;
    when 'ai_cost_small', 'ai_cost_large' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 100 then raise exception 'cost must be 0 to 100 credits'; end if;
    when 'ai_large_marks' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 50 then raise exception 'threshold must be 1 to 50 marks'; end if;
    when 'ai_hourly_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 1000 then raise exception 'limit must be 1 to 1000'; end if;
    when 'signup_credits', 'reward_monthly_cap' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 1000 then raise exception 'value must be 0 to 1000'; end if;
    when 'streak_rewards' then
      if t <> 'object' then raise exception 'streak_rewards must be an object like {"7": 2}'; end if;
    when 'currency' then
      if t <> 'string' or (p_value #>> '{}') !~ '^[a-z]{3}$' then raise exception 'currency must be a 3-letter code like usd'; end if;
    when 'app_url' then
      if t <> 'string' or (p_value #>> '{}') !~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$' then raise exception 'app_url must be an https address'; end if;
    else raise exception 'Unknown setting %', p_key;
  end case;
  update pp_settings set value = p_value, updated_at = now(), updated_by = uid where key = p_key;
  return admin_get_settings();
end $$;

create or replace function public.admin_set_secret(p_name text, p_value text)
returns jsonb language plpgsql security definer set search_path = public, vault as $$
declare uid uuid := pp__require_admin(); vname text; sid uuid; v text := btrim(coalesce(p_value, ''));
begin
  if p_name not in ('anthropic_api_key', 'stripe_secret_key', 'stripe_webhook_secret') then
    raise exception 'Unknown secret %', p_name;
  end if;
  if p_name = 'anthropic_api_key' and v <> '' and v !~ '^sk-ant-[A-Za-z0-9_-]{20,}$' then
    raise exception 'That does not look like an Anthropic API key (starts with sk-ant-)';
  end if;
  if p_name = 'stripe_secret_key' and v <> '' and v !~ '^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$' then
    raise exception 'That does not look like a Stripe secret key (starts with sk_test_, sk_live_, rk_test_ or rk_live_)';
  end if;
  if p_name = 'stripe_webhook_secret' and v <> '' and v !~ '^whsec_[A-Za-z0-9]{10,}$' then
    raise exception 'That does not look like a Stripe webhook signing secret (starts with whsec_)';
  end if;
  vname := 'cc_' || p_name;
  select id into sid from vault.secrets where name = vname;
  if v = '' then
    delete from vault.secrets where name = vname;
    delete from pp_secret_meta where name = p_name;
  else
    if sid is null then
      perform vault.create_secret(v, vname, 'CAIE Cracker ' || p_name);
    else
      perform vault.update_secret(sid, v);
    end if;
    insert into pp_secret_meta(name, last4, updated_at, updated_by) values (p_name, right(v, 4), now(), uid)
    on conflict (name) do update set last4 = excluded.last4, updated_at = now(), updated_by = uid;
  end if;
  return admin_get_settings();
end $$;