-- Round 3 security fixes from the review (see caiecracker-reviews/security-review.md).

-- M1: nobody should be able to upload anonymously to the unused public bucket.
drop policy if exists "Anon insert paper-media" on storage.objects;

-- L4: table privileges that row-level security does not cover.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t.tablename);
  end loop;
end $$;

-- M6: ready counts are slow (about 4 s), so cache them and keep them behind sign-in.
create table if not exists public.pp_ready_cache (
  id int primary key default 1 check (id = 1),
  data jsonb not null,
  refreshed_at timestamptz not null
);
alter table public.pp_ready_cache enable row level security;
revoke all on public.pp_ready_cache from anon, authenticated;

create or replace function public.app__ready_counts_compute()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(subject_code, topic_id, unit_id, difficulty, component, is_mcq, n)), '[]'::jsonb)
  from (
    select pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id) unit_id, pq.difficulty, pq.component,
           (c.answer_type = 'mcq') is_mcq, count(*)::int n
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    where c.owner_id is null and c.stem_blocks is not null
    group by 1,2,3,4,5,6) x
$$;
revoke execute on function public.app__ready_counts_compute() from public, anon, authenticated;

create or replace function public.app_ready_counts()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare r pp_ready_cache;
begin
  if auth.uid() is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  select * into r from pp_ready_cache where id = 1;
  if r.id is not null and r.refreshed_at > now() - interval '15 minutes' then return r.data; end if;
  if r.id is not null and not pg_try_advisory_xact_lock(724201) then return r.data; end if;
  insert into pp_ready_cache(id, data, refreshed_at) values (1, app__ready_counts_compute(), now())
  on conflict (id) do update set data = excluded.data, refreshed_at = excluded.refreshed_at
  returning * into r;
  return r.data;
end $$;
revoke execute on function public.app_ready_counts() from public, anon;
grant execute on function public.app_ready_counts() to authenticated;
insert into public.pp_ready_cache(id, data, refreshed_at) values (1, public.app__ready_counts_compute(), now())
on conflict (id) do update set data = excluded.data, refreshed_at = excluded.refreshed_at;

-- M5: welcome credits only once the email address is confirmed.
create or replace function public.pp__setup_user(p_uid uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare n int := pp__setting_int('signup_credits', 3);
begin
  insert into pp_profiles(user_id, display_name) values (p_uid, left(nullif(p_name, ''), 40))
  on conflict (user_id) do nothing;
  insert into pp_wallets(user_id) values (p_uid) on conflict do nothing;
  if n > 0 and exists (select 1 from auth.users where id = p_uid and email_confirmed_at is not null)
     and not exists (select 1 from pp_credit_ledger where user_id = p_uid and kind = 'signup') then
    perform pp__credit(p_uid, n, 'signup', 'signup', 'Welcome credits');
  end if;
end $$;
revoke execute on function public.pp__setup_user(uuid,text) from public, anon, authenticated;

create or replace function public.pp__on_auth_confirm()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    perform pp__setup_user(new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)));
  end if;
  return new;
exception when others then
  return new;
end $$;
revoke execute on function public.pp__on_auth_confirm() from public, anon, authenticated;
drop trigger if exists pp_on_auth_confirm on auth.users;
create trigger pp_on_auth_confirm after update of email_confirmed_at on auth.users
  for each row execute function public.pp__on_auth_confirm();

create or replace function public.app_me()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); u record;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select email, raw_user_meta_data into u from auth.users where id = uid;
  perform pp__setup_user(uid, coalesce(u.raw_user_meta_data->>'display_name', split_part(u.email, '@', 1)));
  return jsonb_build_object(
    'profile', (select to_jsonb(p) - 'tz_changed_at' from pp_profiles p where p.user_id = uid),
    'credits', coalesce((select balance from pp_wallets where user_id = uid), 0),
    'subscription', (select to_jsonb(s) - 'stripe_subscription_id' from pp_subscriptions s where s.user_id = uid),
    'is_admin', pp_is_admin(uid),
    'settings', app_public_settings());
end $$;

-- global daily AI limit, a backstop against throwaway accounts
insert into public.pp_settings(key, value, is_public) values ('ai_daily_global_limit', '500', false) on conflict (key) do nothing;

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
  update pp_settings set value = p_value, updated_at = now(), updated_by = uid where key = p_key;
  return admin_get_settings();
end $$;

-- L1: refund checks that never finished (the edge function was killed), then apply limits.
create or replace function public.srv_ai_begin(p_user uuid, p_pq int, p_answer text, p_photo boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare mx numeric; cost int; cid uuid := gen_random_uuid(); n_hour int; lim int; stale record;
begin
  for stale in select id, user_id, credits from pp_ai_checks
               where status = 'pending' and created_at < now() - interval '4 minutes' for update skip locked loop
    update pp_ai_checks set status = 'failed', error = 'timed out', finished_at = now() where id = stale.id;
    if stale.credits > 0 then perform pp__credit(stale.user_id, stale.credits, 'refund', stale.id::text, 'Refund: AI check timed out'); end if;
  end loop;

  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  perform 1 from pp_wallets where user_id = p_user for update;
  if exists (select 1 from pp_ai_checks where user_id = p_user and status = 'pending') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  lim := pp__setting_int('ai_hourly_limit', 20);
  select count(*) into n_hour from pp_ai_checks where user_id = p_user and created_at > now() - interval '1 hour';
  if n_hour >= lim then raise exception 'ai_rate_limited' using errcode = 'P0001'; end if;
  if (select count(*) from pp_ai_checks where created_at > now() - interval '1 day') >= pp__setting_int('ai_daily_global_limit', 500) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;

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
revoke execute on function public.srv_ai_begin(uuid,int,text,boolean) from public, anon, authenticated;
grant execute on function public.srv_ai_begin(uuid,int,text,boolean) to service_role;

-- L3: a time zone change counts at most once a week, and must be a real zone.
alter table public.pp_profiles add column if not exists tz_changed_at timestamptz;
create or replace function public.pp__guard_timezone()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.timezone is distinct from old.timezone then
    if not exists (select 1 from pg_timezone_names where name = new.timezone)
       or (old.tz_changed_at is not null and old.tz_changed_at > now() - interval '7 days') then
      new.timezone := old.timezone;
    else
      new.tz_changed_at := now();
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.pp__guard_timezone() from public, anon, authenticated;
drop trigger if exists pp_guard_timezone on public.pp_profiles;
create trigger pp_guard_timezone before update on public.pp_profiles
  for each row execute function public.pp__guard_timezone();

-- M3: refunds and disputes take the credits back (as far as the balance allows).
alter table public.pp_payments add column if not exists stripe_payment_intent text;
create unique index if not exists pp_payments_pi on public.pp_payments(stripe_payment_intent) where stripe_payment_intent is not null;
alter table public.pp_credit_ledger drop constraint if exists pp_credit_ledger_kind_check;
alter table public.pp_credit_ledger add constraint pp_credit_ledger_kind_check
  check (kind in ('signup','purchase','subscription','admin','reward','ai_check','refund','reversal'));

drop function if exists public.srv_record_payment(uuid,text,text,text,int,int,text,text);
create function public.srv_record_payment(p_user uuid, p_ref text, p_kind text, p_plan text, p_credits int,
                                          p_amount int, p_currency text, p_subscription text default null,
                                          p_payment_intent text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare bal int; pid bigint;
begin
  if p_user is null or p_credits is null or p_credits <= 0 then raise exception 'bad payment record'; end if;
  insert into pp_payments(user_id, stripe_ref, stripe_subscription_id, plan_id, kind, amount_cents, currency, credits, stripe_payment_intent)
  values (p_user, p_ref, p_subscription, p_plan, p_kind, p_amount, p_currency, p_credits, p_payment_intent)
  on conflict do nothing returning id into pid;
  if pid is null then return jsonb_build_object('duplicate', true); end if;
  bal := pp__credit(p_user, p_credits, case p_kind when 'subscription' then 'subscription' else 'purchase' end,
                    'stripe:' || p_ref, case p_kind when 'subscription' then 'Monthly plan credits' else 'Credit pack' end);
  return jsonb_build_object('credits', bal);
end $$;

-- p_share: fraction of the payment being reversed (1 = all of it)
create or replace function public.srv_reverse_payment(p_payment_intent text, p_invoice text, p_share numeric, p_ref text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p pp_payments; take int; bal int;
begin
  select * into p from pp_payments
  where (p_payment_intent is not null and stripe_payment_intent = p_payment_intent)
     or (p_invoice is not null and stripe_ref = p_invoice)
  order by id limit 1;
  if p.id is null or p.user_id is null then return jsonb_build_object('found', false); end if;
  take := ceil(p.credits * least(greatest(coalesce(p_share, 1), 0), 1))::int;
  if take <= 0 then return jsonb_build_object('found', true, 'taken', 0); end if;
  perform 1 from pp_wallets where user_id = p.user_id for update;
  select least(take, balance) into take from pp_wallets where user_id = p.user_id;
  update pp_payments set status = left(p_reason, 20) where id = p.id;
  if take > 0 then
    bal := pp__credit(p.user_id, -take, 'reversal', p_ref, case when p_reason like 'dispute%' then 'Payment disputed' else 'Payment refunded' end);
  end if;
  return jsonb_build_object('found', true, 'taken', take);
end $$;

do $$
declare f text;
begin
  foreach f in array array['srv_record_payment(uuid,text,text,text,int,int,text,text,text)',
                           'srv_reverse_payment(text,text,numeric,text,text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Info: pp_is_admin is only for signed-in users and policies.
revoke execute on function public.pp_is_admin(uuid) from anon;
