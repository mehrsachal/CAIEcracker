-- H01: marketing panel. Campaigns, banners, the Android app source switch, the exam timer switch,
-- scheduled setting changes, in-house analytics (daily counters, no per-visitor rows) and sign-up attribution.
-- Also the growth plan's one build change: invite rewards and the 100-day streak reward sit outside the
-- monthly reward cap (ledger kind 'bonus'), plus the invite-pays reward and the founder offer.

-- 1. Ledger kind 'bonus' for rewards that don't count toward the monthly cap.
do $$
declare def text; vals text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
  where conrelid = 'public.pp_credit_ledger'::regclass and conname = 'pp_credit_ledger_kind_check';
  -- The check is either a list of quoted words or one array literal like '{a,b}'::text[]; read both.
  vals := array(select distinct v from unnest(
    coalesce(array(select m[1] from regexp_matches(coalesce(def, ''), '''([a-z_]+)''', 'g') m), '{}')
    || coalesce(string_to_array(substring(coalesce(def, '') from '\{([a-z_,]+)\}'), ','), '{}')
    || array['signup', 'purchase', 'subscription', 'admin', 'reward', 'ai_check', 'refund', 'reversal', 'teacher', 'teacher_pool', 'voucher', 'bonus']) v
    where v <> '');
  alter table public.pp_credit_ledger drop constraint if exists pp_credit_ledger_kind_check;
  execute format('alter table public.pp_credit_ledger add constraint pp_credit_ledger_kind_check check (kind = any (%L::text[]))', vals);
end $$;

-- 2. Settings. Public ones are read by the app before sign-in.
insert into public.pp_settings(key, value, is_public) values
  ('android_app_source', '"apk"', true),          -- apk: our own button serves the APK; play: Google Play badge and link
  ('android_play_url', 'null', true),
  ('exam_timer_enabled', 'true', true),
  ('banners_enabled', 'true', true),
  ('banner_daily_cap', '1', true),                -- popups per visitor per day, all banners together
  ('bonus_monthly_cap', '60', false),             -- safety net for rewards outside the monthly cap
  ('invite_pay_reward', '20', false),
  ('invite_pay_monthly_friends', '5', false),
  ('invite_pay_after_days', '14', false),         -- the refund window
  ('founder_offer', '{"on": true, "signup_from": "2027-02-01", "signup_to": "2027-03-31", "buy_by": "2027-04-30", "multiplier": 2}', false)
on conflict (key) do nothing;

-- 3. Rewards outside the cap. Invite join rewards and the 100-day streak go to 'bonus'; everything else is as before.
create or replace function public.pp__reward_outside_cap(p_ref text)
returns boolean language sql immutable set search_path = public as $$
  select p_ref ~ '^(invite|invited|invite_pay|founder):' or p_ref ~ '^streak:100:'
$$;
revoke execute on function public.pp__reward_outside_cap(text) from public, anon, authenticated;

create or replace function public.pp__grant_bonus(p_user uuid, p_ref text, p_amount int, p_note text)
returns int language plpgsql security definer set search_path = public as $$
declare cap int := pp__setting_int('bonus_monthly_cap', 60); used int; give int;
begin
  if p_user is null or coalesce(p_amount, 0) <= 0 then return 0; end if;
  select coalesce(sum(delta), 0) into used from pp_credit_ledger
  where user_id = p_user and kind = 'bonus' and created_at >= date_trunc('month', now()) and source_ref not like 'founder:%';
  give := case when p_ref like 'founder:%' then p_amount else least(p_amount, cap - used) end;
  if give <= 0 then return 0; end if;
  if pp__credit(p_user, give, 'bonus', p_ref, p_note) is null then return 0; end if;
  return give;
end $$;
revoke execute on function public.pp__grant_bonus(uuid, text, int, text) from public, anon, authenticated;

create or replace function public.pp__grant_reward(p_user uuid, p_ref text, p_amount int, p_note text)
returns int language plpgsql security definer set search_path = public as $$
declare
  cap int := pp__setting_int('reward_monthly_cap', 8);
  life int := pp__setting_int('reward_lifetime_cap', 150);
  used int; used_life int; give int;
begin
  if p_user is null or coalesce(p_amount, 0) <= 0 then return 0; end if;
  if pp__reward_outside_cap(p_ref) then return pp__grant_bonus(p_user, p_ref, p_amount, p_note); end if;
  select coalesce(sum(delta) filter (where created_at >= date_trunc('month', now())), 0), coalesce(sum(delta), 0)
    into used, used_life
  from pp_credit_ledger where user_id = p_user and kind = 'reward';
  give := least(p_amount, cap - used, life - used_life);
  if give <= 0 then return 0; end if;
  if pp__credit(p_user, give, 'reward', p_ref, p_note) is null then return 0; end if;
  return give;
end $$;
revoke execute on function public.pp__grant_reward(uuid, text, int, text) from public, anon, authenticated;

-- 4. Invite pays: 20 credits to the inviter once a friend's first payment is past the refund window, 5 friends a month.
alter table public.pp_invites add column if not exists pay_rewarded_at timestamptz;

create or replace function public.pp__invite_pay_rewards()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; amt int := pp__setting_int('invite_pay_reward', 20);
        per int := pp__setting_int('invite_pay_monthly_friends', 5); wait int := pp__setting_int('invite_pay_after_days', 14);
begin
  if amt <= 0 then return 0; end if;
  for r in
    select i.invitee, i.inviter from pp_invites i
    where i.pay_rewarded_at is null and i.rewarded_at is not null
      and exists (select 1 from pp_payments p where p.user_id = i.invitee and p.status = 'paid' and coalesce(p.amount_cents, 0) > 0
                  and p.created_at < now() - make_interval(days => wait))
    order by i.created_at limit 500
  loop
    if (select count(*) from pp_invites where inviter = r.inviter and pay_rewarded_at >= date_trunc('month', now())) >= per then continue; end if;
    update pp_invites set pay_rewarded_at = now() where invitee = r.invitee and pay_rewarded_at is null;
    if found and pp__grant_reward(r.inviter, 'invite_pay:' || r.invitee, amt, 'A friend you invited joined a paid plan') > 0 then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.pp__invite_pay_rewards() from public, anon, authenticated;

-- 5. Founder offer: Feb-Mar sign-ups who pay by 30 April get their first payment's credits doubled, once.
create or replace function public.pp__founder_bonus()
returns trigger language plpgsql security definer set search_path = public as $$
declare o jsonb := coalesce(pp__setting('founder_offer'), '{}'); made timestamptz; mult numeric;
begin
  if new.user_id is null or new.status <> 'paid' or coalesce(new.credits, 0) <= 0 or coalesce(new.amount_cents, 0) <= 0
     or coalesce((o->>'on')::boolean, false) is not true then return new; end if;
  if (now() at time zone 'Asia/Karachi')::date > (o->>'buy_by')::date then return new; end if;
  select created_at into made from auth.users where id = new.user_id;
  if (made at time zone 'Asia/Karachi')::date not between (o->>'signup_from')::date and (o->>'signup_to')::date then return new; end if;
  if exists (select 1 from pp_payments p where p.user_id = new.user_id and p.id <> new.id and p.status = 'paid' and coalesce(p.amount_cents, 0) > 0) then return new; end if;
  -- Once per student, even if the first bonus was later reversed with a refund.
  if exists (select 1 from pp_credit_ledger l where l.user_id = new.user_id and l.kind = 'bonus' and l.source_ref like 'founder:%') then return new; end if;
  mult := least(greatest(coalesce((o->>'multiplier')::numeric, 2), 1), 3);
  perform pp__grant_bonus(new.user_id, 'founder:pay:' || new.id, floor(new.credits * (mult - 1))::int, 'Founder offer: double credits');
  return new;
end $$;
revoke execute on function public.pp__founder_bonus() from public, anon, authenticated;
drop trigger if exists pp_payments_founder on public.pp_payments;
create trigger pp_payments_founder after insert on public.pp_payments for each row execute function public.pp__founder_bonus();

-- 6. Scheduled setting changes (for example the 1 April reward cap). Only listed keys, checked again when applied.
create table if not exists public.pp_mk_scheduled (
  id bigint generated always as identity primary key,
  key text not null check (key in ('reward_monthly_cap', 'reward_lifetime_cap', 'signup_credits', 'earn_rules', 'streak_rewards',
                                   'exam_timer_enabled', 'banners_enabled', 'banner_daily_cap', 'founder_offer')),
  value jsonb not null,
  apply_on date not null,
  note text check (note is null or char_length(note) <= 200),
  applied_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.pp_mk_scheduled enable row level security;
revoke all on public.pp_mk_scheduled from anon, authenticated;

create or replace function public.pp__apply_scheduled()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select * from pp_mk_scheduled where applied_at is null and apply_on <= (now() at time zone 'Asia/Karachi')::date order by apply_on, id for update skip locked loop
    update pp_settings set value = r.value, updated_at = now() where key = r.key;
    if not found then insert into pp_settings(key, value, is_public) values (r.key, r.value, r.key in ('exam_timer_enabled', 'banners_enabled', 'banner_daily_cap', 'signup_credits')); end if;
    update pp_mk_scheduled set applied_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.pp__apply_scheduled() from public, anon, authenticated;

-- 7. Campaigns and banners.
create table if not exists public.pp_mk_campaigns (
  id bigint generated always as identity primary key,
  name text not null check (char_length(btrim(name)) between 2 and 60),
  kind text not null check (kind in ('season', 'promo', 'sale', 'exam_push', 'founder', 'codes', 'app', 'other')),
  starts_on date not null,
  ends_on date not null,
  voucher_id bigint references public.pp_vouchers on delete set null,
  note text check (note is null or char_length(note) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
alter table public.pp_mk_campaigns enable row level security;
revoke all on public.pp_mk_campaigns from anon, authenticated;

create table if not exists public.pp_mk_banners (
  id bigint generated always as identity primary key,
  campaign_id bigint references public.pp_mk_campaigns on delete set null,
  name text not null check (char_length(btrim(name)) between 2 and 60),       -- admin only
  title text not null check (char_length(btrim(title)) between 2 and 70),
  body text check (body is null or char_length(body) <= 200),
  cta_label text check (cta_label is null or char_length(cta_label) <= 30),
  cta_kind text not null default 'none' check (cta_kind in ('none', 'app', 'store', 'page', 'voucher')),
  cta_target text check (cta_target is null or cta_target ~ '^(#/[a-z0-9/_-]{1,60}|[A-Z0-9]{8,24})$'),   -- an in-app page or a voucher code
  placement text not null default 'popup' check (placement in ('popup', 'top_bar', 'home_card')),
  audience text not null default 'all' check (audience in ('all', 'signed_out', 'signed_in', 'free', 'paid')),
  devices text[] not null default '{android,ios,desktop}' check (devices <@ array['android', 'ios', 'desktop']),
  pages text[] not null default '{}' check (pages <@ array['landing', 'home', 'practice', 'friends', 'me', 'store']),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  frequency text not null default 'daily' check (frequency in ('once', 'daily', 'weekly', 'always')),
  priority int not null default 0 check (priority between -100 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists pp_mk_banners_live on public.pp_mk_banners(starts_at, ends_at) where active;
alter table public.pp_mk_banners enable row level security;
revoke all on public.pp_mk_banners from anon, authenticated;

-- 8. Analytics: daily counters only. No visitor ids, no IP, no free text.
create table if not exists public.pp_mk_daily (
  day date not null,
  banner_id bigint not null default 0,   -- 0 = not from a banner (for example the Android button on a page)
  page text not null,
  device text not null,
  kind text not null,
  n int not null default 0,
  primary key (day, banner_id, page, device, kind)
);
alter table public.pp_mk_daily enable row level security;
revoke all on public.pp_mk_daily from anon, authenticated;

create table if not exists public.pp_mk_attribution (
  user_id uuid primary key references auth.users on delete cascade,
  banner_id bigint,
  campaign_id bigint,
  source text check (source is null or source ~ '^[a-z0-9_-]{1,30}$'),
  created_at timestamptz not null default now()
);
create index if not exists pp_mk_attr_campaign on public.pp_mk_attribution(campaign_id);
create index if not exists pp_mk_attr_banner on public.pp_mk_attribution(banner_id);
alter table public.pp_mk_attribution enable row level security;
revoke all on public.pp_mk_attribution from anon, authenticated;

-- What the app shows: live banners for this page and device, plus the switches. Works before sign-in.
-- Security review batch 3 (low): a refund or dispute also takes back that payment's founder bonus, in the same share.
create or replace function public.srv_reverse_payment(p_payment_intent text, p_invoice text, p_share numeric, p_ref text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p pp_payments; take int; bal int; bonus int; btake int := 0; share numeric := least(greatest(coalesce(p_share, 1), 0), 1);
begin
  select * into p from pp_payments
  where (p_payment_intent is not null and stripe_payment_intent = p_payment_intent)
     or (p_invoice is not null and stripe_ref = p_invoice)
  order by id limit 1;
  if p.id is null or p.user_id is null then return jsonb_build_object('found', false); end if;
  take := ceil(p.credits * share)::int;
  perform 1 from pp_wallets where user_id = p.user_id for update;
  update pp_payments set status = left(p_reason, 20) where id = p.id;
  if take > 0 then
    select least(take, balance) into take from pp_wallets where user_id = p.user_id;
    if take > 0 then
      bal := pp__credit(p.user_id, -take, 'reversal', p_ref, case when p_reason like 'dispute%' then 'Payment disputed' else 'Payment refunded' end);
    end if;
  end if;
  select coalesce(sum(delta), 0) into bonus from pp_credit_ledger
  where user_id = p.user_id and kind = 'bonus' and source_ref = 'founder:pay:' || p.id;
  if bonus > 0 then
    select least(ceil(bonus * share)::int, balance) into btake from pp_wallets where user_id = p.user_id;
    if btake > 0 then
      perform pp__credit(p.user_id, -btake, 'reversal', p_ref || ':founder', 'Founder bonus taken back with the refund');
    end if;
  end if;
  return jsonb_build_object('found', true, 'taken', greatest(coalesce(take, 0), 0), 'bonus_taken', greatest(btake, 0));
end $$;
revoke execute on function public.srv_reverse_payment(text, text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.srv_reverse_payment(text, text, numeric, text, text) to service_role;

create or replace function public.app_marketing(p_page text, p_device text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); paid boolean := false; aud text[]; minor boolean := false;
begin
  if p_page not in ('landing', 'home', 'practice', 'friends', 'me', 'store') or p_device not in ('android', 'ios', 'desktop') then
    return jsonb_build_object('banners', '[]'::jsonb);
  end if;
  if uid is not null then
    paid := exists (select 1 from pp_subscriptions s where s.user_id = uid and s.status in ('active', 'trialing', 'past_due'))
         or exists (select 1 from pp_payments p where p.user_id = uid and p.status = 'paid' and p.created_at > now() - interval '35 days');
    aud := array['all', 'signed_in', case when paid then 'paid' else 'free' end];
    minor := pp__is_minor(uid);
  else
    aud := array['all', 'signed_out'];
  end if;
  return jsonb_build_object(
    'android_app_source', coalesce(pp__setting('android_app_source') #>> '{}', 'apk'),
    'android_play_url', case when coalesce(pp__setting('android_play_url') #>> '{}', '') ~ '^https://play\.google\.com/store/apps/details\?id=[A-Za-z0-9_.]{3,120}$'
                             then pp__setting('android_play_url') #>> '{}' end,
    'exam_timer_enabled', coalesce((pp__setting('exam_timer_enabled') #>> '{}')::boolean, true),
    'banner_daily_cap', coalesce((pp__setting('banner_daily_cap') #>> '{}')::int, 1),
    'banners', case when coalesce((pp__setting('banners_enabled') #>> '{}')::boolean, true) then coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'campaign_id', b.campaign_id, 'title', b.title, 'body', b.body,
               'cta_label', b.cta_label, 'cta_kind', b.cta_kind, 'cta_target', b.cta_target, 'placement', b.placement,
               'frequency', b.frequency, 'ends_at', b.ends_at) order by b.priority desc, b.id)
      from pp_mk_banners b left join pp_mk_campaigns c on c.id = b.campaign_id
      where b.active and now() between b.starts_at and b.ends_at and (c.id is null or c.active)
        and b.audience = any(aud) and p_device = any(b.devices)
        and (cardinality(b.pages) = 0 or p_page = any(b.pages))
        and (b.cta_kind <> 'voucher' or uid is not null)
        -- Security review batch 3 (medium): under-16s see no selling. App, study and exam banners still show.
        and not (minor and (b.cta_kind in ('store', 'voucher') or coalesce(c.kind, '') in ('sale', 'promo', 'founder', 'codes', 'season')))
      ), '[]'::jsonb) else '[]'::jsonb end);
end $$;
revoke execute on function public.app_marketing(text, text) from public;
grant execute on function public.app_marketing(text, text) to anon, authenticated;

-- Counting. Up to 20 events a call; only known kinds, pages and devices; banner ids must exist.
create or replace function public.app_mk_track(p_events jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare e jsonb; b bigint; k text; pg text; dv text; d date := (now() at time zone 'Asia/Karachi')::date;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 20 then return; end if;
  for e in select * from jsonb_array_elements(p_events) loop
    k := e->>'kind'; pg := e->>'page'; dv := e->>'device';
    continue when k not in ('impression', 'click', 'dismiss', 'apk_download', 'store_click')
              or pg not in ('landing', 'home', 'practice', 'friends', 'me', 'store')
              or dv not in ('android', 'ios', 'desktop');
    b := case when coalesce(e->>'banner_id', '') ~ '^[0-9]{1,12}$' then (e->>'banner_id')::bigint else 0 end;
    continue when b <> 0 and not exists (select 1 from pp_mk_banners where id = b);
    insert into pp_mk_daily(day, banner_id, page, device, kind, n) values (d, b, pg, dv, k, 1)
    on conflict (day, banner_id, page, device, kind) do update set n = least(pp_mk_daily.n + 1, 10000000);
  end loop;
end $$;
revoke execute on function public.app_mk_track(jsonb) from public;
grant execute on function public.app_mk_track(jsonb) to anon, authenticated;

-- First touch, saved once per student, only in their first 7 days.
create or replace function public.app_mk_attribute(p_banner bigint, p_source text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); camp bigint;
begin
  if uid is null then return; end if;
  if (select created_at from auth.users where id = uid) < now() - interval '7 days' then return; end if;
  if p_banner is not null and not exists (select 1 from pp_mk_banners where id = p_banner) then p_banner := null; end if;
  if p_source is not null and p_source !~ '^[a-z0-9_-]{1,30}$' then p_source := null; end if;
  if p_banner is null and p_source is null then return; end if;
  select campaign_id into camp from pp_mk_banners where id = p_banner;
  insert into pp_mk_attribution(user_id, banner_id, campaign_id, source) values (uid, p_banner, camp, p_source)
  on conflict (user_id) do nothing;
end $$;
revoke execute on function public.app_mk_attribute(bigint, text) from public, anon;
grant execute on function public.app_mk_attribute(bigint, text) to authenticated;

-- 9. Admin.
create or replace function public.admin_marketing()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}') from pp_settings where key in
      ('android_app_source', 'android_play_url', 'exam_timer_enabled', 'banners_enabled', 'banner_daily_cap', 'reward_monthly_cap',
       'reward_lifetime_cap', 'signup_credits', 'earn_rules', 'streak_rewards', 'bonus_monthly_cap', 'invite_pay_reward',
       'invite_pay_monthly_friends', 'invite_pay_after_days', 'founder_offer')),
    'campaigns', coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object('voucher_code', v.code) order by c.starts_on, c.id)
                           from pp_mk_campaigns c left join pp_vouchers v on v.id = c.voucher_id), '[]'),
    'banners', coalesce((select jsonb_agg(to_jsonb(b) order by b.starts_at, b.id) from pp_mk_banners b), '[]'),
    'scheduled', coalesce((select jsonb_agg(to_jsonb(s) order by s.apply_on, s.id) from pp_mk_scheduled s), '[]'),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'kind', kind, 'amount', amount, 'active', active) order by created_at desc)
                          from pp_vouchers), '[]'));
end $$;
revoke execute on function public.admin_marketing() from public, anon;
grant execute on function public.admin_marketing() to authenticated;

create or replace function public.admin_mk_save_campaign(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); cid bigint := nullif(p->>'id', '')::bigint; v bigint := nullif(p->>'voucher_id', '')::bigint;
begin
  if v is not null and not exists (select 1 from pp_vouchers where id = v) then raise exception 'That voucher does not exist'; end if;
  if cid is null then
    insert into pp_mk_campaigns(name, kind, starts_on, ends_on, voucher_id, note, active)
    values (btrim(p->>'name'), p->>'kind', (p->>'starts_on')::date, (p->>'ends_on')::date, v, nullif(btrim(p->>'note'), ''),
            coalesce((p->>'active')::boolean, true)) returning id into cid;
  else
    update pp_mk_campaigns set name = btrim(p->>'name'), kind = p->>'kind', starts_on = (p->>'starts_on')::date, ends_on = (p->>'ends_on')::date,
      voucher_id = v, note = nullif(btrim(p->>'note'), ''), active = coalesce((p->>'active')::boolean, true), updated_at = now()
    where id = cid;
    if not found then raise exception 'No such campaign'; end if;
  end if;
  return admin_marketing();
exception when check_violation or invalid_datetime_format or not_null_violation then
  raise exception 'Check the name (2 to 60 letters), the kind and the dates (end on or after start)';
end $$;
revoke execute on function public.admin_mk_save_campaign(jsonb) from public, anon;
grant execute on function public.admin_mk_save_campaign(jsonb) to authenticated;

create or replace function public.admin_mk_delete(p_what text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if p_what = 'campaign' then delete from pp_mk_campaigns where id = p_id;
  elsif p_what = 'banner' then delete from pp_mk_banners where id = p_id;
  elsif p_what = 'scheduled' then delete from pp_mk_scheduled where id = p_id and applied_at is null;
  else raise exception 'Unknown item'; end if;
  return admin_marketing();
end $$;
revoke execute on function public.admin_mk_delete(text, bigint) from public, anon;
grant execute on function public.admin_mk_delete(text, bigint) to authenticated;

create or replace function public.admin_mk_save_banner(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); bid bigint := nullif(p->>'id', '')::bigint; camp bigint := nullif(p->>'campaign_id', '')::bigint;
        devs text[] := coalesce(array(select jsonb_array_elements_text(p->'devices')), '{android,ios,desktop}');
        pgs text[] := coalesce(array(select jsonb_array_elements_text(p->'pages')), '{}');
        tgt text := nullif(btrim(coalesce(p->>'cta_target', '')), '');
begin
  if camp is not null and not exists (select 1 from pp_mk_campaigns where id = camp) then raise exception 'That campaign does not exist'; end if;
  if p->>'cta_kind' = 'voucher' then
    tgt := upper(tgt);
    if tgt is null or not exists (select 1 from pp_vouchers where code = tgt) then raise exception 'Pick a voucher code that exists'; end if;
  elsif p->>'cta_kind' = 'page' and (tgt is null or tgt !~ '^#/') then raise exception 'A page button needs an app page like #/store';
  elsif p->>'cta_kind' in ('none', 'app', 'store') then tgt := null;
  end if;
  if bid is null then
    insert into pp_mk_banners(campaign_id, name, title, body, cta_label, cta_kind, cta_target, placement, audience, devices, pages,
                              starts_at, ends_at, frequency, priority, active)
    values (camp, btrim(p->>'name'), btrim(p->>'title'), nullif(btrim(p->>'body'), ''), nullif(btrim(p->>'cta_label'), ''),
            coalesce(p->>'cta_kind', 'none'), tgt, coalesce(p->>'placement', 'popup'), coalesce(p->>'audience', 'all'), devs, pgs,
            (p->>'starts_at')::timestamptz, (p->>'ends_at')::timestamptz, coalesce(p->>'frequency', 'daily'),
            coalesce(nullif(p->>'priority', '')::int, 0), coalesce((p->>'active')::boolean, true)) returning id into bid;
  else
    update pp_mk_banners set campaign_id = camp, name = btrim(p->>'name'), title = btrim(p->>'title'), body = nullif(btrim(p->>'body'), ''),
      cta_label = nullif(btrim(p->>'cta_label'), ''), cta_kind = coalesce(p->>'cta_kind', 'none'), cta_target = tgt,
      placement = coalesce(p->>'placement', 'popup'), audience = coalesce(p->>'audience', 'all'), devices = devs, pages = pgs,
      starts_at = (p->>'starts_at')::timestamptz, ends_at = (p->>'ends_at')::timestamptz, frequency = coalesce(p->>'frequency', 'daily'),
      priority = coalesce(nullif(p->>'priority', '')::int, 0), active = coalesce((p->>'active')::boolean, true), updated_at = now()
    where id = bid;
    if not found then raise exception 'No such banner'; end if;
  end if;
  return admin_marketing();
exception when check_violation or invalid_datetime_format or not_null_violation then
  raise exception 'Check the banner: title 2 to 70 letters, text up to 200, button up to 30, and an end after the start';
end $$;
revoke execute on function public.admin_mk_save_banner(jsonb) from public, anon;
grant execute on function public.admin_mk_save_banner(jsonb) to authenticated;

create or replace function public.admin_mk_set_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value); n numeric;
begin
  if t = 'number' then n := (p_value #>> '{}')::numeric; end if;
  case p_key
    when 'android_app_source' then
      if t <> 'string' or (p_value #>> '{}') not in ('apk', 'play') then raise exception 'Pick APK or Google Play'; end if;
      if (p_value #>> '{}') = 'play' and coalesce(pp__setting('android_play_url') #>> '{}', '') !~ '^https://play\.google\.com/store/apps/details\?id=' then
        raise exception 'Save the Google Play link first';
      end if;
    when 'android_play_url' then
      if t = 'null' then null;
      elsif t <> 'string' or (p_value #>> '{}') !~ '^https://play\.google\.com/store/apps/details\?id=[A-Za-z0-9_.]{3,120}$' then
        raise exception 'Paste the app''s Google Play link, like https://play.google.com/store/apps/details?id=com.example.app';
      end if;
    when 'exam_timer_enabled', 'banners_enabled' then if t <> 'boolean' then raise exception 'Use on or off'; end if;
    when 'banner_daily_cap' then if t <> 'number' or n not between 0 and 10 or n <> trunc(n) then raise exception 'Use 0 to 10 popups a day'; end if;
    when 'bonus_monthly_cap' then if t <> 'number' or n not between 0 and 1000 or n <> trunc(n) then raise exception 'Use 0 to 1000'; end if;
    when 'invite_pay_reward' then if t <> 'number' or n not between 0 and 100 or n <> trunc(n) then raise exception 'Use 0 to 100 credits'; end if;
    when 'invite_pay_monthly_friends' then if t <> 'number' or n not between 0 and 50 or n <> trunc(n) then raise exception 'Use 0 to 50 friends'; end if;
    when 'invite_pay_after_days' then if t <> 'number' or n not between 0 and 60 or n <> trunc(n) then raise exception 'Use 0 to 60 days'; end if;
    when 'founder_offer' then
      if t <> 'object' or jsonb_typeof(p_value->'on') <> 'boolean' or (p_value->>'multiplier')::numeric not between 1 and 3 then
        raise exception 'Founder offer needs on/off, dates and a multiplier of 1 to 3';
      end if;
      perform (p_value->>'signup_from')::date, (p_value->>'signup_to')::date, (p_value->>'buy_by')::date;
    else raise exception 'Unknown setting %', p_key;
  end case;
  insert into pp_settings(key, value, is_public, updated_at, updated_by)
  values (p_key, p_value, p_key in ('android_app_source', 'android_play_url', 'exam_timer_enabled', 'banners_enabled', 'banner_daily_cap'), now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_marketing();
end $$;
revoke execute on function public.admin_mk_set_setting(text, jsonb) from public, anon;
grant execute on function public.admin_mk_set_setting(text, jsonb) to authenticated;

create or replace function public.admin_mk_schedule(p_key text, p_value jsonb, p_on date, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if p_on is null or p_on <= (now() at time zone 'Asia/Karachi')::date then raise exception 'Pick a date after today'; end if;
  insert into pp_mk_scheduled(key, value, apply_on, note, created_by) values (p_key, p_value, p_on, left(nullif(btrim(p_note), ''), 200), uid);
  return admin_marketing();
exception when check_violation then raise exception 'That setting can''t be scheduled';
end $$;
revoke execute on function public.admin_mk_schedule(text, jsonb, date, text) from public, anon;
grant execute on function public.admin_mk_schedule(text, jsonb, date, text) to authenticated;

-- Analytics between two dates: by banner, page, device and day, with sign-ups and purchases from first touch.
create or replace function public.admin_mk_analytics(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f date := coalesce(p_from, current_date - 29); t date := least(coalesce(p_to, current_date), f + 366);
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'from', f, 'to', t,
    'by_banner', coalesce((select jsonb_agg(x order by x.impressions desc) from (
       select d.banner_id, b.name, b.campaign_id,
              sum(n) filter (where kind = 'impression') impressions, sum(n) filter (where kind = 'click') clicks,
              sum(n) filter (where kind = 'dismiss') dismissals, sum(n) filter (where kind = 'apk_download') apk_downloads,
              sum(n) filter (where kind = 'store_click') store_clicks,
              (select count(*) from pp_mk_attribution a join auth.users u on u.id = a.user_id
                 where a.banner_id = d.banner_id and (u.created_at at time zone 'Asia/Karachi')::date between f and t) signups,
              (select count(distinct p.user_id) from pp_mk_attribution a join pp_payments p on p.user_id = a.user_id
                 where a.banner_id = d.banner_id and p.status = 'paid' and (p.created_at at time zone 'Asia/Karachi')::date between f and t) buyers
       from pp_mk_daily d left join pp_mk_banners b on b.id = d.banner_id
       where d.day between f and t group by d.banner_id, b.name, b.campaign_id) x), '[]'),
    'by_page', coalesce((select jsonb_agg(x) from (select page, kind, sum(n) n from pp_mk_daily where day between f and t group by 1, 2) x), '[]'),
    'by_device', coalesce((select jsonb_agg(x) from (select device, kind, sum(n) n from pp_mk_daily where day between f and t group by 1, 2) x), '[]'),
    'by_day', coalesce((select jsonb_agg(x order by x.day) from (select day, kind, sum(n) n from pp_mk_daily where day between f and t group by 1, 2) x), '[]'),
    'by_source', coalesce((select jsonb_agg(x) from (
       select coalesce(a.source, 'banner') source, count(*) signups,
              count(*) filter (where exists (select 1 from pp_payments p where p.user_id = a.user_id and p.status = 'paid')) buyers
       from pp_mk_attribution a join auth.users u on u.id = a.user_id
       where (u.created_at at time zone 'Asia/Karachi')::date between f and t group by 1) x), '[]'),
    'vouchers', coalesce((select jsonb_agg(x) from (
       select v.code, v.kind, v.amount, count(r.*) filter (where r.status in ('credited', 'used')) redeemed,
              count(r.*) filter (where r.status = 'held') waiting
       from pp_vouchers v left join pp_voucher_redemptions r on r.voucher_id = v.id
         and (r.created_at at time zone 'Asia/Karachi')::date between f and t
       group by v.id, v.code, v.kind, v.amount) x), '[]'));
end $$;
revoke execute on function public.admin_mk_analytics(date, date) from public, anon;
grant execute on function public.admin_mk_analytics(date, date) to authenticated;

-- 10. Nightly: scheduled settings, invite-pays rewards, counters older than 400 days.
create or replace function public.pp__marketing_nightly()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pp__apply_scheduled();
  perform pp__invite_pay_rewards();
  delete from pp_mk_daily where day < current_date - 400;
end $$;
revoke execute on function public.pp__marketing_nightly() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'pp-marketing-nightly') then perform cron.unschedule('pp-marketing-nightly'); end if;
    perform cron.schedule('pp-marketing-nightly', '5 19 * * *', 'select public.pp__marketing_nightly()');  -- 00:05 PKT
  end if;
end $$;
