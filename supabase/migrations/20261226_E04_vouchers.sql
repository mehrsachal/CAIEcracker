-- Group E, part 4: vouchers and discount codes (F6).
-- Admin makes codes worth credits, or a percent off a plan. Limits: total uses, uses per student,
-- start and end dates, new accounts only. Students need a confirmed email to redeem.
-- Credit vouchers add credits at once through pp__credit (kind 'voucher').
-- Percent vouchers are held on the student's account until checkout; the billing function applies the
-- discount to a Stripe checkout and the webhook marks it used. (Safepay discounts: a follow-up.)

create table if not exists public.pp_vouchers (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z0-9]{8,24}$'), -- security review: at least 8 characters
  kind text not null check (kind in ('credits', 'percent')),
  amount int not null check (amount between 1 and 1000),
  plan_ids text[],
  max_uses int check (max_uses is null or max_uses >= 1),
  per_user int not null default 1 check (per_user between 1 and 50),
  uses int not null default 0 check (uses >= 0),
  starts_at timestamptz,
  expires_at timestamptz,
  new_users_only boolean not null default false,
  active boolean not null default true,
  note text check (note is null or char_length(note) <= 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pp_vouchers_percent_ck check (kind <> 'percent' or amount between 1 and 90)
);
alter table public.pp_vouchers enable row level security;
revoke all on public.pp_vouchers from anon, authenticated;

create table if not exists public.pp_voucher_redemptions (
  id bigint generated always as identity primary key,
  voucher_id bigint not null references public.pp_vouchers on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  status text not null check (status in ('credited', 'held', 'used', 'released')),
  credits int,
  percent int,
  plan_ids text[],
  hold_expires_at timestamptz,
  checkout_ref text,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index if not exists pp_voucher_red_user on public.pp_voucher_redemptions(user_id, created_at desc);
create index if not exists pp_voucher_red_voucher on public.pp_voucher_redemptions(voucher_id);
create unique index if not exists pp_voucher_red_one_held on public.pp_voucher_redemptions(user_id) where status = 'held';
alter table public.pp_voucher_redemptions enable row level security;
revoke all on public.pp_voucher_redemptions from anon, authenticated;

-- Held discounts past their end date go back (and free their use).
create or replace function public.pp__voucher_expire_holds(p_user uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in update pp_voucher_redemptions set status = 'released'
           where status = 'held' and hold_expires_at <= now() and (p_user is null or user_id = p_user)
           returning voucher_id loop
    update pp_vouchers set uses = greatest(uses - 1, 0) where id = r.voucher_id;
  end loop;
end $$;
revoke execute on function public.pp__voucher_expire_holds(uuid) from public, anon, authenticated;

create or replace function public.app_redeem_voucher(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v pp_vouchers; c text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
        mine int; bal int; old record; hold_end timestamptz;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__code_guard(uid, 'voucher');
  select * into v from pp_vouchers where code = c for update;
  if not found or not v.active then
    insert into pp_code_tries(user_id, kind) values (uid, 'voucher');
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if not pp__email_confirmed(uid) then return jsonb_build_object('ok', false, 'reason', 'confirm_email'); end if;
  if v.starts_at is not null and v.starts_at > now() then return jsonb_build_object('ok', false, 'reason', 'not_yet'); end if;
  if v.expires_at is not null and v.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  perform pp__voucher_expire_holds(null);
  select uses into v.uses from pp_vouchers where id = v.id;
  if v.max_uses is not null and v.uses >= v.max_uses then return jsonb_build_object('ok', false, 'reason', 'used_up'); end if;
  select count(*) into mine from pp_voucher_redemptions where voucher_id = v.id and user_id = uid and status <> 'released';
  if mine >= v.per_user then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
  if v.new_users_only and (
       (select created_at from auth.users where id = uid) < now() - interval '14 days'
       or exists (select 1 from pp_payments where user_id = uid and kind in ('pack', 'subscription'))) then
    return jsonb_build_object('ok', false, 'reason', 'new_only');
  end if;

  if v.kind = 'credits' then
    bal := pp__credit(uid, v.amount, 'voucher', 'voucher:' || v.id || ':' || (mine + 1), 'Voucher ' || v.code);
    if bal is null then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
    insert into pp_voucher_redemptions(voucher_id, user_id, status, credits) values (v.id, uid, 'credited', v.amount);
    update pp_vouchers set uses = uses + 1, updated_at = now() where id = v.id;
    return jsonb_build_object('ok', true, 'kind', 'credits', 'amount', v.amount, 'credits', bal);
  end if;

  -- Percent off: one waiting discount at a time; a new code replaces the old one.
  for old in select id, voucher_id from pp_voucher_redemptions where user_id = uid and status = 'held' loop
    update pp_voucher_redemptions set status = 'released' where id = old.id;
    update pp_vouchers set uses = greatest(uses - 1, 0) where id = old.voucher_id;
  end loop;
  hold_end := least(coalesce(v.expires_at, now() + interval '30 days'), now() + interval '30 days');
  insert into pp_voucher_redemptions(voucher_id, user_id, status, percent, plan_ids, hold_expires_at)
  values (v.id, uid, 'held', v.amount, v.plan_ids, hold_end);
  update pp_vouchers set uses = uses + 1, updated_at = now() where id = v.id;
  return jsonb_build_object('ok', true, 'kind', 'percent', 'amount', v.amount, 'plans', v.plan_ids, 'until', hold_end);
end $$;
grant execute on function public.app_redeem_voucher(text) to authenticated;

create or replace function public.app_my_discount()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return null; end if;
  perform pp__voucher_expire_holds(uid);
  return (select jsonb_build_object('percent', r.percent, 'plans', r.plan_ids, 'until', r.hold_expires_at, 'code', v.code)
          from pp_voucher_redemptions r join pp_vouchers v on v.id = r.voucher_id
          where r.user_id = uid and r.status = 'held' limit 1);
end $$;
grant execute on function public.app_my_discount() to authenticated;

-- ---------- server only (billing edge function and Stripe webhook) ----------
create or replace function public.srv_discount_for_checkout(p_user uuid, p_plan text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__voucher_expire_holds(p_user);
  return (select jsonb_build_object('id', r.id, 'percent', r.percent)
          from pp_voucher_redemptions r
          where r.user_id = p_user and r.status = 'held' and r.hold_expires_at > now()
            and (r.plan_ids is null or cardinality(r.plan_ids) = 0 or p_plan = any(r.plan_ids))
          limit 1);
end $$;
revoke execute on function public.srv_discount_for_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_for_checkout(uuid, text) to service_role;

create or replace function public.srv_discount_used(p_id bigint, p_user uuid, p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r pp_voucher_redemptions;
begin
  select * into r from pp_voucher_redemptions where id = p_id and user_id = p_user for update;
  if not found or r.status not in ('held', 'released') then return jsonb_build_object('ok', false); end if;
  update pp_voucher_redemptions set status = 'used', used_at = now(), checkout_ref = left(p_ref, 120) where id = p_id;
  -- A hold that ran out while the student was paying gave its use back; count it again.
  if r.status = 'released' then update pp_vouchers set uses = uses + 1, updated_at = now() where id = r.voucher_id; end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.srv_discount_used(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_used(bigint, uuid, text) to service_role;

-- ---------- admin ----------
create or replace function public.admin_vouchers()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  perform pp__voucher_expire_holds(null);
  return coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object(
      'redeemed', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and r.status in ('credited', 'used')),
      'waiting', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and r.status = 'held'))
      order by v.created_at desc)
    from pp_vouchers v), '[]');
end $$;
grant execute on function public.admin_vouchers() to authenticated;

-- Create (no id) or edit a voucher. An empty code makes one up. Kind and amount can't change after first use.
create or replace function public.admin_voucher_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); vid bigint := nullif(p->>'id', '')::bigint; cur pp_vouchers;
        c text := upper(regexp_replace(coalesce(p->>'code', ''), '[^A-Za-z0-9]', '', 'g'));
        plans text[] := case when jsonb_typeof(p->'plan_ids') = 'array' and jsonb_array_length(p->'plan_ids') > 0
                             then array(select jsonb_array_elements_text(p->'plan_ids')) end;
begin
  if c = '' then c := pp__new_code(8); end if;
  if char_length(c) < 8 then raise exception 'Use a code of at least 8 letters or numbers, so it can''t be guessed.'; end if;
  if vid is null then
    insert into pp_vouchers(code, kind, amount, plan_ids, max_uses, per_user, starts_at, expires_at, new_users_only, active, note, created_by)
    values (c, p->>'kind', (p->>'amount')::int, plans, nullif(p->>'max_uses', '')::int, coalesce(nullif(p->>'per_user', '')::int, 1),
            nullif(p->>'starts_at', '')::timestamptz, nullif(p->>'expires_at', '')::timestamptz,
            coalesce((p->>'new_users_only')::boolean, false), coalesce((p->>'active')::boolean, true), nullif(btrim(p->>'note'), ''), uid)
    returning id into vid;
  else
    select * into cur from pp_vouchers where id = vid for update;
    if not found then raise exception 'No such voucher'; end if;
    if cur.uses > 0 and (p->>'kind' is distinct from cur.kind or (p->>'amount')::int is distinct from cur.amount) then
      raise exception 'This code has been used, so its kind and amount stay the same. Make a new code instead.';
    end if;
    update pp_vouchers set code = c, kind = p->>'kind', amount = (p->>'amount')::int, plan_ids = plans,
      max_uses = nullif(p->>'max_uses', '')::int, per_user = coalesce(nullif(p->>'per_user', '')::int, 1),
      starts_at = nullif(p->>'starts_at', '')::timestamptz, expires_at = nullif(p->>'expires_at', '')::timestamptz,
      new_users_only = coalesce((p->>'new_users_only')::boolean, false), active = coalesce((p->>'active')::boolean, true),
      note = nullif(btrim(p->>'note'), ''), updated_at = now()
    where id = vid;
  end if;
  return (select to_jsonb(v) from pp_vouchers v where id = vid);
exception when unique_violation then
  raise exception 'That code is already taken.';
when check_violation then
  raise exception 'Check the code (8 to 24 letters or numbers), the amount (1 to 1000 credits, or 1 to 90 percent) and the limits.';
end $$;
grant execute on function public.admin_voucher_save(jsonb) to authenticated;

create or replace function public.admin_voucher_redemptions(p_voucher bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('email', u.email, 'status', r.status, 'credits', r.credits, 'percent', r.percent,
      'created_at', r.created_at, 'used_at', r.used_at) order by r.created_at desc)
    from (select * from pp_voucher_redemptions where voucher_id = p_voucher order by created_at desc limit 200) r
    left join auth.users u on u.id = r.user_id), '[]');
end $$;
grant execute on function public.admin_voucher_redemptions(bigint) to authenticated;
