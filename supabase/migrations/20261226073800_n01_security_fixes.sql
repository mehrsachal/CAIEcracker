-- N01: security's release 9 fixes (26 Dec): under-16s in group duels, one voucher per payment, no fixed live address,
-- a token on the database's own scheduled calls, and the release 8 low item.

-- ---------- 1. under-16s in group duels ----------
create or replace function public.app_duel_link_join(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where link_code = upper(btrim(coalesce(p_code, ''))) and kind = 'link' for update;
  if d.id is null then raise exception 'That duel link does not work. Ask your friend to send it again.' using errcode = 'P0001'; end if;
  if exists (select 1 from pp_duel_players where duel_id = d.id and user_id = uid) then
    return jsonb_build_object('duel_id', d.id);
  end if;
  if d.status <> 'active' or d.ends_at < now() then raise exception 'This duel has ended. Start your own!' using errcode = 'P0001'; end if;
  if (select count(*) from pp_duel_players where duel_id = d.id) >= d.max_players then
    raise exception 'This duel is full. Start your own!' using errcode = 'P0001';
  end if;
  -- Nobody already in it may have blocked you, or been blocked by you.
  if exists (select 1 from pp_duel_players o where o.duel_id = d.id and o.user_id is not null and pp__arena_blocked(uid, o.user_id)) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  if d.created_by is not null and pp__arena_blocked(uid, d.created_by) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  -- Under-16s in group duels (security, release 9): a forwarded 3 or 4 seat link must not put strangers with an
  -- under-16. In a group, an under-16 joins only if they are friends with everyone in it, a 16+ joins only if they are
  -- friends with every under-16 in it, and an under-16 host's group is for the friends they invited.
  if d.max_players > 2 then
    if exists (select 1 from pp_duel_players o where o.duel_id = d.id and o.user_id is not null and o.user_id <> uid
                 and (pp__is_minor(uid) or pp__is_minor(o.user_id)) and not pp__are_friends(uid, o.user_id))
       or (d.created_by is not null and pp__is_minor(d.created_by) and not (uid = any(d.invited))) then
      raise exception 'This group duel is for the host''s friends only.' using errcode = 'P0001';
    end if;
  end if;
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  return jsonb_build_object('duel_id', d.id);
end $$;
revoke execute on function public.app_duel_link_join(text) from public, anon;
grant execute on function public.app_duel_link_join(text) to authenticated;

-- ---------- 2. one voucher, one discounted payment ----------
-- A held percent voucher is taken by one checkout or rupee order (its ref) for 2 hours. Another checkout can't use it
-- meanwhile. If two payments still both use it, the student keeps their credits and the admin sees it in Vouchers.
alter table public.pp_voucher_redemptions add column if not exists taken_ref text check (taken_ref is null or char_length(taken_ref) <= 120);
alter table public.pp_voucher_redemptions add column if not exists taken_at timestamptz;
alter table public.pp_voucher_redemptions add column if not exists double_refs text[] not null default '{}';

create or replace function public.srv_discount_for_checkout(p_user uuid, p_plan text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__voucher_expire_holds(p_user);
  return (select jsonb_build_object('id', r.id, 'percent', r.percent)
          from pp_voucher_redemptions r
          where r.user_id = p_user and r.status = 'held' and r.hold_expires_at > now()
            and (r.taken_ref is null or r.taken_at < now() - interval '2 hours')
            and (r.plan_ids is null or cardinality(r.plan_ids) = 0 or p_plan = any(r.plan_ids))
          limit 1);
end $$;
revoke execute on function public.srv_discount_for_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_for_checkout(uuid, text) to service_role;

create or replace function public.srv_discount_take(p_id bigint, p_user uuid, p_ref text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_ref is null or char_length(p_ref) not between 4 and 120 then return false; end if;
  update pp_voucher_redemptions set taken_ref = p_ref, taken_at = now()
  where id = p_id and user_id = p_user and status = 'held' and hold_expires_at > now()
    and (taken_ref is null or taken_at < now() - interval '2 hours' or taken_ref = p_ref);
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke execute on function public.srv_discount_take(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_take(bigint, uuid, text) to service_role;

create or replace function public.srv_discount_used(p_id bigint, p_user uuid, p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r pp_voucher_redemptions;
begin
  select * into r from pp_voucher_redemptions where id = p_id and user_id = p_user for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if r.status = 'used' then
    -- Paid twice with one voucher: keep a note for the admin (credits are added by the payment, not here).
    if r.checkout_ref is distinct from left(p_ref, 120) then
      update pp_voucher_redemptions set double_refs = (double_refs || left(p_ref, 120))[1:10] where id = p_id;
    end if;
    return jsonb_build_object('ok', false, 'double', true);
  end if;
  if r.status not in ('held', 'released') then return jsonb_build_object('ok', false); end if;
  update pp_voucher_redemptions set status = 'used', used_at = now(), checkout_ref = left(p_ref, 120),
    double_refs = case when r.taken_ref is not null and r.taken_ref <> left(p_ref, 120) and r.taken_at > now() - interval '2 hours'
                       then (double_refs || r.taken_ref)[1:10] else double_refs end
  where id = p_id;
  if r.status = 'released' then update pp_vouchers set uses = uses + 1, updated_at = now() where id = r.voucher_id; end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.srv_discount_used(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_used(bigint, uuid, text) to service_role;

create or replace function public.admin_vouchers()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  perform pp__voucher_expire_holds(null);
  return coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object(
      'redeemed', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and r.status in ('credited', 'used')),
      'waiting', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and r.status = 'held'),
      'double_used', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and cardinality(r.double_refs) > 0))
      order by v.created_at desc)
    from pp_vouchers v), '[]');
end $$;
revoke execute on function public.admin_vouchers() from public, anon;
grant execute on function public.admin_vouchers() to authenticated;

-- ---------- 3 and 4. no fixed live address, and a token on the database's own calls ----------
-- The database's scheduled calls to its functions send a random token kept in Vault; status-check and plan-usage
-- answer an unsigned call only with it. Each database makes its own token, and the address comes from api_url.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'cc_cron_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cc_cron_token', 'CAIE Cracker scheduled calls');
  end if;
end $$;

create or replace function public.pp__call_function(p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare u text; tok text;
begin
  if p_name !~ '^[a-z-]{3,30}$' then return; end if;
  select value #>> '{}' into u from pp_settings where key = 'api_url';
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'cc_cron_token';
  if u ~ '^https://[a-z0-9]{20}\.supabase\.co$' and tok is not null and to_regnamespace('net') is not null then
    execute format($q$select net.http_post(url := %L, body := '{}'::jsonb, headers := %L::jsonb)$q$,
                   u || '/functions/v1/' || p_name, jsonb_build_object('Content-Type', 'application/json', 'x-cc-cron', tok)::text);
  end if;
end $$;
revoke execute on function public.pp__call_function(text) from public, anon, authenticated;

create or replace function public.pp__plan_nightly()
returns void language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Karachi')::date;
begin
  perform pp__plan_rollup(d - 1);
  perform pp__plan_rollup(d);
  delete from pp_plan_daily where day < d - 800;
  perform pp__call_function('plan-usage');
end $$;
revoke execute on function public.pp__plan_nightly() from public, anon, authenticated;

create or replace function public.pp__status_tick()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pp__call_function('status-check');
end $$;
revoke execute on function public.pp__status_tick() from public, anon, authenticated;

-- Lets status-check skip its outside calls when a scheduled round already ran in the last 8 minutes.
create or replace function public.srv_status_due()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from pp_status_checks where not live and checked_at > now() - interval '8 minutes')
$$;
revoke execute on function public.srv_status_due() from public, anon, authenticated;
grant execute on function public.srv_status_due() to service_role;

-- Security low item from release 8: an internal helper students could call.
revoke execute on function public.pp__open_subjects(uuid) from public, anon, authenticated;

-- the rupee order takes the voucher (see 2)
create or replace function public.srv_safepay_order(p_tracker text, p_user uuid, p_plan text, p_amount int default null)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare pl record; q jsonb; v_env text := coalesce(pp__setting('safepay_env') #>> '{}', 'sandbox');
begin
  if v_env <> 'production' and not exists (select 1 from pp_admins where user_id = p_user) then
    raise exception 'sandbox_admin_only';
  end if;
  select * into pl from pp_plans where id = p_plan and active and provider = 'safepay';
  if not found then raise exception 'no_plan'; end if;
  -- The price Safepay was asked for must be the price now (a held voucher may have run out in between).
  q := srv_safepay_quote(p_user, pl.id);
  if p_amount is not null and p_amount <> (q->>'amount_paisa')::int then raise exception 'price_changed'; end if;
  -- The voucher is taken by this order now, so it can't take money off a second order or a card checkout too.
  if nullif(q->>'voucher_redemption', '') is not null
     and not srv_discount_take((q->>'voucher_redemption')::bigint, p_user, 'safepay:' || p_tracker) then
    raise exception 'price_changed';
  end if;
  insert into pp_safepay_orders(tracker, user_id, plan_id, amount_paisa, currency, credits, env, list_paisa, voucher_redemption)
  values (p_tracker, p_user, pl.id, (q->>'amount_paisa')::int, pl.currency, pl.credits, case when v_env = 'production' then 'production' else 'sandbox' end,
          pl.price_cents, nullif(q->>'voucher_redemption', '')::bigint);
  return jsonb_build_object('ok', true, 'amount_paisa', (q->>'amount_paisa')::int);
end $function$;
revoke execute on function public.srv_safepay_order(text, uuid, text, int) from public, anon, authenticated;
grant execute on function public.srv_safepay_order(text, uuid, text, int) to service_role;
