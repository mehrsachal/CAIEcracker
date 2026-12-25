-- Round 3 functions: credits core, settings and secrets, new-user setup, admin RPCs,
-- server-only RPCs for the edge functions, and a hardened session save.

-- ---------- helpers ----------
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

-- the one place credits change; idempotent per (user, kind, ref)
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
  if v_id is null then return null; end if;   -- already applied
  update pp_wallets set balance = balance + p_delta,
         lifetime_purchased = lifetime_purchased + case when p_kind in ('purchase','subscription') then p_delta else 0 end,
         updated_at = now()
  where user_id = p_user returning balance into v_bal;
  update pp_credit_ledger set balance_after = v_bal where id = v_id;
  return v_bal;
end $$;

-- free credits, capped per calendar month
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
grant execute on function public.pp__credit(uuid,int,text,text,text,uuid) to service_role;
revoke execute on function public.pp__grant_reward(uuid,text,int,text) from public, anon, authenticated;
revoke execute on function public.pp__setting(text) from public, anon, authenticated;
revoke execute on function public.pp__setting_int(text,int) from public, anon, authenticated;
revoke execute on function public.pp__today(uuid) from public, anon, authenticated;

-- ---------- new users ----------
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
  return new;   -- never block a sign-up
end $$;
revoke execute on function public.pp__on_auth_user() from public, anon, authenticated;

drop trigger if exists pp_on_auth_user on auth.users;
create trigger pp_on_auth_user after insert on auth.users
  for each row execute function public.pp__on_auth_user();

-- existing users
select public.pp__setup_user(u.id, coalesce(p.display_name, split_part(u.email, '@', 1)))
from auth.users u left join public.pp_profiles p on p.user_id = u.id;

-- ---------- what the app reads about the signed-in user ----------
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
grant execute on function public.app_me() to authenticated;
grant execute on function public.app_public_settings() to authenticated;

create or replace function public.app_credit_history(p_limit int default 30)
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'delta', delta, 'kind', kind, 'note', note, 'balance_after', balance_after, 'created_at', created_at)
  from pp_credit_ledger where user_id = auth.uid() order by created_at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.app_credit_history(int) to authenticated;

-- ---------- admin: settings and secrets ----------
create or replace function public.pp__require_admin()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if not pp_is_admin(auth.uid()) then raise exception 'Admins only' using errcode = '42501'; end if;
  return auth.uid();
end $$;
revoke execute on function public.pp__require_admin() from public, anon;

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

-- ---------- admin: users and money ----------
create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'users', (select count(*) from auth.users),
    'new_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'active_7d', (select count(distinct user_id) from pp_sessions where finished_at > now() - interval '7 days'),
    'sessions_7d', (select count(*) from pp_sessions where finished_at > now() - interval '7 days'),
    'subscribers', (select count(*) from pp_subscriptions where status in ('active','trialing')),
    'revenue_30d', (select coalesce(jsonb_object_agg(currency, cents), '{}') from (
        select currency, sum(amount_cents) cents from pp_payments where created_at > now() - interval '30 days' group by currency) r),
    'ai_checks_7d', (select count(*) from pp_ai_checks where created_at > now() - interval '7 days'),
    'ai_failed_7d', (select count(*) from pp_ai_checks where status = 'failed' and created_at > now() - interval '7 days'),
    'ai_tokens_7d', (select jsonb_build_object('input', coalesce(sum(input_tokens),0), 'output', coalesce(sum(output_tokens),0))
                     from pp_ai_checks where created_at > now() - interval '7 days'),
    'credits_outstanding', (select coalesce(sum(balance),0) from pp_wallets));
end $$;

create or replace function public.admin_users(p_search text default null, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'total', (select count(*) from auth.users u left join pp_profiles p on p.user_id = u.id
              where q is null or u.email ilike '%' || q || '%' or p.display_name ilike '%' || q || '%'),
    'users', (select coalesce(jsonb_agg(x), '[]') from (
      select u.id, u.email, u.created_at, u.last_sign_in_at, u.banned_until,
             (u.banned_until is not null and u.banned_until > now()) as banned,
             u.email_confirmed_at is not null as confirmed,
             p.display_name, p.xp, p.streak, p.last_active,
             coalesce(w.balance, 0) as credits,
             s.plan_id as sub_plan, s.status as sub_status,
             pp_is_admin(u.id) as is_admin,
             (select count(*) from pp_sessions ss where ss.user_id = u.id) as sessions,
             (select count(*) from pp_ai_checks ac where ac.user_id = u.id) as ai_checks
      from auth.users u
      left join pp_profiles p on p.user_id = u.id
      left join pp_wallets w on w.user_id = u.id
      left join pp_subscriptions s on s.user_id = u.id
      where q is null or u.email ilike '%' || q || '%' or p.display_name ilike '%' || q || '%'
      order by u.created_at desc
      limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) x));
end $$;

create or replace function public.admin_user_detail(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'ledger', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
        select l.delta, l.kind, l.note, l.balance_after, l.created_at, a.email as actor_email
        from pp_credit_ledger l left join auth.users a on a.id = l.actor
        where l.user_id = p_user order by l.created_at desc limit 50) x),
    'payments', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
        select plan_id, kind, amount_cents, currency, credits, status, created_at from pp_payments
        where user_id = p_user order by created_at desc limit 20) x),
    'ai_checks', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
        select c.id, c.past_question_id, pq.code, c.status, c.credits, c.marks_awarded, c.marks_max, c.created_at
        from pp_ai_checks c left join qb_past_questions pq on pq.id = c.past_question_id
        where c.user_id = p_user order by c.created_at desc limit 20) x),
    'sessions', (select coalesce(jsonb_agg(x order by x.finished_at desc), '[]') from (
        select mode, subject_code, paper_code, marks_awarded, marks_max, xp_earned, finished_at from pp_sessions
        where user_id = p_user order by finished_at desc limit 20) x));
end $$;

create or replace function public.admin_grant_credits(p_user uuid, p_amount int, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); bal int;
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000 then raise exception 'Amount must be between -100000 and 100000, not 0'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'No such user'; end if;
  bal := pp__credit(p_user, p_amount, 'admin', 'admin:' || gen_random_uuid(), coalesce(nullif(btrim(p_note), ''), 'Added by admin'), uid);
  return jsonb_build_object('credits', bal);
end $$;

create or replace function public.admin_set_admin(p_user uuid, p_admin boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if p_user = uid and not p_admin then raise exception 'You cannot remove your own admin access'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'No such user'; end if;
  if p_admin then insert into pp_admins(user_id) values (p_user) on conflict do nothing;
  else delete from pp_admins where user_id = p_user; end if;
  return jsonb_build_object('is_admin', p_admin);
end $$;

create or replace function public.admin_payments(p_limit int default 50)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return query select jsonb_build_object('id', p.id, 'email', u.email, 'plan_id', p.plan_id, 'kind', p.kind,
      'amount_cents', p.amount_cents, 'currency', p.currency, 'credits', p.credits, 'status', p.status, 'created_at', p.created_at)
    from pp_payments p left join auth.users u on u.id = p.user_id
    order by p.created_at desc limit least(greatest(p_limit, 1), 200);
end $$;

create or replace function public.admin_ai_checks(p_limit int default 50)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return query select jsonb_build_object('id', c.id, 'email', u.email, 'code', pq.code, 'status', c.status, 'credits', c.credits,
      'marks_awarded', c.marks_awarded, 'marks_max', c.marks_max, 'model', c.model, 'input_tokens', c.input_tokens,
      'output_tokens', c.output_tokens, 'error', c.error, 'created_at', c.created_at)
    from pp_ai_checks c left join auth.users u on u.id = c.user_id left join qb_past_questions pq on pq.id = c.past_question_id
    order by c.created_at desc limit least(greatest(p_limit, 1), 200);
end $$;

do $$
declare f text;
begin
  foreach f in array array['admin_get_settings()', 'admin_set_setting(text,jsonb)', 'admin_set_secret(text,text)',
    'admin_overview()', 'admin_users(text,int,int)', 'admin_user_detail(uuid)', 'admin_grant_credits(uuid,int,text)',
    'admin_set_admin(uuid,boolean)', 'admin_payments(int)', 'admin_ai_checks(int)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- server-only RPCs (edge functions, service role) ----------
create or replace function public.srv_get_secret(p_name text)
returns text language sql stable security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'cc_' || p_name
$$;

create or replace function public.srv_is_admin(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pp_admins where user_id = p_uid)
$$;

create or replace function public.srv_setting(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select value from pp_settings where key = p_key
$$;

-- start an AI check: validates, charges credits, records a pending row
create or replace function public.srv_ai_begin(p_user uuid, p_pq int, p_answer text, p_photo boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare mx numeric; cost int; cid uuid := gen_random_uuid(); n_hour int; lim int;
begin
  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  perform 1 from pp_wallets where user_id = p_user for update;
  if exists (select 1 from pp_ai_checks where user_id = p_user and status = 'pending' and created_at > now() - interval '3 minutes') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  lim := pp__setting_int('ai_hourly_limit', 20);
  select count(*) into n_hour from pp_ai_checks where user_id = p_user and created_at > now() - interval '1 hour';
  if n_hour >= lim then raise exception 'ai_rate_limited' using errcode = 'P0001'; end if;

  select coalesce(nullif(pq.marks, 0), nullif(c.marks, 0), 1) into mx
  from qb_past_questions pq join qb_question_content c on c.past_question_id = pq.id and c.owner_id is null and c.stem_blocks is not null
  where pq.id = p_pq limit 1;
  if mx is null then raise exception 'no_question' using errcode = 'P0001'; end if;

  cost := case when mx >= pp__setting_int('ai_large_marks', 5) then pp__setting_int('ai_cost_large', 2)
               else pp__setting_int('ai_cost_small', 1) end;
  insert into pp_ai_checks(id, user_id, past_question_id, answer_text, had_photo, credits, marks_max)
  values (cid, p_user, p_pq, left(p_answer, 8000), coalesce(p_photo, false), cost, mx);
  if cost > 0 then
    perform pp__credit(p_user, -cost, 'ai_check', cid::text, 'AI marking check');
  end if;
  return jsonb_build_object('check_id', cid, 'cost', cost, 'marks_max', mx,
                            'model', pp__setting('ai_model') #>> '{}', 'effort', pp__setting('ai_effort') #>> '{}');
end $$;

create or replace function public.srv_ai_finish(p_id uuid, p_ok boolean, p_result jsonb, p_marks numeric,
                                                p_model text, p_in int, p_out int, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_ai_checks; bal int;
begin
  select * into c from pp_ai_checks where id = p_id for update;
  if c.id is null or c.status <> 'pending' then raise exception 'check not pending'; end if;
  if p_ok then
    update pp_ai_checks set status = 'done', result = p_result, marks_awarded = least(greatest(coalesce(p_marks, 0), 0), c.marks_max),
           model = p_model, input_tokens = p_in, output_tokens = p_out, finished_at = now() where id = p_id;
  else
    update pp_ai_checks set status = 'failed', model = p_model, input_tokens = p_in, output_tokens = p_out,
           error = left(p_error, 500), finished_at = now() where id = p_id;
    if c.credits > 0 then perform pp__credit(c.user_id, c.credits, 'refund', p_id::text, 'Refund: AI check failed'); end if;
  end if;
  select balance into bal from pp_wallets where user_id = c.user_id;
  return jsonb_build_object('credits', coalesce(bal, 0));
end $$;

-- Stripe: customer id per user
create or replace function public.srv_billing_customer(p_user uuid, p_customer text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if p_customer is not null then
    insert into pp_billing(user_id, stripe_customer_id) values (p_user, p_customer)
    on conflict (user_id) do update set stripe_customer_id = excluded.stripe_customer_id, updated_at = now();
    return p_customer;
  end if;
  select stripe_customer_id into v from pp_billing where user_id = p_user;
  return v;
end $$;

create or replace function public.srv_user_for_customer(p_customer text)
returns uuid language sql stable security definer set search_path = public as $$
  select user_id from pp_billing where stripe_customer_id = p_customer
$$;

-- Stripe: record a paid checkout or invoice and add its credits (idempotent on p_ref)
create or replace function public.srv_record_payment(p_user uuid, p_ref text, p_kind text, p_plan text, p_credits int,
                                                     p_amount int, p_currency text, p_subscription text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare bal int; pid bigint;
begin
  if p_user is null or p_credits is null or p_credits <= 0 then raise exception 'bad payment record'; end if;
  insert into pp_payments(user_id, stripe_ref, stripe_subscription_id, plan_id, kind, amount_cents, currency, credits)
  values (p_user, p_ref, p_subscription, p_plan, p_kind, p_amount, p_currency, p_credits)
  on conflict (stripe_ref) do nothing returning id into pid;
  if pid is null then return jsonb_build_object('duplicate', true); end if;
  bal := pp__credit(p_user, p_credits, case p_kind when 'subscription' then 'subscription' else 'purchase' end,
                    'stripe:' || p_ref, case p_kind when 'subscription' then 'Monthly plan credits' else 'Credit pack' end);
  return jsonb_build_object('credits', bal);
end $$;

create or replace function public.srv_upsert_subscription(p_user uuid, p_sub text, p_plan text, p_status text,
                                                          p_period_end timestamptz, p_cancel boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into pp_subscriptions(user_id, stripe_subscription_id, plan_id, status, current_period_end, cancel_at_period_end, updated_at)
  values (p_user, p_sub, p_plan, p_status, p_period_end, coalesce(p_cancel, false), now())
  on conflict (user_id) do update set stripe_subscription_id = excluded.stripe_subscription_id,
    plan_id = coalesce(excluded.plan_id, pp_subscriptions.plan_id), status = excluded.status,
    current_period_end = coalesce(excluded.current_period_end, pp_subscriptions.current_period_end),
    cancel_at_period_end = excluded.cancel_at_period_end, updated_at = now();
end $$;

create or replace function public.srv_stripe_event_seen(p_id text, p_type text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v text;
begin
  insert into pp_stripe_events(id, type) values (p_id, p_type) on conflict do nothing returning id into v;
  return v is null;
end $$;

create or replace function public.srv_forget_stripe_event(p_id text)
returns void language sql security definer set search_path = public as $$
  delete from pp_stripe_events where id = p_id
$$;

do $$
declare f text;
begin
  foreach f in array array['srv_get_secret(text)', 'srv_is_admin(uuid)', 'srv_setting(text)',
    'srv_ai_begin(uuid,int,text,boolean)', 'srv_ai_finish(uuid,boolean,jsonb,numeric,text,int,int,text)',
    'srv_billing_customer(uuid,text)', 'srv_user_for_customer(text)',
    'srv_record_payment(uuid,text,text,text,int,int,text,text)',
    'srv_upsert_subscription(uuid,text,text,text,timestamptz,boolean)', 'srv_stripe_event_seen(text,text)',
    'srv_forget_stripe_event(text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
