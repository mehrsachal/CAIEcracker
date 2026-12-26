-- Applied to live as one migration (20261226080855) on 26 Dec: P01 limits, pitches, sign-up guard; S03 support ways to pay.
-- P01: picture answer limits, upgrade pitches, throwaway sign-up block and phone checks (final release, 26 Dec).

-- ======================= picture answers per plan (ledger 57) =======================
-- Sachal, 26 Dec: "Limit picture answers as per plan with zero for free users". Each paid plan or pack carries a number
-- of picture answers, editable in Admin > Payments. A pack adds its number once when paid; a monthly plan gives its number
-- each billing period. Credits from vouchers, sign-up or rewards never add picture answers. Admins are exempt (testing).
alter table public.pp_plans add column if not exists photo_answers int not null default 0 check (photo_answers between 0 and 1000);
update public.pp_plans set photo_answers = case id when 'monthly' then 30 when 'exam-pack' then 25 when 'starter' then 5 end
where id in ('monthly', 'exam-pack', 'starter') and photo_answers = 0;

create table if not exists public.pp_photo_grants (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount int not null check (amount between 0 and 1000),
  source text not null check (char_length(source) <= 140),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, source)
);
alter table public.pp_photo_grants enable row level security;
revoke all on public.pp_photo_grants from anon, authenticated;
alter table public.pp_ai_checks add column if not exists photo_grant bigint references public.pp_photo_grants(id) on delete set null;
create index if not exists pp_ai_checks_photo_grant on public.pp_ai_checks(photo_grant) where photo_grant is not null;

-- A paid pack adds its picture answers (test payments and subscriptions don't; the plan's period does that).
create or replace function public.pp__photo_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if new.kind = 'pack' then
    select photo_answers into n from pp_plans where id = new.plan_id;
    if coalesce(n, 0) > 0 then
      insert into pp_photo_grants(user_id, amount, source) values (new.user_id, n, 'pay:' || left(new.stripe_ref, 120))
      on conflict (user_id, source) do nothing;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.pp__photo_on_payment() from public, anon, authenticated;
drop trigger if exists pp_photo_on_payment on public.pp_payments;
create trigger pp_photo_on_payment after insert on public.pp_payments for each row execute function public.pp__photo_on_payment();

-- An active monthly plan gives its picture answers for the current period (made when first needed).
create or replace function public.pp__photo_sync(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select sb.current_period_end, pl.photo_answers into s from pp_subscriptions sb join pp_plans pl on pl.id = sb.plan_id
  where sb.user_id = p_uid and sb.status in ('active', 'trialing') and sb.current_period_end > now();
  if s.current_period_end is not null and coalesce(s.photo_answers, 0) > 0 then
    insert into pp_photo_grants(user_id, amount, source, expires_at)
    values (p_uid, s.photo_answers, 'sub:' || to_char(s.current_period_end at time zone 'UTC', 'YYYY-MM-DD'), s.current_period_end)
    on conflict (user_id, source) do nothing;
  end if;
end $$;
revoke execute on function public.pp__photo_sync(uuid) from public, anon, authenticated;

-- What is left on each grant: its number less the picture checks that used it and didn't fail.
create or replace function public.pp__photo_grants_left(p_uid uuid)
returns table(id bigint, left_n int, expires_at timestamptz, source text)
language sql stable security definer set search_path = public as $$
  select g.id, greatest(g.amount - (select count(*) from pp_ai_checks c where c.photo_grant = g.id and c.status in ('pending', 'done', 'replaced'))::int, 0),
         g.expires_at, g.source
  from pp_photo_grants g where g.user_id = p_uid and (g.expires_at is null or g.expires_at > now())
$$;
revoke execute on function public.pp__photo_grants_left(uuid) from public, anon, authenticated;

-- Takes one picture answer, soonest to run out first. Null when none is left.
create or replace function public.pp__photo_take(p_uid uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare gid bigint;
begin
  perform pp__photo_sync(p_uid);
  perform 1 from pp_photo_grants where user_id = p_uid for update;
  select x.id into gid from pp__photo_grants_left(p_uid) x where x.left_n > 0 order by x.expires_at nulls last, x.id limit 1;
  return gid;
end $$;
revoke execute on function public.pp__photo_take(uuid) from public, anon, authenticated;

create or replace function public.app_photo_status() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if exists (select 1 from pp_admins where user_id = uid) then return jsonb_build_object('exempt', true, 'left', null); end if;
  perform pp__photo_sync(uid);
  return jsonb_build_object('exempt', false,
    'left', coalesce((select sum(left_n) from pp__photo_grants_left(uid)), 0),
    'plan_left', coalesce((select sum(left_n) from pp__photo_grants_left(uid) where source like 'sub:%'), 0),
    'renews_at', (select min(expires_at) from pp__photo_grants_left(uid) where source like 'sub:%'),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'photo_answers', photo_answers) order by sort, id)
                       from pp_plans where active and photo_answers > 0), '[]'::jsonb));
end $$;
revoke execute on function public.app_photo_status() from public, anon;
grant execute on function public.app_photo_status() to authenticated;

-- ======================= upgrade pitches (ledger 58) =======================
-- Upgrade banners are ordinary marketing banners with placement 'upgrade' and the feature they pitch, so Admin edits
-- them in Marketing and the same counters (shown, tapped, closed, bought) apply. Prices come from the plans table,
-- never from the banner text. Under-16s see no selling: they get a plain "not on the free plan" line.
-- Never for paper scans or study aids (not features here), and never on a timed paper or support screen (the app).
alter table public.pp_mk_banners add column if not exists feature text check (feature is null or feature in ('photo_answers', 'ai_checks', 'daily_limit', 'good_result', 'last_credit'));
alter table public.pp_mk_banners drop constraint if exists pp_mk_banners_placement_check;
alter table public.pp_mk_banners add constraint pp_mk_banners_placement_check check (placement in ('popup', 'top_bar', 'home_card', 'upgrade'));

insert into public.pp_mk_banners(name, title, body, cta_label, cta_kind, placement, audience, starts_at, ends_at, frequency, priority, active, feature)
select v.name, v.title, v.body, 'See plans', 'store', 'upgrade', 'free', now(), timestamptz '2028-12-31', v.freq, 0, true, v.feature
from (values
  ('Upgrade: picture answers', 'Answer with a photo of your working', 'Snap your written answer and get it marked. Picture answers come with paid plans and packs; typing your answer stays free.', 'always', 'photo_answers'),
  ('Upgrade: AI checks', 'Keep getting your answers marked', 'You''ve used your credits. A pack or the monthly plan adds credits for AI marking.', 'always', 'ai_checks'),
  ('Upgrade: daily questions', 'Practise more each day', 'You''ve reached today''s free questions. Paid plans open more questions every day.', 'always', 'daily_limit'),
  ('Upgrade: good result', 'Nice work. Want to go further?', 'Paid plans add AI marking credits, picture answers and more questions a day.', 'daily', 'good_result'),
  ('Upgrade: last credit', 'That was your last credit', 'A pack or the monthly plan adds more credits for AI marking.', 'daily', 'last_credit')
) as v(name, title, body, freq, feature)
where not exists (select 1 from public.pp_mk_banners b where b.placement = 'upgrade' and b.feature = v.feature);

create or replace function public.app_upgrade_pitch(p_feature text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); b pp_mk_banners; paid boolean;
begin
  if uid is null or p_feature not in ('photo_answers', 'ai_checks', 'daily_limit', 'good_result', 'last_credit') then return null; end if;
  if pp__is_minor(uid) then return jsonb_build_object('minor', true, 'feature', p_feature); end if;
  paid := exists (select 1 from pp_subscriptions where user_id = uid and status in ('active', 'trialing') and current_period_end > now());
  -- moments are only for students without a plan
  if paid and p_feature in ('good_result', 'last_credit') then return null; end if;
  select * into b from pp_mk_banners where placement = 'upgrade' and feature = p_feature and active and now() between starts_at and ends_at
    and (audience = 'all' or audience = 'signed_in' or (audience = 'free' and not paid) or (audience = 'paid' and paid))
  order by priority desc, id limit 1;
  if b.id is null then return null; end if;
  return jsonb_build_object('banner_id', b.id, 'feature', p_feature, 'title', b.title, 'body', b.body, 'cta_label', b.cta_label,
    'frequency', b.frequency,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'credits', credits, 'price_cents', price_cents,
                                                           'currency', currency, 'provider', provider, 'photo_answers', photo_answers) order by sort, id)
                       from pp_plans where active and (p_feature <> 'photo_answers' or photo_answers > 0)), '[]'::jsonb));
end $$;
revoke execute on function public.app_upgrade_pitch(text) from public, anon;
grant execute on function public.app_upgrade_pitch(text) to authenticated;

-- ======================= throwaway sign-ups (ledger 59) =======================
-- Sachal, 26 Dec: "I don't want free unlimited signups on disposable emails". The before-user-created hook (switched on
-- in Supabase > Authentication > Hooks) refuses disposable domains, a second account on the same Gmail inbox (dots and
-- +tags), and too many new accounts from one connection in an hour (gentle: whole schools share one connection).
create table if not exists public.pp_disposable_domains (
  domain text primary key check (domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  added_by uuid,
  created_at timestamptz not null default now()
);
alter table public.pp_disposable_domains enable row level security;
revoke all on public.pp_disposable_domains from anon, authenticated;
insert into public.pp_disposable_domains(domain)
select unnest(array['mailinator.com','guerrillamail.com','guerrillamail.net','guerrillamail.org','guerrillamail.biz','guerrillamail.de','grr.la',
  'sharklasers.com','spam4.me','10minutemail.com','10minutemail.net','20minutemail.com','temp-mail.org','temp-mail.io','tempmail.com','tempmail.net',
  'tempmailo.com','tempail.com','tempr.email','tmpmail.org','tmpmail.net','yopmail.com','yopmail.net','yopmail.fr','trashmail.com','trashmail.de',
  'getnada.com','nada.email','dispostable.com','maildrop.cc','throwawaymail.com','fakeinbox.com','mintemail.com','emailondeck.com','mohmal.com',
  'burnermail.io','moakt.com','mailnesia.com','mytemp.email','1secmail.com','1secmail.org','1secmail.net','mailcatch.com','inboxkitten.com',
  'getairmail.com','fakemail.net','emailfake.com','dropmail.me','mail.tm','mailpoof.com','tempinbox.com','spamgourmet.com','mailnull.com',
  'discard.email','discardmail.com','harakirimail.com','mailforspam.com','spambox.us','incognitomail.org','anonbox.net','mvrht.net','33mail.com',
  'tempmailaddress.com','throwam.com','luxusmail.org','minuteinbox.com','emailtemporanea.com','correotemporal.org','wegwerfmail.de','einrot.com',
  'trbvm.com','cuvox.de','dayrep.com','fleckens.hu','gustr.com','jourrapide.com','rhyta.com','superrito.com','teleworm.us','armyspy.com',
  'byom.de','spamex.com','mailexpire.com','tempemail.net','hidemail.de','zetmail.com','vomoto.com','kurzepost.de','objectmail.com','proxymail.eu',
  'rcpt.at','trash-mail.com','wegwerfemail.de','sofimail.com','owlymail.com','tempmail.dev','tempmail.plus','mail7.io','emltmp.com','linshiyouxiang.net'])
on conflict (domain) do nothing;

-- Never blockable: big providers and school domains.
create or replace function public.pp__domain_protected(p_domain text) returns boolean
language sql immutable as $$
  select lower(p_domain) in ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com',
                             'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com')
      or lower(p_domain) ~ '(\.edu|\.edu\.[a-z]{2}|\.ac\.[a-z]{2}|\.sch\.[a-z]{2}|\.k12\.[a-z]{2}\.us)$'
$$;
revoke execute on function public.pp__domain_protected(text) from public, anon, authenticated;

-- One inbox, one key: Gmail ignores dots and +tags; every provider here ignores +tags and case.
create or replace function public.pp__email_key(p_email text) returns text
language sql immutable as $$
  select case when d in ('gmail.com', 'googlemail.com') then replace(split_part(l, '+', 1), '.', '') || '@gmail.com'
              else split_part(l, '+', 1) || '@' || d end
  from (select lower(split_part(btrim(coalesce(p_email, '')), '@', 1)) l, lower(split_part(btrim(coalesce(p_email, '')), '@', 2)) d) x
$$;
revoke execute on function public.pp__email_key(text) from public, anon, authenticated;

create table if not exists public.pp_email_keys (
  key text primary key,
  user_id uuid not null references auth.users(id) on delete cascade
);
create index if not exists pp_email_keys_user on public.pp_email_keys(user_id);
alter table public.pp_email_keys enable row level security;
revoke all on public.pp_email_keys from anon, authenticated;

create or replace function public.pp__email_key_save() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is not null and position('@' in new.email) > 1 then
    delete from pp_email_keys where user_id = new.id;
    insert into pp_email_keys(key, user_id) values (pp__email_key(new.email), new.id) on conflict (key) do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.pp__email_key_save() from public, anon, authenticated;
drop trigger if exists pp_email_key_save on auth.users;
create trigger pp_email_key_save after insert or update of email on auth.users for each row execute function public.pp__email_key_save();
insert into public.pp_email_keys(key, user_id) select pp__email_key(email), id from auth.users where email like '%@%' order by created_at
on conflict (key) do nothing;

create table if not exists public.pp_signup_blocks (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  reason text not null check (reason in ('disposable', 'same_inbox', 'too_many', 'phone_country')),
  domain text,
  conn text   -- a one-way hash of the connection, never the address itself
);
create index if not exists pp_signup_blocks_at on public.pp_signup_blocks(at desc);
alter table public.pp_signup_blocks enable row level security;
revoke all on public.pp_signup_blocks from anon, authenticated;
create table if not exists public.pp_signup_seen (
  conn text not null, at timestamptz not null default now()
);
create index if not exists pp_signup_seen_conn on public.pp_signup_seen(conn, at desc);
alter table public.pp_signup_seen enable row level security;
revoke all on public.pp_signup_seen from anon, authenticated;

insert into public.pp_settings(key, value, is_public) values
  ('signup_conn_hourly_limit', '25', false),
  ('signup_hook_seen_at', 'null', false),
  ('turnstile_site_key', '""', true)
on conflict (key) do nothing;

create or replace function public.pp_hook_before_user_created(event jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare em text := lower(btrim(coalesce(event->'user'->>'email', ''))); dom text; ip text := coalesce(event->'metadata'->>'ip_address', '');
        v_conn text; lim int := pp__setting_int('signup_conn_hourly_limit', 25);
begin
  update pp_settings set value = to_jsonb(now()), updated_at = now() where key = 'signup_hook_seen_at';
  v_conn := case when ip <> '' then encode(sha256(convert_to('cc-signup:' || ip, 'UTF8')), 'hex') end;
  if em <> '' then
    dom := split_part(em, '@', 2);
    if not pp__domain_protected(dom) and exists (select 1 from pp_disposable_domains d where dom = d.domain or dom like '%.' || d.domain) then
      insert into pp_signup_blocks(reason, domain, conn) values ('disposable', dom, v_conn);
      return jsonb_build_object('error', jsonb_build_object('http_code', 400,
        'message', 'Please sign up with your usual email address. Temporary email addresses can''t be used for CAIE Cracker.'));
    end if;
    if exists (select 1 from pp_email_keys where key = pp__email_key(em)) then
      insert into pp_signup_blocks(reason, domain, conn) values ('same_inbox', dom, v_conn);
      return jsonb_build_object('error', jsonb_build_object('http_code', 400,
        'message', 'An account already uses this email inbox. Sign in instead, or reset your password.'));
    end if;
  end if;
  if v_conn is not null then
    if (select count(*) from pp_signup_seen where pp_signup_seen.conn = v_conn and at > now() - interval '1 hour') >= lim then
      insert into pp_signup_blocks(reason, domain, conn) values ('too_many', dom, v_conn);
      return jsonb_build_object('error', jsonb_build_object('http_code', 429,
        'message', 'Lots of accounts were just made from this connection. Please try again in an hour.'));
    end if;
    insert into pp_signup_seen(conn) values (v_conn);
    delete from pp_signup_seen where at < now() - interval '1 day';
  end if;
  delete from pp_signup_blocks where at < now() - interval '90 days';
  return '{}'::jsonb;
end $$;
revoke execute on function public.pp_hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.pp_hook_before_user_created(jsonb) to supabase_auth_admin;

create or replace function public.admin_signup_guard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'hook_seen_at', pp__setting('signup_hook_seen_at') #>> '{}',
    'conn_hourly_limit', pp__setting_int('signup_conn_hourly_limit', 25),
    'turnstile_on', coalesce(pp__setting('turnstile_site_key') #>> '{}', '') <> '',
    'domains', coalesce((select jsonb_agg(domain order by domain) from pp_disposable_domains), '[]'::jsonb),
    'blocked_7d', coalesce((select jsonb_object_agg(reason, n) from (select reason, count(*) n from pp_signup_blocks where at > now() - interval '7 days' group by reason) x), '{}'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'reason', reason, 'domain', domain) order by at desc)
                        from (select * from pp_signup_blocks order by at desc limit 30) b), '[]'::jsonb));
end $$;
revoke execute on function public.admin_signup_guard() from public, anon;
grant execute on function public.admin_signup_guard() to authenticated;

create or replace function public.admin_disposable_domain(p_domain text, p_add boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); d text := lower(btrim(coalesce(p_domain, '')));
begin
  d := regexp_replace(d, '^.*@', '');
  if d !~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' then raise exception 'Type a domain like example.com'; end if;
  if p_add then
    if pp__domain_protected(d) then raise exception 'That is a main email provider or a school domain, so it can''t be blocked.'; end if;
    insert into pp_disposable_domains(domain, added_by) values (d, uid) on conflict (domain) do nothing;
  else
    delete from pp_disposable_domains where domain = d;
  end if;
  return admin_signup_guard();
end $$;
revoke execute on function public.admin_disposable_domain(text, boolean) from public, anon;
grant execute on function public.admin_disposable_domain(text, boolean) to authenticated;

-- ======================= phone checks, built off (ledger 60) =======================
-- Off until Admin switches it on and a gateway is plugged into the send-sms function (Supabase > Authentication >
-- Hooks > Send SMS). One phone number, one account (Supabase keeps phones unique). Limits stop paid-message abuse:
-- allowed countries, messages per number a day, a daily cap on all messages, and the bot check must be on.
insert into public.pp_settings(key, value, is_public) values
  ('phone_signup_enabled', 'false', true),
  ('phone_countries', '["92"]', false),
  ('phone_per_number_day', '3', false),
  ('phone_daily_cap', '200', false),
  ('phone_bot_check_confirmed', 'false', false),
  ('sms_gateway', '"none"', false)
on conflict (key) do nothing;

create table if not exists public.pp_sms_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  phone_hash text not null,
  country text,
  sent boolean not null,
  reason text check (reason is null or char_length(reason) <= 40)
);
create index if not exists pp_sms_log_phone on public.pp_sms_log(phone_hash, at desc);
create index if not exists pp_sms_log_at on public.pp_sms_log(at desc);
alter table public.pp_sms_log enable row level security;
revoke all on public.pp_sms_log from anon, authenticated;

-- Called by send-sms before any message goes out. Stores only a hash of the number.
create or replace function public.srv_sms_allow(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'); h text; cc text; why text;
begin
  h := encode(sha256(convert_to('cc-phone:' || ph, 'UTF8')), 'hex');
  select c into cc from jsonb_array_elements_text(coalesce(pp__setting('phone_countries'), '[]'::jsonb)) c where ph like c || '%' limit 1;
  why := case
    when coalesce((pp__setting('phone_signup_enabled') #>> '{}')::boolean, false) is not true then 'off'
    when coalesce((pp__setting('phone_bot_check_confirmed') #>> '{}')::boolean, false) is not true then 'no_bot_check'
    when length(ph) not between 8 and 15 then 'bad_number'
    when cc is null then 'country'
    when (select count(*) from pp_sms_log where phone_hash = h and sent and at > now() - interval '1 day') >= pp__setting_int('phone_per_number_day', 3) then 'number_limit'
    when (select count(*) from pp_sms_log where sent and at > now() - interval '1 day') >= pp__setting_int('phone_daily_cap', 200) then 'daily_cap'
    when coalesce(pp__setting('sms_gateway') #>> '{}', 'none') = 'none' then 'no_gateway'
  end;
  insert into pp_sms_log(phone_hash, country, sent, reason) values (h, cc, why is null, why);
  delete from pp_sms_log where at < now() - interval '90 days';
  return jsonb_build_object('ok', why is null, 'reason', why, 'gateway', pp__setting('sms_gateway') #>> '{}');
end $$;
revoke execute on function public.srv_sms_allow(text) from public, anon, authenticated;
grant execute on function public.srv_sms_allow(text) to service_role;

create or replace function public.admin_phone_checks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'enabled', coalesce((pp__setting('phone_signup_enabled') #>> '{}')::boolean, false),
    'gateway', pp__setting('sms_gateway') #>> '{}',
    'bot_check_confirmed', coalesce((pp__setting('phone_bot_check_confirmed') #>> '{}')::boolean, false),
    'countries', pp__setting('phone_countries'),
    'per_number_day', pp__setting_int('phone_per_number_day', 3),
    'daily_cap', pp__setting_int('phone_daily_cap', 200),
    'sent_today', (select count(*) from pp_sms_log where sent and at > now() - interval '1 day'),
    'refused_7d', coalesce((select jsonb_object_agg(reason, n) from (select reason, count(*) n from pp_sms_log where not sent and at > now() - interval '7 days' group by reason) x), '{}'::jsonb));
end $$;
revoke execute on function public.admin_phone_checks() from public, anon;
grant execute on function public.admin_phone_checks() to authenticated;

-- the AI check start now checks picture answers
create or replace function public.srv_ai_begin(p_user uuid, p_pq integer, p_answer text, p_photo boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare g bigint; mx numeric; cost int; cid uuid := gen_random_uuid(); n_hour int; n_day int; lim int; stale record; subj text;
begin
  for stale in select id, user_id, credits from pp_ai_checks
               where status = 'pending' and created_at < now() - interval '4 minutes' for update skip locked loop
    update pp_ai_checks set status = 'failed', error = 'timed out', finished_at = now() where id = stale.id;
    if stale.credits > 0 then perform pp__credit(stale.user_id, stale.credits, 'refund', stale.id::text, 'Refund: AI check timed out'); end if;
  end loop;

  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  select pq.subject_code into subj from qb_past_questions pq where pq.id = p_pq;
  if subj is null or not pp__subject_open(subj, p_user)
     or not exists (select 1 from pp_served s where s.user_id = p_user and s.past_question_id = p_pq and s.served_at > now() - interval '12 hours') then
    raise exception 'no_question' using errcode = 'P0001';
  end if;
  perform 1 from pp_wallets where user_id = p_user for update;
  if exists (select 1 from pp_ai_checks where user_id = p_user and status = 'pending') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  lim := pp__setting_int('ai_hourly_limit', 10);
  select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into n_hour, n_day from pp_ai_checks where user_id = p_user and created_at > now() - interval '1 day';
  if n_hour >= lim or n_day >= pp__setting_int('ai_daily_user_limit', 40) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;
  if (select count(*) from pp_ai_checks where status = 'done' and created_at > now() - interval '1 day') >= pp__setting_int('ai_daily_global_limit', 500) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;

  select coalesce(nullif(pq.marks, 0), nullif(c.marks, 0), 1) into mx
  from qb_past_questions pq join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
  where pq.id = p_pq limit 1;
  if mx is null then raise exception 'no_question' using errcode = 'P0001'; end if;

  cost := case when mx >= pp__setting_int('ai_large_marks', 5) then pp__setting_int('ai_cost_large', 2)
               else pp__setting_int('ai_cost_small', 1) end;
  -- Picture answers come only with paid plans and packs (Sachal, 26 Dec: zero for free accounts). Checked here,
  -- before any AI cost; a check that fails gives its picture answer back (only pending and done checks count).
  if coalesce(p_photo, false) and not exists (select 1 from pp_admins where user_id = p_user) then
    g := pp__photo_take(p_user);
    if g is null then raise exception 'photo_limit' using errcode = 'P0001'; end if;
  end if;
  insert into pp_ai_checks(id, user_id, past_question_id, answer_text, had_photo, credits, marks_max, photo_grant)
  values (cid, p_user, p_pq, left(p_answer, 8000), coalesce(p_photo, false), cost, mx, g);
  if cost > 0 then
    perform pp__credit(p_user, -cost, 'ai_check', cid::text, 'AI marking check');
  end if;
  return jsonb_build_object('check_id', cid, 'cost', cost, 'marks_max', mx,
                            'model', pp__setting('ai_model') #>> '{}', 'effort', pp__setting('ai_effort') #>> '{}');
end $function$;
revoke execute on function public.srv_ai_begin(uuid, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.srv_ai_begin(uuid, integer, text, boolean) to service_role;

create or replace function public.admin_mk_save_banner(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); bid bigint := nullif(p->>'id', '')::bigint; camp bigint := nullif(p->>'campaign_id', '')::bigint;
        devs text[] := coalesce(array(select jsonb_array_elements_text(p->'devices')), '{android,ios,desktop}');
        pgs text[] := coalesce(array(select jsonb_array_elements_text(p->'pages')), '{}');
        tgt text := nullif(btrim(coalesce(p->>'cta_target', '')), '');
begin
  if p->>'placement' = 'upgrade' and coalesce(p->>'feature', '') not in ('photo_answers', 'ai_checks', 'daily_limit', 'good_result', 'last_credit') then
    raise exception 'An upgrade banner needs the feature it pitches';
  end if;
  if camp is not null and not exists (select 1 from pp_mk_campaigns where id = camp) then raise exception 'That campaign does not exist'; end if;
  if p->>'cta_kind' = 'voucher' then
    tgt := upper(tgt);
    if tgt is null or not exists (select 1 from pp_vouchers where code = tgt) then raise exception 'Pick a voucher code that exists'; end if;
  elsif p->>'cta_kind' = 'page' and (tgt is null or tgt !~ '^#/') then raise exception 'A page button needs an app page like #/store';
  elsif p->>'cta_kind' in ('none', 'app', 'store') then tgt := null;
  end if;
  if bid is null then
    insert into pp_mk_banners(campaign_id, name, title, body, cta_label, cta_kind, cta_target, placement, audience, devices, pages,
                              starts_at, ends_at, frequency, priority, active, feature)
    values (camp, btrim(p->>'name'), btrim(p->>'title'), nullif(btrim(p->>'body'), ''), nullif(btrim(p->>'cta_label'), ''),
            coalesce(p->>'cta_kind', 'none'), tgt, coalesce(p->>'placement', 'popup'), coalesce(p->>'audience', 'all'), devs, pgs,
            (p->>'starts_at')::timestamptz, (p->>'ends_at')::timestamptz, coalesce(p->>'frequency', 'daily'),
            coalesce(nullif(p->>'priority', '')::int, 0), coalesce((p->>'active')::boolean, true),
            case when p->>'placement' = 'upgrade' then p->>'feature' end) returning id into bid;
  else
    update pp_mk_banners set campaign_id = camp, name = btrim(p->>'name'), title = btrim(p->>'title'), body = nullif(btrim(p->>'body'), ''),
      cta_label = nullif(btrim(p->>'cta_label'), ''), cta_kind = coalesce(p->>'cta_kind', 'none'), cta_target = tgt,
      placement = coalesce(p->>'placement', 'popup'), audience = coalesce(p->>'audience', 'all'), devices = devs, pages = pgs,
      starts_at = (p->>'starts_at')::timestamptz, ends_at = (p->>'ends_at')::timestamptz, frequency = coalesce(p->>'frequency', 'daily'),
      priority = coalesce(nullif(p->>'priority', '')::int, 0), active = coalesce((p->>'active')::boolean, true), updated_at = now(),
      feature = case when p->>'placement' = 'upgrade' then p->>'feature' end
    where id = bid;
    if not found then raise exception 'No such banner'; end if;
  end if;
  return admin_marketing();
exception when check_violation or invalid_datetime_format or not_null_violation then
  raise exception 'Check the banner: title 2 to 70 letters, text up to 200, button up to 30, and an end after the start';
end $$;
revoke execute on function public.admin_mk_save_banner(jsonb) from public, anon;
grant execute on function public.admin_mk_save_banner(jsonb) to authenticated;

create or replace function public.app_mk_track(p_events jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare e jsonb; b bigint; k text; pg text; dv text; d date := (now() at time zone 'Asia/Karachi')::date;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 20 then return; end if;
  for e in select * from jsonb_array_elements(p_events) loop
    k := e->>'kind'; pg := e->>'page'; dv := e->>'device';
    continue when k not in ('impression', 'click', 'dismiss', 'apk_download', 'store_click', 'purchase')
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

-- For the System map: what is switched on at sign-up (names and yes/no only).
create or replace function public.srv_signup_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'bot_check', coalesce(pp__setting('turnstile_site_key') #>> '{}', '') <> '',
    'guard_seen', coalesce(pp__setting('signup_hook_seen_at') #>> '{}', '') <> '',
    'phone_on', coalesce((pp__setting('phone_signup_enabled') #>> '{}')::boolean, false),
    'gateway', coalesce(pp__setting('sms_gateway') #>> '{}', 'none') <> 'none')
$$;
revoke execute on function public.srv_signup_state() from public, anon, authenticated;
grant execute on function public.srv_signup_state() to service_role;

-- Admin > Sign-up: the settings for the guard and phone checks. Phone can't go on until the bot check is on.
create or replace function public.admin_signup_set(p_key text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value);
begin
  case p_key
    when 'signup_conn_hourly_limit' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 3 and 1000 then raise exception 'Use 3 to 1000 new accounts an hour'; end if;
    when 'turnstile_site_key' then
      if t <> 'string' or (p_value #>> '{}') !~ '^[0-9A-Za-z_-]{0,80}$' then raise exception 'Paste the Turnstile site key (letters, numbers, - and _), or leave it empty'; end if;
    when 'phone_signup_enabled', 'phone_bot_check_confirmed' then
      if t <> 'boolean' then raise exception 'Use on or off'; end if;
      if p_key = 'phone_signup_enabled' and (p_value #>> '{}')::boolean
         and coalesce((pp__setting('phone_bot_check_confirmed') #>> '{}')::boolean, false) is not true then
        raise exception 'Switch on the bot check in Supabase first, then confirm it here';
      end if;
    when 'phone_countries' then
      if t <> 'array' or jsonb_array_length(p_value) not between 1 and 20
         or exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[1-9][0-9]{0,3}$') then
        raise exception 'List country codes like ["92"]';
      end if;
    when 'phone_per_number_day' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 10 then raise exception 'Use 1 to 10 codes a number a day'; end if;
    when 'phone_daily_cap' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 100000 then raise exception 'Use 0 to 100000 messages a day'; end if;
    else raise exception 'Unknown setting %', p_key;
  end case;
  update pp_settings set value = p_value, updated_at = now(), updated_by = uid where key = p_key;
  return admin_signup_guard() || jsonb_build_object('phone', admin_phone_checks());
end $$;
revoke execute on function public.admin_signup_set(text, jsonb) from public, anon;
grant execute on function public.admin_signup_set(text, jsonb) to authenticated;

-- The sign-in page learns whether to show the bot check (public site key) and phone sign-up.
create or replace function public.app_signin_options()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'google', coalesce((select value = 'true'::jsonb from pp_settings where key = 'google_signin'), false),
    'turnstile', coalesce(pp__setting('turnstile_site_key') #>> '{}', ''),
    'phone', coalesce((pp__setting('phone_signup_enabled') #>> '{}')::boolean, false)
             and coalesce(pp__setting('sms_gateway') #>> '{}', 'none') <> 'none');
$$;
revoke execute on function public.app_signin_options() from public;
grant execute on function public.app_signin_options() to anon, authenticated;
-- Support: the help page on paying says what the Store doesn't take (AI test, 26 Dec 2026). An admin's own edit is kept.
update public.pp_support_articles set updated_at = now(), body = replace(body, 'and everyone else pays by card through Stripe.', 'and everyone else pays by card through Stripe. The Store doesn''t take cash, Bitcoin or other cryptocurrency.')
where slug = 'buy' and body like '%and everyone else pays by card through Stripe.%' and body not like '%cryptocurrency%';
