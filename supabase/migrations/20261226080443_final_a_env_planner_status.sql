-- Applied to live as one migration (20261226080443) on 26 Dec: env_safe_proof_cleanup, I01 planner, L01 system status.
-- The nightly proof clean-up called the live server by a fixed address, so a test copy of this database would have
-- called the live one. The address now comes from the api_url setting; with no setting it makes no call.
create or replace function public.pp__teacher_proof_nightly()
returns void language plpgsql security definer set search_path = public as $$
declare u text;
begin
  perform srv_teacher_proof_expire();
  select value #>> '{}' into u from pp_settings where key = 'api_url';
  if u ~ '^https://[a-z0-9]{20}\.supabase\.co$' and to_regnamespace('net') is not null then
    execute format($q$select net.http_post(url := %L, body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb)$q$,
                   u || '/functions/v1/proof-cleanup');
  end if;
end $$;
revoke execute on function public.pp__teacher_proof_nightly() from public, anon, authenticated;

-- Only the live database holds the full question bank, so only it gets the live address here.
insert into public.pp_settings(key, value, is_public)
select 'api_url', '"https://huhzbqlixhhvonslybpn.supabase.co"'::jsonb, false
where (select count(*) from public.qb_question_content) > 1000
on conflict (key) do nothing;
-- I01: Admin planner on real data. Fee and net per payment, exact cost per AI call, one roll-up row a day,
-- Supabase usage figures (from the management API through the plan-usage function, or typed in), saved
-- scenarios pinned to campaigns, and warnings for the main Admin page. Spec: caiecracker-design/screens/09-admin-planner-plan.md.

-- 1. Settings (admin only).
insert into public.pp_settings(key, value, is_public) values
  ('payment_fees', '{"stripe": {"pct": 3.15, "fx_pct": 2, "sub_pct": 0.7, "fixed_cents": 25}, "safepay": {"pct": 2.9, "fixed_minor": 3000}}', false),
  ('planner_limits', '{"db_mb": 500, "storage_mb": 1024, "mau": 50000, "arena_peak": 200, "egress_gb": 5, "edge_calls": 500000, "realtime_msgs": 2000000, "realtime_peak": 200}', false),
  ('planner_costs', '{"supabase_usd": 0, "domain_usd": 1, "email_usd": 0, "other_usd": 0}', false)
on conflict (key) do nothing;

-- 2. Fee and net per payment, estimated from the fee rates above (Stripe's own fee can differ a little).
alter table public.pp_payments add column if not exists provider text;
alter table public.pp_payments add column if not exists fee_cents int;
alter table public.pp_payments add column if not exists net_cents int;

create or replace function public.pp__payment_fee(p pp_payments)
returns int language sql stable security definer set search_path = public as $$
  select case
    when coalesce(p.amount_cents, 0) <= 0 then 0
    when p.stripe_ref like 'safepay:%' then
      round(p.amount_cents * coalesce((pp__setting('payment_fees')#>>'{safepay,pct}')::numeric, 2.9) / 100
            + coalesce((pp__setting('payment_fees')#>>'{safepay,fixed_minor}')::numeric, 3000))::int
    else
      round(p.amount_cents * (coalesce((pp__setting('payment_fees')#>>'{stripe,pct}')::numeric, 3.15)
                              + coalesce((pp__setting('payment_fees')#>>'{stripe,fx_pct}')::numeric, 2)
                              + case when p.kind = 'subscription' then coalesce((pp__setting('payment_fees')#>>'{stripe,sub_pct}')::numeric, 0.7) else 0 end) / 100
            + coalesce((pp__setting('payment_fees')#>>'{stripe,fixed_cents}')::numeric, 25))::int
  end
$$;
revoke execute on function public.pp__payment_fee(pp_payments) from public, anon, authenticated;

create or replace function public.pp__payment_fee_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.provider := case when new.stripe_ref like 'safepay:%' then 'safepay' when new.kind = 'test' then 'test' else 'stripe' end;
  if new.fee_cents is null then new.fee_cents := least(pp__payment_fee(new), greatest(coalesce(new.amount_cents, 0), 0)); end if;
  new.net_cents := greatest(coalesce(new.amount_cents, 0) - coalesce(new.fee_cents, 0), 0);
  return new;
end $$;
revoke execute on function public.pp__payment_fee_trigger() from public, anon, authenticated;
drop trigger if exists pp_payments_fee on public.pp_payments;
create trigger pp_payments_fee before insert on public.pp_payments for each row execute function public.pp__payment_fee_trigger();

update public.pp_payments p set provider = case when stripe_ref like 'safepay:%' then 'safepay' when kind = 'test' then 'test' else 'stripe' end,
  fee_cents = least(pp__payment_fee(p), greatest(coalesce(amount_cents, 0), 0))
where provider is null;
update public.pp_payments set net_cents = greatest(coalesce(amount_cents, 0) - coalesce(fee_cents, 0), 0) where net_cents is null;

-- 3. Exact cost per AI call, from OpenRouter's usage reply (the ai-mark function sends it after each call).
alter table public.pp_ai_checks add column if not exists cost_usd numeric(10, 6);
alter table public.pp_ai_help_log add column if not exists cost_usd numeric(10, 6);

create or replace function public.srv_ai_cost(p_kind text, p_id uuid, p_cost numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_cost is null or p_cost < 0 or p_cost > 5 then return; end if;
  if p_kind = 'check' then update pp_ai_checks set cost_usd = coalesce(cost_usd, 0) + p_cost where id = p_id;
  elsif p_kind = 'help' then update pp_ai_help_log set cost_usd = coalesce(cost_usd, 0) + p_cost where id = p_id;
  end if;
end $$;
revoke execute on function public.srv_ai_cost(text, uuid, numeric) from public, anon, authenticated;
grant execute on function public.srv_ai_cost(text, uuid, numeric) to service_role;

-- 4. One row a day (Pakistan days). The planner reads these small rows, never the big tables.
create table if not exists public.pp_plan_daily (
  day date primary key,
  db_bytes bigint, storage_bytes bigint,                    -- sizes are only known for days the job ran
  signups int not null default 0, active int not null default 0, active_7 int not null default 0, active_30 int not null default 0,
  arena_peak int not null default 0,
  ai_checks int not null default 0, ai_cost_usd numeric(12, 6) not null default 0, ai_tokens bigint not null default 0,
  help_calls int not null default 0, help_cost_usd numeric(12, 6) not null default 0,
  payments int not null default 0, payers_new int not null default 0,
  usd_in_cents int not null default 0, usd_fee_cents int not null default 0,
  pkr_in_paisa bigint not null default 0, pkr_fee_paisa bigint not null default 0,
  refunds int not null default 0,
  credits_free int not null default 0, credits_bought int not null default 0, credits_spent int not null default 0,
  scan_parts int not null default 0,
  -- from Supabase (plan-usage function with the access token, or typed in from the usage page)
  egress_bytes bigint, edge_calls int, realtime_msgs bigint, realtime_peak int, api_requests bigint,
  usage_source text check (usage_source is null or usage_source in ('api', 'typed')),
  usage_at timestamptz,
  rolled_at timestamptz not null default now()
);
alter table public.pp_plan_daily enable row level security;
revoke all on public.pp_plan_daily from anon, authenticated;

create or replace function public.pp__plan_rollup(p_day date)
returns void language plpgsql security definer set search_path = public as $$
declare t0 timestamptz := (p_day::timestamp at time zone 'Asia/Karachi'); t1 timestamptz := t0 + interval '1 day';
        today boolean := p_day = (now() at time zone 'Asia/Karachi')::date; db bigint; st bigint;
begin
  if today or p_day = (now() at time zone 'Asia/Karachi')::date - 1 then
    db := pg_database_size(current_database());
    begin execute 'select coalesce(sum((metadata->>''size'')::bigint), 0) from storage.objects' into st; exception when others then st := null; end;
  end if;
  insert into pp_plan_daily as d (day, db_bytes, storage_bytes, signups, active, active_7, active_30, arena_peak, ai_checks, ai_cost_usd, ai_tokens,
                                   help_calls, help_cost_usd, payments, payers_new, usd_in_cents, usd_fee_cents, pkr_in_paisa, pkr_fee_paisa,
                                   refunds, credits_free, credits_bought, credits_spent, scan_parts, rolled_at)
  select p_day, db, st,
    (select count(*) from auth.users u where u.created_at >= t0 and u.created_at < t1
       and not exists (select 1 from pp_profiles p where p.user_id = u.id and coalesce(p.is_bot, false))),
    (select count(distinct s.user_id) from pp_sessions s join pp_profiles p on p.user_id = s.user_id where s.finished_at >= t0 and s.finished_at < t1 and not coalesce(p.is_bot, false)),
    (select count(distinct s.user_id) from pp_sessions s join pp_profiles p on p.user_id = s.user_id where s.finished_at >= t1 - interval '7 days' and s.finished_at < t1 and not coalesce(p.is_bot, false)),
    (select count(distinct s.user_id) from pp_sessions s join pp_profiles p on p.user_id = s.user_id where s.finished_at >= t1 - interval '30 days' and s.finished_at < t1 and not coalesce(p.is_bot, false)),
    coalesce((select peak from pp_arena_peaks where day = p_day), 0),
    (select count(*) from pp_ai_checks where created_at >= t0 and created_at < t1),
    (select coalesce(sum(cost_usd), 0) from pp_ai_checks where created_at >= t0 and created_at < t1),
    (select coalesce(sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)), 0) from pp_ai_checks where created_at >= t0 and created_at < t1),
    (select count(*) from pp_ai_help_log where created_at >= t0 and created_at < t1 and status <> 'cached'),
    (select coalesce(sum(cost_usd), 0) from pp_ai_help_log where created_at >= t0 and created_at < t1),
    (select count(*) from pp_payments where created_at >= t0 and created_at < t1 and status = 'paid' and coalesce(amount_cents, 0) > 0),
    (select count(*) from pp_payments p where p.created_at >= t0 and p.created_at < t1 and p.status = 'paid' and coalesce(p.amount_cents, 0) > 0
       and not exists (select 1 from pp_payments q where q.user_id = p.user_id and q.id < p.id and coalesce(q.amount_cents, 0) > 0)),
    (select coalesce(sum(amount_cents), 0) from pp_payments where created_at >= t0 and created_at < t1 and status = 'paid' and lower(coalesce(currency, 'usd')) = 'usd'),
    (select coalesce(sum(fee_cents), 0) from pp_payments where created_at >= t0 and created_at < t1 and status = 'paid' and lower(coalesce(currency, 'usd')) = 'usd'),
    (select coalesce(sum(amount_cents), 0) from pp_payments where created_at >= t0 and created_at < t1 and status = 'paid' and lower(currency) = 'pkr'),
    (select coalesce(sum(fee_cents), 0) from pp_payments where created_at >= t0 and created_at < t1 and status = 'paid' and lower(currency) = 'pkr'),
    (select count(*) from pp_credit_ledger where created_at >= t0 and created_at < t1 and kind = 'reversal'),
    (select coalesce(sum(delta), 0) from pp_credit_ledger where created_at >= t0 and created_at < t1 and delta > 0 and kind in ('signup', 'reward', 'bonus', 'admin', 'voucher', 'teacher')),
    (select coalesce(sum(delta), 0) from pp_credit_ledger where created_at >= t0 and created_at < t1 and delta > 0 and kind in ('purchase', 'subscription')),
    (select coalesce(-sum(delta), 0) from pp_credit_ledger where created_at >= t0 and created_at < t1 and delta < 0 and kind not in ('reversal', 'refund')),
    (select coalesce(sum(parts), 0) from pp_scan_usage where day = p_day),
    now()
  on conflict (day) do update set
    db_bytes = coalesce(excluded.db_bytes, d.db_bytes), storage_bytes = coalesce(excluded.storage_bytes, d.storage_bytes),
    signups = excluded.signups, active = excluded.active, active_7 = excluded.active_7, active_30 = excluded.active_30,
    arena_peak = excluded.arena_peak, ai_checks = excluded.ai_checks, ai_cost_usd = excluded.ai_cost_usd, ai_tokens = excluded.ai_tokens,
    help_calls = excluded.help_calls, help_cost_usd = excluded.help_cost_usd, payments = excluded.payments, payers_new = excluded.payers_new,
    usd_in_cents = excluded.usd_in_cents, usd_fee_cents = excluded.usd_fee_cents, pkr_in_paisa = excluded.pkr_in_paisa, pkr_fee_paisa = excluded.pkr_fee_paisa,
    refunds = excluded.refunds, credits_free = excluded.credits_free, credits_bought = excluded.credits_bought, credits_spent = excluded.credits_spent,
    scan_parts = excluded.scan_parts, rolled_at = now();
end $$;
revoke execute on function public.pp__plan_rollup(date) from public, anon, authenticated;

-- Nightly: yesterday (final) and today (so far), then ask the plan-usage function for Supabase's own figures.
create or replace function public.pp__plan_nightly()
returns void language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Karachi')::date;
begin
  perform pp__plan_rollup(d - 1);
  perform pp__plan_rollup(d);
  delete from pp_plan_daily where day < d - 800;
  if to_regnamespace('net') is not null then
    execute $q$select net.http_post(url := 'https://huhzbqlixhhvonslybpn.supabase.co/functions/v1/plan-usage',
                                    body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb)$q$;
  end if;
end $$;
revoke execute on function public.pp__plan_nightly() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pp-plan-nightly') then perform cron.unschedule('pp-plan-nightly'); end if;
    perform cron.schedule('pp-plan-nightly', '15 19 * * *', 'select public.pp__plan_nightly()');  -- 00:15 PKT
  end if;
exception when others then null;
end $$;

-- Backfill the last 60 days once (sizes only for today and yesterday).
do $$ declare d date; begin
  for d in select generate_series((now() at time zone 'Asia/Karachi')::date - 60, (now() at time zone 'Asia/Karachi')::date, interval '1 day')::date loop
    perform pp__plan_rollup(d);
  end loop;
end $$;

-- 5. Supabase's own figures. The plan-usage function (service role) saves what the management API returned;
-- an admin can type them in from the usage page instead. Typed figures are never overwritten by the API.
create or replace function public.srv_plan_usage(p_day date, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_day is null or p_day < current_date - 40 or p_day > current_date + 1 or jsonb_typeof(p) <> 'object' then return; end if;
  insert into pp_plan_daily(day) values (p_day) on conflict (day) do nothing;
  update pp_plan_daily set
    egress_bytes = coalesce(least(greatest((p->>'egress_bytes')::bigint, 0), 10e12)::bigint, egress_bytes),
    edge_calls = coalesce(least(greatest((p->>'edge_calls')::bigint, 0), 1e9)::int, edge_calls),
    realtime_msgs = coalesce(least(greatest((p->>'realtime_msgs')::bigint, 0), 1e12)::bigint, realtime_msgs),
    realtime_peak = coalesce(least(greatest((p->>'realtime_peak')::bigint, 0), 1e6)::int, realtime_peak),
    api_requests = coalesce(least(greatest((p->>'api_requests')::bigint, 0), 1e12)::bigint, api_requests),
    usage_source = 'api', usage_at = now()
  where day = p_day and coalesce(usage_source, 'api') = 'api';
end $$;
revoke execute on function public.srv_plan_usage(date, jsonb) from public, anon, authenticated;
grant execute on function public.srv_plan_usage(date, jsonb) to service_role;

-- 6. Saved scenarios: a name, the slider values, and optionally the campaign it belongs to.
create table if not exists public.pp_plan_scenarios (
  id bigint generated always as identity primary key,
  name text not null check (char_length(btrim(name)) between 2 and 60),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object' and length(inputs::text) <= 4000),
  campaign_id bigint references public.pp_mk_campaigns on delete set null,
  note text check (note is null or char_length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.pp_plan_scenarios enable row level security;
revoke all on public.pp_plan_scenarios from anon, authenticated;

-- 7. Warnings for the main Admin page: limits close or due to run out (straight line over the last 14 days).
create or replace function public.pp__plan_warnings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lim jsonb := coalesce(pp__setting('planner_limits'), '{}'); out jsonb := '[]'; r record; d date := (now() at time zone 'Asia/Karachi')::date;
        ai_cap int := pp__setting_int('ai_daily_global_limit', 500); ai_today int; m record;
begin
  for r in
    select * from (values
      ('db', 'Database', (lim->>'db_mb')::numeric * 1048576, 'db_bytes'),
      ('storage', 'File storage', (lim->>'storage_mb')::numeric * 1048576, 'storage_bytes'),
      ('egress', 'Traffic this month', (lim->>'egress_gb')::numeric * 1073741824, 'egress_month'),
      ('edge', 'Edge function calls this month', (lim->>'edge_calls')::numeric, 'edge_month'),
      ('mau', 'Signed-in students this month', (lim->>'mau')::numeric, 'active_30')
    ) v(key, label, cap, col)
  loop
    continue when r.cap is null or r.cap <= 0;
    select
      case r.col
        when 'db_bytes' then (select db_bytes from pp_plan_daily where db_bytes is not null order by day desc limit 1)
        when 'storage_bytes' then (select storage_bytes from pp_plan_daily where storage_bytes is not null order by day desc limit 1)
        when 'egress_month' then (select sum(egress_bytes) from pp_plan_daily where day >= date_trunc('month', d) and egress_bytes is not null)
        when 'edge_month' then (select sum(edge_calls) from pp_plan_daily where day >= date_trunc('month', d) and edge_calls is not null)
        when 'active_30' then (select active_30 from pp_plan_daily order by day desc limit 1)
      end::numeric as used,
      case r.col
        when 'db_bytes' then (select regr_slope(db_bytes, extract(epoch from day) / 86400) from pp_plan_daily where day > d - 14 and db_bytes is not null)
        when 'storage_bytes' then (select regr_slope(storage_bytes, extract(epoch from day) / 86400) from pp_plan_daily where day > d - 14 and storage_bytes is not null)
        else null
      end::numeric as per_day
    into m;
    continue when m.used is null;
    if m.used >= 0.8 * r.cap or (m.per_day > 0 and (r.cap - m.used) / m.per_day < 45) then
      out := out || jsonb_build_object('key', r.key, 'label', r.label, 'used', m.used, 'limit', r.cap,
        'level', case when m.used >= 0.95 * r.cap then 'red' else 'amber' end,
        'full_on', case when m.per_day > 0 and m.used < r.cap then d + ceil((r.cap - m.used) / m.per_day)::int end,
        'text', r.label || ' is at ' || round(100 * m.used / r.cap) || '% of the free plan'
                || case when m.per_day > 0 and m.used < r.cap then ', full around ' || to_char(d + ceil((r.cap - m.used) / m.per_day)::int, 'DD Mon') else '' end
                || '. Supabase Pro ($25 a month) raises it.');
    end if;
  end loop;
  select count(*) into ai_today from pp_ai_checks where created_at > now() - interval '1 day';
  if ai_cap > 0 and ai_today >= 0.8 * ai_cap then
    out := out || jsonb_build_object('key', 'ai', 'label', 'AI checks', 'used', ai_today, 'limit', ai_cap,
      'level', case when ai_today >= ai_cap then 'red' else 'amber' end,
      'text', 'AI checks in the last 24 hours: ' || ai_today || ' of the ' || ai_cap || ' a day you set. Students see "busy, try later" at the limit.');
  end if;
  if not exists (select 1 from pp_plan_daily where day >= d - 3 and usage_source is not null) then
    out := out || jsonb_build_object('key', 'usage_missing', 'label', 'Supabase figures', 'level', 'info',
      'text', 'Traffic and edge calls are missing for the last few days. Add the Supabase token, or type them in on Admin › Planner.');
  end if;
  return out;
end $$;
revoke execute on function public.pp__plan_warnings() from public, anon, authenticated;

create or replace function public.admin_warnings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return pp__plan_warnings();
end $$;
revoke execute on function public.admin_warnings() from public, anon;
grant execute on function public.admin_warnings() to authenticated;

-- 8. Admin.
create or replace function public.admin_planner(p_days int default 400)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n int := least(greatest(coalesce(p_days, 400), 7), 800);
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(to_jsonb(x) - 'rolled_at' order by x.day) from (select * from pp_plan_daily order by day desc limit n) x), '[]'),
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}') from pp_settings where key in
      ('planner_limits', 'planner_costs', 'payment_fees', 'usd_pkr_rate', 'ai_daily_global_limit', 'reward_monthly_cap', 'signup_credits')),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'credits', credits, 'price_cents', price_cents, 'currency', currency, 'active', active))
                       from pp_plans), '[]'),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'starts_on', starts_on, 'ends_on', ends_on, 'active', active) order by starts_on)
                           from pp_mk_campaigns), '[]'),
    'scenarios', coalesce((select jsonb_agg(to_jsonb(s) order by s.updated_at desc) from pp_plan_scenarios s), '[]'),
    'warnings', pp__plan_warnings(),
    'token_set', exists (select 1 from pp_plan_daily where usage_source = 'api'));
end $$;
revoke execute on function public.admin_planner(int) from public, anon;
grant execute on function public.admin_planner(int) to authenticated;

create or replace function public.admin_plan_refresh()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  perform pp__plan_rollup((now() at time zone 'Asia/Karachi')::date);
  return admin_planner(400);
end $$;
revoke execute on function public.admin_plan_refresh() from public, anon;
grant execute on function public.admin_plan_refresh() to authenticated;

create or replace function public.admin_plan_usage(p_day date, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if p_day is null or p_day > (now() at time zone 'Asia/Karachi')::date or p_day < current_date - 400 then raise exception 'Pick a day in the last 400 days'; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  insert into pp_plan_daily(day) values (p_day) on conflict (day) do nothing;
  update pp_plan_daily set
    egress_bytes = case when p ? 'egress_gb' then round(least(greatest((p->>'egress_gb')::numeric, 0), 10000) * 1073741824)::bigint else egress_bytes end,
    edge_calls = case when p ? 'edge_calls' then least(greatest((p->>'edge_calls')::bigint, 0), 1e9)::int else edge_calls end,
    realtime_msgs = case when p ? 'realtime_msgs' then least(greatest((p->>'realtime_msgs')::bigint, 0), 1e12)::bigint else realtime_msgs end,
    realtime_peak = case when p ? 'realtime_peak' then least(greatest((p->>'realtime_peak')::bigint, 0), 1e6)::int else realtime_peak end,
    usage_source = 'typed', usage_at = now()
  where day = p_day;
  return admin_planner(400);
exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'Use plain numbers';
end $$;
revoke execute on function public.admin_plan_usage(date, jsonb) from public, anon;
grant execute on function public.admin_plan_usage(date, jsonb) to authenticated;

create or replace function public.admin_plan_save_scenario(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); sid bigint := nullif(p->>'id', '')::bigint; camp bigint := nullif(p->>'campaign_id', '')::bigint;
begin
  if camp is not null and not exists (select 1 from pp_mk_campaigns where id = camp) then raise exception 'That campaign does not exist'; end if;
  if sid is null then
    if (select count(*) from pp_plan_scenarios) >= 200 then raise exception 'You have 200 scenarios; delete some first'; end if;
    insert into pp_plan_scenarios(name, inputs, campaign_id, note, created_by)
    values (btrim(p->>'name'), coalesce(p->'inputs', '{}'), camp, nullif(btrim(p->>'note'), ''), uid);
  else
    update pp_plan_scenarios set name = btrim(p->>'name'), inputs = coalesce(p->'inputs', inputs), campaign_id = camp,
      note = nullif(btrim(p->>'note'), ''), updated_at = now() where id = sid;
    if not found then raise exception 'No such scenario'; end if;
  end if;
  return admin_planner(400);
exception when check_violation then raise exception 'Name it in 2 to 60 letters; keep the inputs small';
end $$;
revoke execute on function public.admin_plan_save_scenario(jsonb) from public, anon;
grant execute on function public.admin_plan_save_scenario(jsonb) to authenticated;

create or replace function public.admin_plan_delete_scenario(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_plan_scenarios where id = p_id;
  return admin_planner(400);
end $$;
revoke execute on function public.admin_plan_delete_scenario(bigint) from public, anon;
grant execute on function public.admin_plan_delete_scenario(bigint) to authenticated;

create or replace function public.admin_plan_set_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); k text; v jsonb;
begin
  if p_key not in ('planner_limits', 'planner_costs', 'payment_fees') or jsonb_typeof(p_value) <> 'object' then raise exception 'Unknown setting'; end if;
  -- Every leaf must be a number from 0 to 100 million (fees nest one level).
  for k, v in select * from jsonb_each(p_value) loop
    if jsonb_typeof(v) = 'object' and p_key = 'payment_fees' then
      if exists (select 1 from jsonb_each(v) e where jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}')::numeric not between 0 and 100000000) then raise exception 'Use numbers only'; end if;
    elsif jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 0 and 100000000 then raise exception 'Use numbers only';
    end if;
  end loop;
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values (p_key, p_value, false, now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_planner(400);
end $$;
revoke execute on function public.admin_plan_set_setting(text, jsonb) from public, anon;
grant execute on function public.admin_plan_set_setting(text, jsonb) to authenticated;
-- L01: Admin › System, a live status map (Sachal, 26 Dec: "Add architecture diagram tonadminoanel to track uptime or issues").
-- The status-check function looks at each part every 10 minutes and when an admin opens the page. Raw checks are kept
-- 3 days; older ones live on as one row per service per day, so the tables stay tiny on the free plan.
-- No addresses or keys go to the browser: admin_status returns names, states and timings only.

insert into public.pp_settings(key, value, is_public) values
  ('status_targets', '{"main_url": "https://mehrsachal.github.io/CAIEcracker/", "app_url": "", "staging_url": "", "safepay": "sandbox"}', false)
on conflict (key) do nothing;

create table if not exists public.pp_status_checks (
  id bigint generated always as identity primary key,
  service text not null check (service ~ '^[a-z_]{2,20}$'),
  level text not null check (level in ('ok', 'slow', 'down', 'not_set')),
  ms int, code int,
  live boolean not null default false,
  checked_at timestamptz not null default now()
);
create index if not exists pp_status_checks_at on public.pp_status_checks (service, checked_at desc);
create table if not exists public.pp_status_daily (
  day date not null, service text not null,
  checks int not null default 0, ok_checks int not null default 0, ms_sum bigint not null default 0,
  primary key (day, service)
);
create table if not exists public.pp_status_issues (
  id bigint generated always as identity primary key,
  service text not null,
  level text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  detail text
);
alter table public.pp_status_checks enable row level security;
alter table public.pp_status_daily enable row level security;
alter table public.pp_status_issues enable row level security;
revoke all on public.pp_status_checks, public.pp_status_daily, public.pp_status_issues from anon, authenticated;

-- Addresses for the checker (service role only; the browser never sees them).
create or replace function public.srv_status_targets()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(pp__setting('status_targets'), '{}'::jsonb)
$$;
revoke execute on function public.srv_status_targets() from public, anon, authenticated;
grant execute on function public.srv_status_targets() to service_role;

-- Saves one round of checks. A scheduled round within 8 minutes of the last is ignored, so calling the
-- function's address over and over can't fill the tables. An admin's live check always saves.
create or replace function public.srv_status_save(p jsonb, p_live boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare e jsonb; lvl text; svc text; ms int; d date := (now() at time zone 'Asia/Karachi')::date;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 20 then return false; end if;
  if not p_live and exists (select 1 from pp_status_checks where not live and checked_at > now() - interval '8 minutes') then return false; end if;
  for e in select * from jsonb_array_elements(p) loop
    svc := e->>'service'; lvl := e->>'level';
    continue when svc !~ '^[a-z_]{2,20}$' or lvl not in ('ok', 'slow', 'down', 'not_set');
    ms := least(greatest(coalesce((e->>'ms')::int, 0), 0), 60000);
    insert into pp_status_checks(service, level, ms, code, live) values (svc, lvl, ms, nullif(e->>'code', '')::int, p_live);
    if lvl <> 'not_set' then
      insert into pp_status_daily as x (day, service, checks, ok_checks, ms_sum) values (d, svc, 1, (lvl <> 'down')::int, ms)
      on conflict (day, service) do update set checks = x.checks + 1, ok_checks = x.ok_checks + (lvl <> 'down')::int, ms_sum = x.ms_sum + ms;
    end if;
    if lvl = 'down' and not exists (select 1 from pp_status_issues where service = svc and ended_at is null) then
      insert into pp_status_issues(service, level, detail) values (svc, lvl, left(e->>'detail', 120));
    elsif lvl in ('ok', 'slow') then
      update pp_status_issues set ended_at = now() where service = svc and ended_at is null;
    end if;
  end loop;
  delete from pp_status_checks where checked_at < now() - interval '3 days';
  delete from pp_status_daily where day < d - 120;
  delete from pp_status_issues where started_at < now() - interval '120 days';
  return true;
end $$;
revoke execute on function public.srv_status_save(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.srv_status_save(jsonb, boolean) to service_role;

-- The map: last state of each part, uptime over 24 hours, 7 and 30 days, response time and the issue log.
-- A part whose last check is over 25 minutes old reads "unknown": the checker itself lives in Supabase.
create or replace function public.admin_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Karachi')::date;
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'now', now(),
    'services', coalesce((select jsonb_object_agg(s.service, jsonb_build_object(
        'level', case when l.checked_at < now() - interval '25 minutes' and l.level <> 'not_set' then 'unknown' else l.level end,
        'checked_at', l.checked_at, 'ms', l.ms,
        'up_24h', (select round(100.0 * count(*) filter (where c.level <> 'down') / nullif(count(*), 0), 1) from pp_status_checks c
                   where c.service = s.service and c.checked_at > now() - interval '24 hours' and c.level <> 'not_set'),
        'ms_24h', (select round(avg(c.ms)) from pp_status_checks c where c.service = s.service and c.checked_at > now() - interval '24 hours' and c.level <> 'down' and c.level <> 'not_set'),
        'up_7d', (select round(100.0 * sum(ok_checks) / nullif(sum(checks), 0), 1) from pp_status_daily x where x.service = s.service and x.day > d - 7),
        'up_30d', (select round(100.0 * sum(ok_checks) / nullif(sum(checks), 0), 1) from pp_status_daily x where x.service = s.service and x.day > d - 30),
        'last_issue', (select jsonb_build_object('started_at', i.started_at, 'ended_at', i.ended_at) from pp_status_issues i where i.service = s.service order by i.started_at desc limit 1)))
      from (select distinct service from pp_status_checks) s
      join lateral (select * from pp_status_checks c where c.service = s.service order by c.checked_at desc limit 1) l on true), '{}'::jsonb),
    'issues', coalesce((select jsonb_agg(jsonb_build_object('service', i.service, 'started_at', i.started_at, 'ended_at', i.ended_at, 'detail', i.detail) order by i.started_at desc)
      from (select * from pp_status_issues order by started_at desc limit 20) i), '[]'::jsonb),
    'last_round', (select max(checked_at) from pp_status_checks where not live));
end $$;
revoke execute on function public.admin_status() from public, anon;
grant execute on function public.admin_status() to authenticated;

-- Every 10 minutes the database asks the status-check function to look at every part.
create or replace function public.pp__status_tick()
returns void language plpgsql security definer set search_path = public as $$
begin
  if to_regnamespace('net') is not null then
    execute $q$select net.http_post(url := 'https://huhzbqlixhhvonslybpn.supabase.co/functions/v1/status-check',
                                    body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb)$q$;
  end if;
end $$;
revoke execute on function public.pp__status_tick() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pp-status-tick') then perform cron.unschedule('pp-status-tick'); end if;
    perform cron.schedule('pp-status-tick', '*/10 * * * *', 'select public.pp__status_tick()');
  end if;
exception when others then null;
end $$;
