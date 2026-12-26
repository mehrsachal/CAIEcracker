-- AI marking goes through OpenRouter (Sachal, Dec 25): low-cost model, configurable in Admin.
insert into pp_settings(key, value, is_public) values ('ai_fallback_model', '"google/gemini-3.5-flash-lite"'::jsonb, false)
on conflict (key) do nothing;
update pp_settings set value = '"anthropic/claude-haiku-5.5"'::jsonb, updated_at = now() where key = 'ai_model';
update pp_settings set value = '"medium"'::jsonb, updated_at = now() where key = 'ai_effort';

create or replace function public.admin_set_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value);
begin
  case p_key
    when 'ai_enabled' then if t <> 'boolean' then raise exception 'ai_enabled must be true or false'; end if;
    when 'ai_model' then
      if t <> 'string' or (p_value #>> '{}') !~ '^[a-z0-9-]{2,40}/[a-z0-9._:-]{2,80}$' then raise exception 'model must be an OpenRouter model id like anthropic/claude-haiku-5.5'; end if;
    when 'ai_fallback_model' then
      if t <> 'string' or ((p_value #>> '{}') <> '' and (p_value #>> '{}') !~ '^[a-z0-9-]{2,40}/[a-z0-9._:-]{2,80}$') then raise exception 'fallback must be an OpenRouter model id, or empty for none'; end if;
    when 'ai_effort' then
      if t <> 'string' or (p_value #>> '{}') not in ('low','medium','high') then raise exception 'effort must be low, medium or high'; end if;
    when 'ai_cost_small', 'ai_cost_large' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 100 then raise exception 'cost must be 0 to 100 credits'; end if;
    when 'ai_large_marks' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 50 then raise exception 'threshold must be 1 to 50 marks'; end if;
    when 'ai_hourly_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 1000 then raise exception 'limit must be 1 to 1000'; end if;
    when 'ai_daily_global_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 1000000 then raise exception 'limit must be 1 to 1000000'; end if;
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
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values (p_key, p_value, false, now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_get_settings();
end $function$;

create or replace function public.admin_set_secret(p_name text, p_value text)
returns jsonb language plpgsql security definer set search_path = public, vault as $function$
declare uid uuid := pp__require_admin(); vname text; sid uuid; v text := btrim(coalesce(p_value, ''));
begin
  if p_name not in ('openrouter_api_key', 'anthropic_api_key', 'stripe_secret_key', 'stripe_webhook_secret') then
    raise exception 'Unknown secret %', p_name;
  end if;
  if p_name = 'openrouter_api_key' and v <> '' and v !~ '^sk-or-[A-Za-z0-9_-]{20,}$' then
    raise exception 'That does not look like an OpenRouter API key (starts with sk-or-)';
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
end $function$;

create or replace function public.app_public_settings()
returns jsonb language sql stable security definer set search_path = public as $function$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
         || jsonb_build_object(
              'stripe_ready', exists (select 1 from pp_secret_meta where name = 'stripe_secret_key')
                              and exists (select 1 from pp_secret_meta where name = 'stripe_webhook_secret'),
              'ai_ready', exists (select 1 from pp_secret_meta where name = 'openrouter_api_key'))
  from pp_settings where is_public
$function$;
