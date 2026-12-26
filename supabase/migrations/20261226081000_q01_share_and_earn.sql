-- Q01: Share and earn (ledger 61; Sachal 26 Dec, joint plan "Build the joint plan").
-- A student posts a share card (story, reel or post) carrying their invite code, pastes the link and a screenshot, and
-- gets 3 credits for an accepted post (at most 15 a month, 2 posts a week). Friends who join with the code earn the
-- invite rewards that already exist. A post past 10,000 views can earn 15 more, only after an admin looks at it.
-- Checking: free checks first (16+, confirmed email, account age, link shape, link and picture never used before,
-- limits), then one AI look at the screenshot within its own daily and monthly spend caps; doubtful posts, and any
-- post when the AI is off or its cap is reached, wait in the Admin queue. Screenshots are private and deleted after
-- 30 days. These credits never add picture answers. Every number is editable in Admin > Marketing.

insert into public.pp_settings(key, value, is_public) values
  ('share_earn', '{"enabled": true, "post_credits": 3, "monthly_cap": 15, "weekly_posts": 2, "big_views": 10000, "big_credits": 15, "min_days": 2, "ai_daily_usd": 0.20, "ai_monthly_usd": 3}', false)
on conflict (key) do nothing;

create table if not exists public.pp_share_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'post' check (kind in ('post', 'big')),
  of_post uuid references public.pp_share_posts(id) on delete cascade,     -- a 10,000-view claim points at its post
  platform text not null check (platform in ('instagram', 'tiktok', 'youtube', 'facebook', 'story', 'other')),
  url text check (url is null or char_length(url) <= 300),
  url_key text,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  shot_path text,
  shot_deleted boolean not null default false,
  status text not null default 'checking' check (status in ('checking', 'waiting', 'accepted', 'rejected', 'reversed')),
  reason text check (reason is null or char_length(reason) <= 200),
  ai jsonb,
  ai_cost numeric(10, 5) not null default 0,
  views int,
  credits int not null default 0,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);
create unique index if not exists pp_share_url_once on public.pp_share_posts(url_key) where url_key is not null and kind = 'post' and status <> 'rejected';
create unique index if not exists pp_share_big_once on public.pp_share_posts(of_post) where kind = 'big' and status <> 'rejected';
create index if not exists pp_share_user on public.pp_share_posts(user_id, created_at desc);
create index if not exists pp_share_fp on public.pp_share_posts(fingerprint);
create index if not exists pp_share_waiting on public.pp_share_posts(created_at) where status = 'waiting';
alter table public.pp_share_posts enable row level security;
revoke all on public.pp_share_posts from anon, authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('share-proofs', 'share-proofs', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "share proofs: admins read" on storage.objects;
create policy "share proofs: admins read" on storage.objects for select to authenticated
  using (bucket_id = 'share-proofs' and public.pp_is_admin());
-- Students never upload here themselves: the share-check function stores the screenshot with the service key.

create or replace function public.pp__share_cfg(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(pp__setting('share_earn') ->> p_key, '')::numeric, p_default)
$$;
revoke execute on function public.pp__share_cfg(text, numeric) from public, anon, authenticated;

-- A link reduced to what identifies the post (no tracking bits), or null when it isn't a post link we know.
create or replace function public.pp__share_url_key(p_platform text, p_url text) returns text
language sql immutable as $$
  select case
    when p_platform = 'instagram' then (regexp_match(u, '^https://(?:www\.)?instagram\.com/(?:p|reel|reels)/([A-Za-z0-9_-]{5,40})'))[1]
    when p_platform = 'tiktok' then (regexp_match(u, '^https://(?:www\.|m\.)?tiktok\.com/@[A-Za-z0-9._]{1,40}/video/([0-9]{8,25})'))[1]
    when p_platform = 'youtube' then coalesce((regexp_match(u, '^https://(?:www\.|m\.)?youtube\.com/shorts/([A-Za-z0-9_-]{11})'))[1],
                                              (regexp_match(u, '^https://youtu\.be/([A-Za-z0-9_-]{11})'))[1])
    when p_platform = 'facebook' then (regexp_match(u, '^https://(?:www\.|m\.)?facebook\.com/(?:reel/|[A-Za-z0-9.]{1,60}/(?:posts|videos)/)([A-Za-z0-9]{5,40})'))[1]
  end
  -- Only the address part is lower-cased: post ids on Instagram, Facebook and YouTube are case-sensitive.
  from (select lower(coalesce(substring(t from '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*'), '')) || coalesce(substring(t from '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*(.*)$'), t) u
        from (select btrim(coalesce(p_url, '')) t) t0) x
$$;
revoke execute on function public.pp__share_url_key(text, text) from public, anon, authenticated;

create or replace function public.pp__share_why_not(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when coalesce((pp__setting('share_earn') ->> 'enabled')::boolean, false) is not true then 'off'
    when pp__is_minor(p_user) then 'under16'
    when not exists (select 1 from auth.users u where u.id = p_user and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)) then 'email'
    when (select created_at from auth.users where id = p_user) > now() - make_interval(days => pp__share_cfg('min_days', 2)::int) then 'new_account'
    when (select count(*) from pp_share_posts where user_id = p_user and kind = 'post' and status <> 'rejected' and created_at > now() - interval '7 days')
         >= pp__share_cfg('weekly_posts', 2) then 'weekly'
    when (select coalesce(sum(credits), 0) from pp_share_posts where user_id = p_user and created_at >= date_trunc('month', now()) and kind = 'post')
         >= pp__share_cfg('monthly_cap', 15) then 'monthly'
  end
$$;
revoke execute on function public.pp__share_why_not(uuid) from public, anon, authenticated;

create or replace function public.app_share_status() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return jsonb_build_object(
    'why_not', pp__share_why_not(uid),
    'post_credits', pp__share_cfg('post_credits', 3), 'monthly_cap', pp__share_cfg('monthly_cap', 15), 'weekly_posts', pp__share_cfg('weekly_posts', 2),
    'big_views', pp__share_cfg('big_views', 10000), 'big_credits', pp__share_cfg('big_credits', 15),
    'earned_month', (select coalesce(sum(credits), 0) from pp_share_posts where user_id = uid and created_at >= date_trunc('month', now())),
    'code', (select invite_code from pp_profiles where user_id = uid),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'platform', p.platform, 'status', p.status, 'reason', p.reason,
                                                           'credits', p.credits, 'created_at', p.created_at,
                                                           'big', (select b.status from pp_share_posts b where b.of_post = p.id and b.status <> 'rejected' limit 1))
                                        order by p.created_at desc)
                       from (select * from pp_share_posts where user_id = uid and kind = 'post' order by created_at desc limit 20) p), '[]'::jsonb));
end $$;
revoke execute on function public.app_share_status() from public, anon;
grant execute on function public.app_share_status() to authenticated;

-- share-check function: the free checks, then a row. Returns whether the AI may look (switch on, under both caps).
create or replace function public.srv_share_begin(p_user uuid, p_kind text, p_platform text, p_url text, p_fp text, p_of uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare why text; k text; pid uuid; spent_d numeric; spent_m numeric; ai_ok boolean; parent pp_share_posts;
begin
  perform 1 from pp_wallets where user_id = p_user for update;
  if p_kind = 'big' then
    select * into parent from pp_share_posts where id = p_of and user_id = p_user and kind = 'post' and status = 'accepted';
    if parent.id is null then return jsonb_build_object('ok', false, 'why', 'no_post'); end if;
    if exists (select 1 from pp_share_posts where of_post = p_of and kind = 'big' and status <> 'rejected') then return jsonb_build_object('ok', false, 'why', 'claimed'); end if;
    if pp__is_minor(p_user) then return jsonb_build_object('ok', false, 'why', 'under16'); end if;
  else
    why := pp__share_why_not(p_user);
    if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
    if p_platform not in ('instagram', 'tiktok', 'youtube', 'facebook', 'story', 'other') then return jsonb_build_object('ok', false, 'why', 'platform'); end if;
    if p_platform <> 'story' then
      k := pp__share_url_key(p_platform, p_url);
      if k is null then return jsonb_build_object('ok', false, 'why', 'link'); end if;
      k := p_platform || ':' || k;
      if exists (select 1 from pp_share_posts where url_key = k and kind = 'post' and status <> 'rejected') then return jsonb_build_object('ok', false, 'why', 'link_used'); end if;
    end if;
  end if;
  if p_fp !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'why', 'picture'); end if;
  if exists (select 1 from pp_share_posts where fingerprint = p_fp and status <> 'rejected') then return jsonb_build_object('ok', false, 'why', 'picture_used'); end if;
  select coalesce(sum(ai_cost) filter (where created_at > now() - interval '1 day'), 0), coalesce(sum(ai_cost) filter (where created_at >= date_trunc('month', now())), 0)
    into spent_d, spent_m from pp_share_posts where created_at >= least(date_trunc('month', now()), now() - interval '1 day');
  ai_ok := p_kind = 'post' and coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false)
           and spent_d < pp__share_cfg('ai_daily_usd', 0.20) and spent_m < pp__share_cfg('ai_monthly_usd', 3);
  insert into pp_share_posts(user_id, kind, of_post, platform, url, url_key, fingerprint, status, ai_cost)
  values (p_user, p_kind, case when p_kind = 'big' then p_of end, case when p_kind = 'big' then parent.platform else p_platform end,
          case when p_kind = 'big' then parent.url else left(btrim(p_url), 300) end, case when p_kind = 'post' then k end, p_fp,
          case when ai_ok then 'checking' else 'waiting' end, case when ai_ok then 0.002 else 0 end)   -- an estimate held until the real cost
  returning id into pid;
  return jsonb_build_object('ok', true, 'post_id', pid, 'ai', ai_ok, 'code', (select invite_code from pp_profiles where user_id = p_user));
end $$;
revoke execute on function public.srv_share_begin(uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.srv_share_begin(uuid, text, text, text, text, uuid) to service_role;

-- Credits for a post: within the monthly share cap and the lifetime reward total.
create or replace function public.pp__share_pay(p_post uuid, p_amount int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare p pp_share_posts; month_used int; life_used int; give int;
begin
  select * into p from pp_share_posts where id = p_post for update;
  if p.id is null or p.credits > 0 then return 0; end if;
  select coalesce(sum(credits), 0) into month_used from pp_share_posts where user_id = p.user_id and kind = 'post' and created_at >= date_trunc('month', now());
  select coalesce(sum(delta), 0) into life_used from pp_credit_ledger where user_id = p.user_id and (kind = 'reward' or (kind = 'bonus' and source_ref like 'share:%'));
  give := least(p_amount, pp__setting_int('reward_lifetime_cap', 150) - life_used,
                case when p.kind = 'post' then pp__share_cfg('monthly_cap', 15)::int - month_used else p_amount end);
  if give <= 0 then return 0; end if;
  if pp__credit(p.user_id, give, 'bonus', 'share:' || p.id, p_note) is null then return 0; end if;
  update pp_share_posts set credits = give where id = p.id;
  return give;
end $$;
revoke execute on function public.pp__share_pay(uuid, int, text) from public, anon, authenticated;

-- After the AI look (or when it could not run). Clear posts are accepted; anything doubtful waits for an admin.
create or replace function public.srv_share_finish(p_post uuid, p_path text, p_ai jsonb, p_cost numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p pp_share_posts; good boolean; got int := 0;
begin
  select * into p from pp_share_posts where id = p_post for update;
  if p.id is null or p.status not in ('checking', 'waiting') then return jsonb_build_object('ok', false); end if;
  update pp_share_posts set shot_path = case when p_path ~ ('^' || p.user_id::text || '/[0-9a-f-]{36}\.jpg$') then p_path end,
    ai = case when jsonb_typeof(p_ai) = 'object' then p_ai end,
    ai_cost = case when p_cost is not null and p_cost >= 0 and p_cost < 1 then p_cost else ai_cost end,   -- no cost reported: keep the estimate
    views = case when (p_ai ->> 'views') ~ '^[0-9]{1,10}$' then least((p_ai ->> 'views')::bigint, 2000000000)::int end
  where id = p.id;
  good := p.kind = 'post' and jsonb_typeof(p_ai) = 'object' and (p_ai ->> 'about_app')::boolean is true and (p_ai ->> 'code_visible')::boolean is true
          and (p_ai ->> 'card_or_name_visible')::boolean is true and coalesce((p_ai ->> 'injection')::boolean, false) is false
          and coalesce((p_ai ->> 'confidence')::numeric, 0) >= 0.7;
  if good then
    update pp_share_posts set status = 'accepted', decided_at = now() where id = p.id;
    got := pp__share_pay(p.id, pp__share_cfg('post_credits', 3)::int, 'Shared CAIE Cracker');
    return jsonb_build_object('ok', true, 'status', 'accepted', 'credits', got);
  end if;
  update pp_share_posts set status = 'waiting',
    reason = case when p.kind = 'big' then 'An admin checks 10,000-view claims.' when p_ai is null then 'Waiting for a person to check it.'
                  else 'We couldn''t confirm it automatically, so a person will check it.' end
  where id = p.id;
  return jsonb_build_object('ok', true, 'status', 'waiting');
end $$;
revoke execute on function public.srv_share_finish(uuid, text, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.srv_share_finish(uuid, text, jsonb, numeric) to service_role;

-- ---------- Admin ----------
create or replace function public.admin_share_queue() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'platform', p.platform, 'url', p.url, 'shot_path', case when not p.shot_deleted then p.shot_path end,
        'ai', p.ai, 'views', p.views, 'created_at', p.created_at, 'user', pr.username, 'code', pr.invite_code) order by p.created_at)
      from (select * from pp_share_posts where status = 'waiting' order by created_at limit 50) p left join pp_profiles pr on pr.user_id = p.user_id), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'platform', p.platform, 'status', p.status, 'credits', p.credits,
        'created_at', p.created_at, 'user', pr.username) order by p.created_at desc)
      from (select * from pp_share_posts where status in ('accepted', 'reversed') order by created_at desc limit 30) p left join pp_profiles pr on pr.user_id = p.user_id), '[]'::jsonb),
    'stats', (select jsonb_build_object('posts_30d', count(*) filter (where kind = 'post'), 'accepted_30d', count(*) filter (where kind = 'post' and status = 'accepted'),
        'credits_30d', coalesce(sum(credits), 0), 'ai_cost_30d', round(coalesce(sum(ai_cost), 0), 3), 'views_30d', coalesce(sum(views) filter (where kind = 'post' and status = 'accepted'), 0),
        'waiting', count(*) filter (where status = 'waiting')) from pp_share_posts where created_at > now() - interval '30 days'),
    'settings', pp__setting('share_earn'));
end $$;
revoke execute on function public.admin_share_queue() from public, anon;
grant execute on function public.admin_share_queue() to authenticated;

create or replace function public.admin_share_decide(p_post uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); p pp_share_posts; b pp_share_posts; amt int;
begin
  select * into p from pp_share_posts where id = p_post for update;
  if p.id is null then raise exception 'No such post'; end if;
  if p_action = 'accept' then
    if p.status <> 'waiting' then raise exception 'Only waiting posts can be accepted'; end if;
    update pp_share_posts set status = 'accepted', decided_at = now(), decided_by = uid, reason = left(nullif(btrim(p_note), ''), 200) where id = p.id;
    amt := case when p.kind = 'big' then pp__share_cfg('big_credits', 15)::int else pp__share_cfg('post_credits', 3)::int end;
    perform pp__share_pay(p.id, amt, case when p.kind = 'big' then 'Your post passed 10,000 views' else 'Shared CAIE Cracker' end);
  elsif p_action = 'reject' then
    if p.status not in ('waiting', 'checking') then raise exception 'Only waiting posts can be turned down'; end if;
    update pp_share_posts set status = 'rejected', decided_at = now(), decided_by = uid,
      reason = coalesce(left(nullif(btrim(p_note), ''), 200), 'This post didn''t meet the rules for share credits.') where id = p.id;
  elsif p_action = 'reverse' then
    if p.status <> 'accepted' then raise exception 'Only accepted posts can be reversed'; end if;
    update pp_share_posts set status = 'reversed', decided_at = now(), decided_by = uid,
      reason = coalesce(left(nullif(btrim(p_note), ''), 200), 'Credits taken back: the post wasn''t genuine.') where id = p.id;
    -- A fake post loses its views reward too.
    for b in select * from pp_share_posts where (id = p.id or (of_post = p.id and status = 'accepted')) order by kind desc loop
      if b.id <> p.id then update pp_share_posts set status = 'reversed', decided_at = now(), decided_by = uid, reason = 'The post it was for wasn''t genuine.' where id = b.id; end if;
      if b.credits > 0 then
        perform pp__credit(b.user_id, -least(b.credits, coalesce((select balance from pp_wallets where user_id = b.user_id), 0)), 'reversal', 'share_reverse:' || b.id, 'Share credits taken back');
      end if;
    end loop;
  else raise exception 'Unknown action';
  end if;
  return admin_share_queue();
end $$;
revoke execute on function public.admin_share_decide(uuid, text, text) from public, anon;
grant execute on function public.admin_share_decide(uuid, text, text) to authenticated;

create or replace function public.admin_share_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); k text; lim jsonb := '{"post_credits": [0, 50], "monthly_cap": [0, 200], "weekly_posts": [0, 20], "big_views": [1000, 10000000],
  "big_credits": [0, 200], "min_days": [0, 60], "ai_daily_usd": [0, 5], "ai_monthly_usd": [0, 50]}';
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Bad settings'; end if;
  for k in select jsonb_object_keys(p) loop
    if k = 'enabled' then
      if jsonb_typeof(p->k) <> 'boolean' then raise exception 'enabled must be on or off'; end if;
    elsif lim ? k then
      if jsonb_typeof(p->k) <> 'number' or (p->>k)::numeric not between (lim->k->>0)::numeric and (lim->k->>1)::numeric then
        raise exception '% must be between % and %', k, lim->k->>0, lim->k->>1;
      end if;
    else raise exception 'Unknown setting %', k;
    end if;
  end loop;
  update pp_settings set value = value || p, updated_at = now(), updated_by = uid where key = 'share_earn';
  return admin_share_queue();
end $$;
revoke execute on function public.admin_share_settings(jsonb) from public, anon;
grant execute on function public.admin_share_settings(jsonb) to authenticated;

-- Screenshots go after 30 days. The nightly proof clean-up removes the files this lists, then marks them gone.
create or replace function public.srv_share_expire() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('delete_paths', coalesce(jsonb_agg(shot_path), '[]'::jsonb))
  from (select shot_path from pp_share_posts where shot_path is not null and not shot_deleted
          and created_at < now() - interval '30 days'
        union   -- files left behind by a deleted account go on the same day as everyone else's
        select o.name from storage.objects o where o.bucket_id = 'share-proofs' and o.created_at < now() - interval '30 days'
        limit 1000) x
$$;
revoke execute on function public.srv_share_expire() from public, anon, authenticated;
grant execute on function public.srv_share_expire() to service_role;

create or replace function public.srv_share_deleted(p_paths text[]) returns int
language sql security definer set search_path = public as $$
  with u as (update pp_share_posts set shot_deleted = true where shot_path = any(p_paths) and not shot_deleted returning 1)
  select count(*)::int from u
$$;
revoke execute on function public.srv_share_deleted(text[]) from public, anon, authenticated;
grant execute on function public.srv_share_deleted(text[]) to service_role;
