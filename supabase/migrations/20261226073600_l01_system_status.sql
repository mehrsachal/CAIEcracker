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
