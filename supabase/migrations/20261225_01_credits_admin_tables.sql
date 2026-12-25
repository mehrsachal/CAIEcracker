-- Round 3: admin role, progress lockdown, credits, settings, secrets, plans, payments, AI checks.

-- ---------- admins ----------
create table if not exists public.pp_admins (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.pp_admins enable row level security;
revoke all on public.pp_admins from anon, authenticated;
insert into public.pp_admins(user_id)
  select id from auth.users where lower(email) = 'mehrsachal@gmail.com'
  on conflict do nothing;

create or replace function public.pp_is_admin(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select p_uid is not null and exists (select 1 from pp_admins where user_id = p_uid)
$$;

-- ---------- progress lockdown ----------
alter table public.pp_profiles add column if not exists timezone text not null default 'Asia/Karachi';

drop policy if exists pp_profiles_own on public.pp_profiles;
drop policy if exists pp_attempts_own on public.pp_attempts;
drop policy if exists pp_sessions_own on public.pp_sessions;
drop policy if exists pp_profiles_read on public.pp_profiles;
drop policy if exists pp_profiles_update on public.pp_profiles;
drop policy if exists pp_attempts_read on public.pp_attempts;
drop policy if exists pp_sessions_read on public.pp_sessions;

create policy pp_profiles_read on public.pp_profiles for select to authenticated using (user_id = auth.uid());
create policy pp_profiles_update on public.pp_profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy pp_attempts_read on public.pp_attempts for select to authenticated using (user_id = auth.uid());
create policy pp_sessions_read on public.pp_sessions for select to authenticated using (user_id = auth.uid());

revoke all on public.pp_profiles, public.pp_attempts, public.pp_sessions from anon;
revoke insert, update, delete, truncate, references, trigger on public.pp_profiles, public.pp_attempts, public.pp_sessions from authenticated;
grant select on public.pp_profiles, public.pp_attempts, public.pp_sessions to authenticated;
grant update (display_name, daily_goal_xp, timezone, updated_at) on public.pp_profiles to authenticated;

alter table public.pp_profiles drop constraint if exists pp_profiles_goal_chk;
alter table public.pp_profiles add constraint pp_profiles_goal_chk check (daily_goal_xp between 5 and 500);
alter table public.pp_profiles drop constraint if exists pp_profiles_name_chk;
alter table public.pp_profiles add constraint pp_profiles_name_chk check (display_name is null or char_length(display_name) <= 40);
alter table public.pp_profiles drop constraint if exists pp_profiles_tz_chk;
alter table public.pp_profiles add constraint pp_profiles_tz_chk check (char_length(timezone) between 1 and 64);

alter table public.pp_attempts add column if not exists marking_method text not null default 'self';
alter table public.pp_attempts add column if not exists ai_check_id uuid;
alter table public.pp_attempts add column if not exists skipped boolean not null default false;

-- questions served to a user; a session can only save attempts for served questions
create table if not exists public.pp_served (
  user_id uuid not null references auth.users on delete cascade,
  past_question_id int not null,
  served_at timestamptz not null default now(),
  primary key (user_id, past_question_id)
);
alter table public.pp_served enable row level security;
revoke all on public.pp_served from anon, authenticated;

-- ---------- settings ----------
create table if not exists public.pp_settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.pp_settings enable row level security;
revoke all on public.pp_settings from anon, authenticated;

insert into public.pp_settings(key, value, is_public) values
  ('ai_enabled', 'true', true),
  ('ai_model', '"claude-opus-5-6"', false),
  ('ai_effort', '"medium"', false),
  ('ai_cost_small', '1', true),
  ('ai_cost_large', '2', true),
  ('ai_large_marks', '5', true),
  ('ai_hourly_limit', '20', false),
  ('signup_credits', '3', true),
  ('reward_monthly_cap', '8', true),
  ('streak_rewards', '{"7": 2, "30": 5, "100": 10}', true),
  ('currency', '"usd"', true),
  ('app_url', '"https://mehrsachal.github.io/CAIEcracker/"', true)
on conflict (key) do nothing;

-- secrets live in Supabase Vault; this table only records whether each is set
create table if not exists public.pp_secret_meta (
  name text primary key,
  last4 text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.pp_secret_meta enable row level security;
revoke all on public.pp_secret_meta from anon, authenticated;

-- ---------- credits ----------
create table if not exists public.pp_wallets (
  user_id uuid primary key references auth.users on delete cascade,
  balance int not null default 0 check (balance >= 0),
  lifetime_purchased int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.pp_wallets enable row level security;
revoke all on public.pp_wallets from anon, authenticated;
grant select on public.pp_wallets to authenticated;
drop policy if exists pp_wallets_read on public.pp_wallets;
create policy pp_wallets_read on public.pp_wallets for select to authenticated using (user_id = auth.uid());

create table if not exists public.pp_credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  delta int not null,
  kind text not null check (kind in ('signup','purchase','subscription','admin','reward','ai_check','refund')),
  source_ref text not null,
  note text,
  actor uuid,
  balance_after int,
  created_at timestamptz not null default now(),
  unique (user_id, kind, source_ref)
);
create index if not exists pp_credit_ledger_user on public.pp_credit_ledger(user_id, created_at desc);
alter table public.pp_credit_ledger enable row level security;
revoke all on public.pp_credit_ledger from anon, authenticated;
grant select on public.pp_credit_ledger to authenticated;
drop policy if exists pp_ledger_read on public.pp_credit_ledger;
create policy pp_ledger_read on public.pp_credit_ledger for select to authenticated using (user_id = auth.uid());

-- ---------- plans, billing ----------
create table if not exists public.pp_plans (
  id text primary key check (id ~ '^[a-z0-9_-]{2,40}$'),
  kind text not null check (kind in ('pack','subscription')),
  name text not null check (char_length(name) between 1 and 60),
  description text check (description is null or char_length(description) <= 200),
  credits int not null check (credits between 1 and 100000),
  price_cents int not null check (price_cents between 50 and 10000000),
  currency text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  stripe_price_id text check (stripe_price_id is null or stripe_price_id ~ '^price_[A-Za-z0-9]+$'),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.pp_plans enable row level security;
revoke all on public.pp_plans from anon, authenticated;
grant select, insert, update, delete on public.pp_plans to authenticated;
drop policy if exists pp_plans_read on public.pp_plans;
drop policy if exists pp_plans_admin_ins on public.pp_plans;
drop policy if exists pp_plans_admin_upd on public.pp_plans;
drop policy if exists pp_plans_admin_del on public.pp_plans;
create policy pp_plans_read on public.pp_plans for select to authenticated using (active or public.pp_is_admin());
create policy pp_plans_admin_ins on public.pp_plans for insert to authenticated with check (public.pp_is_admin());
create policy pp_plans_admin_upd on public.pp_plans for update to authenticated using (public.pp_is_admin()) with check (public.pp_is_admin());
create policy pp_plans_admin_del on public.pp_plans for delete to authenticated using (public.pp_is_admin());

insert into public.pp_plans(id, kind, name, description, credits, price_cents, sort) values
  ('starter', 'pack', 'Starter pack', '10 AI marking checks', 10, 300, 1),
  ('exam-pack', 'pack', 'Exam pack', '50 AI marking checks', 50, 1200, 2),
  ('monthly', 'subscription', 'Monthly plan', '60 credits every month', 60, 800, 3)
on conflict (id) do nothing;

create table if not exists public.pp_billing (
  user_id uuid primary key references auth.users on delete cascade,
  stripe_customer_id text unique,
  updated_at timestamptz not null default now()
);
alter table public.pp_billing enable row level security;
revoke all on public.pp_billing from anon, authenticated;

create table if not exists public.pp_subscriptions (
  user_id uuid primary key references auth.users on delete cascade,
  stripe_subscription_id text unique,
  plan_id text,
  status text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.pp_subscriptions enable row level security;
revoke all on public.pp_subscriptions from anon, authenticated;
grant select on public.pp_subscriptions to authenticated;
drop policy if exists pp_subs_read on public.pp_subscriptions;
create policy pp_subs_read on public.pp_subscriptions for select to authenticated using (user_id = auth.uid());

create table if not exists public.pp_payments (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users on delete set null,
  stripe_ref text not null unique,          -- checkout session id or invoice id
  stripe_subscription_id text,
  plan_id text,
  kind text not null check (kind in ('pack','subscription')),
  amount_cents int,
  currency text,
  credits int not null,
  status text not null default 'paid',
  created_at timestamptz not null default now()
);
alter table public.pp_payments enable row level security;
revoke all on public.pp_payments from anon, authenticated;
grant select on public.pp_payments to authenticated;
drop policy if exists pp_payments_read on public.pp_payments;
create policy pp_payments_read on public.pp_payments for select to authenticated using (user_id = auth.uid());

create table if not exists public.pp_stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.pp_stripe_events enable row level security;
revoke all on public.pp_stripe_events from anon, authenticated;

-- ---------- AI checks ----------
create table if not exists public.pp_ai_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  past_question_id int not null,
  answer_text text,
  had_photo boolean not null default false,
  status text not null default 'pending' check (status in ('pending','done','failed')),
  credits int not null,
  marks_awarded numeric,
  marks_max numeric,
  result jsonb,
  model text,
  input_tokens int,
  output_tokens int,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists pp_ai_checks_user on public.pp_ai_checks(user_id, created_at desc);
alter table public.pp_ai_checks enable row level security;
revoke all on public.pp_ai_checks from anon, authenticated;
grant select on public.pp_ai_checks to authenticated;
drop policy if exists pp_ai_checks_read on public.pp_ai_checks;
create policy pp_ai_checks_read on public.pp_ai_checks for select to authenticated using (user_id = auth.uid());
