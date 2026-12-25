-- Safepay for students in Pakistan (rupee packs), beside Stripe for everyone else.
-- A Safepay order is credited only after the server confirms the payment with Safepay itself.

alter table public.pp_plans add column if not exists provider text not null default 'stripe';
do $$ begin
  alter table public.pp_plans add constraint pp_plans_provider_ck check (provider in ('stripe', 'safepay'));
exception when duplicate_object then null; end $$;

create table if not exists public.pp_safepay_orders (
  tracker text primary key check (tracker ~ '^[A-Za-z0-9_-]{6,80}$'),
  user_id uuid not null references auth.users on delete cascade,
  plan_id text not null references public.pp_plans(id),
  amount_paisa int not null,
  currency text not null default 'pkr',
  credits int not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists pp_safepay_orders_user on public.pp_safepay_orders(user_id, created_at desc);
alter table public.pp_safepay_orders enable row level security;
revoke all on public.pp_safepay_orders from anon, authenticated;

insert into pp_settings(key, value) values ('safepay_env', '"sandbox"'::jsonb) on conflict (key) do nothing;

create or replace function public.admin_set_safepay_env(p_env text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if p_env not in ('sandbox', 'production') then raise exception 'Use sandbox or production'; end if;
  insert into pp_settings(key, value) values ('safepay_env', to_jsonb(p_env)) on conflict (key) do update set value = excluded.value;
  return admin_get_settings();
end $$;

create or replace function public.admin_set_secret(p_name text, p_value text)
returns jsonb language plpgsql security definer set search_path = public, vault as $$
declare uid uuid := pp__require_admin(); vname text; sid uuid; v text := btrim(coalesce(p_value, ''));
begin
  if p_name not in ('openrouter_api_key', 'anthropic_api_key', 'stripe_secret_key', 'stripe_webhook_secret', 'safepay_api_key', 'safepay_secret_key') then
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
  if p_name in ('safepay_api_key', 'safepay_secret_key') and v <> '' and v !~ '^[A-Za-z0-9_-]{16,200}$' then
    raise exception 'That does not look like a Safepay key (letters, numbers, - and _ only)';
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

create or replace function public.app_public_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
         || jsonb_build_object(
              'stripe_ready', exists (select 1 from pp_secret_meta where name = 'stripe_secret_key')
                              and exists (select 1 from pp_secret_meta where name = 'stripe_webhook_secret'),
              'safepay_ready', exists (select 1 from pp_secret_meta where name = 'safepay_api_key')
                              and exists (select 1 from pp_secret_meta where name = 'safepay_secret_key'),
              'ai_ready', exists (select 1 from pp_secret_meta where name = 'openrouter_api_key'))
  from pp_settings where is_public
$$;

-- service-role helpers for the safepay edge function
create or replace function public.srv_safepay_order(p_tracker text, p_user uuid, p_plan text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl record;
begin
  select * into pl from pp_plans where id = p_plan and active and provider = 'safepay';
  if not found then raise exception 'no_plan'; end if;
  insert into pp_safepay_orders(tracker, user_id, plan_id, amount_paisa, currency, credits)
  values (p_tracker, p_user, pl.id, pl.price_cents, pl.currency, pl.credits);
  return jsonb_build_object('ok', true);
end $$;

-- Marks a confirmed order paid and adds its credits once. p_amount is what Safepay reports, in paisa.
create or replace function public.srv_safepay_paid(p_tracker text, p_amount int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; bal int;
begin
  select * into o from pp_safepay_orders where tracker = p_tracker for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_order'); end if;
  if o.status = 'paid' then return jsonb_build_object('ok', true, 'duplicate', true, 'user', o.user_id); end if;
  if p_amount is not null and p_amount < o.amount_paisa then return jsonb_build_object('ok', false, 'reason', 'amount_mismatch'); end if;
  update pp_safepay_orders set status = 'paid', paid_at = now() where tracker = p_tracker;
  insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits)
  values (o.user_id, 'safepay:' || p_tracker, o.plan_id, 'pack', o.amount_paisa, o.currency, o.credits)
  on conflict (stripe_ref) do nothing;
  bal := pp__credit(o.user_id, o.credits, 'purchase', 'safepay:' || p_tracker, 'Credit pack (Safepay)');
  return jsonb_build_object('ok', true, 'credits', bal, 'user', o.user_id);
end $$;

revoke all on function public.srv_safepay_order(text, uuid, text), public.srv_safepay_paid(text, int) from public, anon, authenticated;
grant execute on function public.srv_safepay_order(text, uuid, text), public.srv_safepay_paid(text, int) to service_role;
revoke all on function public.admin_set_safepay_env(text) from public, anon;
grant execute on function public.admin_set_safepay_env(text) to authenticated;
