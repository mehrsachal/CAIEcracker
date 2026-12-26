-- Group D (quiz and marking), part 2: "Explain like I'm exhausted" (B11) and "Ask about this question" (G11).
-- Both run through the ai-mark edge function (mode 'help') with the same OpenRouter key and guardrails.
-- Answers are cached per question, kind and language, so only the first student pays; everyone after gets the
-- cached answer free. Each student has a daily cap (cached answers count too, so the cache can't be scraped).
-- Raw request rows are rolled up into daily totals and deleted after 30 days.

create table if not exists public.pp_ai_help_cache (
  past_question_id integer not null,
  kind text not null check (kind in ('explain', 'ask_what', 'ask_start', 'ask_why', 'ask_mistake', 'ask_own')),
  lang text not null check (lang in ('en', 'ur')),
  ask_hash text not null default '' check (ask_hash ~ '^[0-9a-f]{0,64}$'),
  body text not null check (length(body) <= 4000),
  model text,
  hits integer not null default 0,
  hidden boolean not null default false,   -- admin can hide a bad answer; the next request makes a new one
  created_at timestamptz not null default now(),
  primary key (past_question_id, kind, lang, ask_hash)
);
alter table public.pp_ai_help_cache enable row level security;
revoke all on public.pp_ai_help_cache from anon, authenticated;

create table if not exists public.pp_ai_help_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  past_question_id integer not null,
  kind text not null,
  lang text not null,
  ask_hash text not null default '',
  status text not null default 'pending' check (status in ('pending', 'done', 'failed', 'cached')),
  credits integer not null default 0,
  model text,
  input_tokens integer,
  output_tokens integer,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists pp_ai_help_log_user on public.pp_ai_help_log(user_id, created_at desc);
create index if not exists pp_ai_help_log_day on public.pp_ai_help_log(created_at);
alter table public.pp_ai_help_log enable row level security;
revoke all on public.pp_ai_help_log from anon, authenticated;

create table if not exists public.pp_ai_help_daily (
  day date not null, kind text not null, lang text not null,
  requests integer not null default 0, generated integer not null default 0, cached integer not null default 0,
  failed integer not null default 0, credits integer not null default 0,
  input_tokens bigint not null default 0, output_tokens bigint not null default 0,
  primary key (day, kind, lang)
);
alter table public.pp_ai_help_daily enable row level security;
revoke all on public.pp_ai_help_daily from anon, authenticated;

insert into public.pp_settings(key, value, is_public) values
  ('ai_help_enabled', 'true', true),
  ('ai_help_cost', '1', true),             -- credits for an answer nobody has asked for yet; cached answers are free
  ('ai_help_daily_limit', '15', true),     -- help requests per student per day, cached ones included
  ('ai_help_global_daily', '300', false),  -- new answers made per day across everyone (cost backstop)
  ('ai_help_effort', '"low"', false)
on conflict (key) do nothing;

create or replace function public.pp__help_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare stale record;
begin
  for stale in select id, user_id, credits from pp_ai_help_log
               where status = 'pending' and created_at < now() - interval '3 minutes' for update skip locked loop
    update pp_ai_help_log set status = 'failed', error = 'timed out', finished_at = now() where id = stale.id;
    if stale.credits > 0 then perform pp__credit(stale.user_id, stale.credits, 'refund', 'help:' || stale.id, 'Refund: AI help timed out'); end if;
  end loop;
end $$;
revoke execute on function public.pp__help_sweep() from public, anon, authenticated;

-- Starts a help request: returns the cached answer (free) or charges and records a pending row.
create or replace function public.srv_help_begin(p_user uuid, p_pq integer, p_kind text, p_lang text, p_hash text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); hit pp_ai_help_cache; cost int; n_day int; v_hash text := coalesce(p_hash, '');
begin
  perform pp__help_sweep();
  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true
     or coalesce((pp__setting('ai_help_enabled') #>> '{}')::boolean, true) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  if p_kind not in ('explain', 'ask_what', 'ask_start', 'ask_why', 'ask_mistake', 'ask_own') or p_lang not in ('en', 'ur')
     or v_hash !~ '^[0-9a-f]{0,64}$' or ((p_kind = 'ask_own') <> (v_hash <> '')) then
    raise exception 'bad_request' using errcode = 'P0001';
  end if;
  if not pp__can_see_part(p_user, p_pq) then raise exception 'no_question' using errcode = 'P0001'; end if;

  perform 1 from pp_wallets where user_id = p_user for update;
  select count(*) into n_day from pp_ai_help_log where user_id = p_user and created_at > now() - interval '1 day';
  if n_day >= pp__setting_int('ai_help_daily_limit', 15) then raise exception 'help_limit' using errcode = 'P0001'; end if;

  select * into hit from pp_ai_help_cache
  where past_question_id = p_pq and kind = p_kind and lang = p_lang and ask_hash = v_hash and not hidden;
  if hit.body is not null then
    insert into pp_ai_help_log(id, user_id, past_question_id, kind, lang, ask_hash, status, credits, finished_at)
    values (v_id, p_user, p_pq, p_kind, p_lang, v_hash, 'cached', 0, now());
    update pp_ai_help_cache set hits = hits + 1
    where past_question_id = p_pq and kind = p_kind and lang = p_lang and ask_hash = v_hash;
    return jsonb_build_object('cached', true, 'body', hit.body, 'cost', 0);
  end if;

  if exists (select 1 from pp_ai_help_log where user_id = p_user and status = 'pending') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  if (select count(*) from pp_ai_help_log where status in ('pending', 'done') and created_at > now() - interval '1 day')
     >= pp__setting_int('ai_help_global_daily', 300) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;
  cost := greatest(pp__setting_int('ai_help_cost', 1), 0);
  insert into pp_ai_help_log(id, user_id, past_question_id, kind, lang, ask_hash, credits)
  values (v_id, p_user, p_pq, p_kind, p_lang, v_hash, cost);
  if cost > 0 then perform pp__credit(p_user, -cost, 'ai_check', 'help:' || v_id, 'AI help for a question'); end if;
  return jsonb_build_object('cached', false, 'log_id', v_id, 'cost', cost,
    'model', pp__setting('ai_model') #>> '{}', 'effort', coalesce(pp__setting('ai_help_effort') #>> '{}', 'low'));
end $$;
revoke execute on function public.srv_help_begin(uuid, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.srv_help_begin(uuid, integer, text, text, text) to service_role;

create or replace function public.srv_help_finish(p_log uuid, p_ok boolean, p_body text, p_model text,
                                                  p_in integer, p_out integer, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l pp_ai_help_log; bal int;
begin
  select * into l from pp_ai_help_log where id = p_log for update;
  if l.id is null or l.status <> 'pending' then raise exception 'help not pending'; end if;
  if p_ok and length(coalesce(p_body, '')) between 1 and 4000 then
    insert into pp_ai_help_cache(past_question_id, kind, lang, ask_hash, body, model)
    values (l.past_question_id, l.kind, l.lang, l.ask_hash, p_body, p_model)
    on conflict (past_question_id, kind, lang, ask_hash) do update
      set body = excluded.body, model = excluded.model, hidden = false, created_at = now()
      where pp_ai_help_cache.hidden;
    update pp_ai_help_log set status = 'done', model = p_model, input_tokens = p_in, output_tokens = p_out, finished_at = now()
    where id = p_log;
  else
    update pp_ai_help_log set status = 'failed', model = p_model, input_tokens = p_in, output_tokens = p_out,
           error = left(coalesce(p_error, 'empty answer'), 300), finished_at = now() where id = p_log;
    if l.credits > 0 then perform pp__credit(l.user_id, l.credits, 'refund', 'help:' || l.id, 'Refund: AI help failed'); end if;
  end if;
  select balance into bal from pp_wallets where user_id = l.user_id;
  return jsonb_build_object('credits', coalesce(bal, 0));
end $$;
revoke execute on function public.srv_help_finish(uuid, boolean, text, text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.srv_help_finish(uuid, boolean, text, text, integer, integer, text) to service_role;

-- Nightly: recompute the last 31 days of totals from the raw rows, then drop raw rows older than 30 days.
create or replace function public.pp__help_rollup() returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into pp_ai_help_daily(day, kind, lang, requests, generated, cached, failed, credits, input_tokens, output_tokens)
  select (created_at at time zone 'utc')::date, kind, lang, count(*),
         count(*) filter (where status = 'done'), count(*) filter (where status = 'cached'),
         count(*) filter (where status = 'failed'), coalesce(sum(credits) filter (where status = 'done'), 0),
         coalesce(sum(input_tokens), 0), coalesce(sum(output_tokens), 0)
  from pp_ai_help_log
  where created_at >= (now() at time zone 'utc')::date - 31 and created_at < (now() at time zone 'utc')::date
  group by 1, 2, 3
  on conflict (day, kind, lang) do update set requests = excluded.requests, generated = excluded.generated,
    cached = excluded.cached, failed = excluded.failed, credits = excluded.credits,
    input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens;
  delete from pp_ai_help_log where created_at < now() - interval '30 days' and status <> 'pending';
end $$;
revoke execute on function public.pp__help_rollup() from public, anon, authenticated;

-- pg_cron is not enabled on the project yet (25 Dec). Once it is, this schedules the rollup at 00:20 UTC.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-help-rollup', '20 0 * * *', 'select public.pp__help_rollup()');
  end if;
end $$;

-- ---------- admin ----------
create or replace function public.admin_quiz_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}') from pp_settings where key in
      ('ai_help_enabled', 'ai_help_cost', 'ai_help_daily_limit', 'ai_help_global_daily', 'ai_help_effort',
       'ai_recheck_effort', 'ai_recheck_tries', 'report_daily_limit', 'study_aids_enabled')),
    'help_today', (select jsonb_build_object('requests', count(*), 'generated', count(*) filter (where status = 'done'),
        'cached', count(*) filter (where status = 'cached'), 'failed', count(*) filter (where status = 'failed'),
        'input_tokens', coalesce(sum(input_tokens), 0), 'output_tokens', coalesce(sum(output_tokens), 0))
      from pp_ai_help_log where created_at >= (now() at time zone 'utc')::date),
    'help_30d', (select jsonb_build_object('requests', coalesce(sum(requests), 0), 'generated', coalesce(sum(generated), 0),
        'cached', coalesce(sum(cached), 0), 'input_tokens', coalesce(sum(input_tokens), 0), 'output_tokens', coalesce(sum(output_tokens), 0))
      from pp_ai_help_daily where day >= (now() at time zone 'utc')::date - 30),
    'cache_size', (select count(*) from pp_ai_help_cache),
    'rechecks_7d', (select count(*) from pp_ai_checks where recheck_of is not null and created_at > now() - interval '7 days'),
    'open_reports', (select count(*) from pp_mark_reports where status = 'open'));
end $$;
revoke execute on function public.admin_quiz_overview() from public, anon;
grant execute on function public.admin_quiz_overview() to authenticated;

-- Settings for this group live in their own setter, so admin_set_setting stays as migration 18 left it.
create or replace function public.admin_set_quiz_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value); n numeric;
begin
  if t = 'number' then n := (p_value #>> '{}')::numeric; end if;
  case p_key
    when 'ai_help_enabled', 'study_aids_enabled' then if t <> 'boolean' then raise exception 'must be true or false'; end if;
    when 'ai_help_cost' then if t <> 'number' or n not between 0 and 100 or n <> trunc(n) then raise exception 'cost must be 0 to 100 credits'; end if;
    when 'ai_help_daily_limit' then if t <> 'number' or n not between 0 and 1000 or n <> trunc(n) then raise exception 'limit must be 0 to 1000'; end if;
    when 'ai_help_global_daily' then if t <> 'number' or n not between 1 and 100000 or n <> trunc(n) then raise exception 'limit must be 1 to 100000'; end if;
    when 'ai_recheck_tries' then if t <> 'number' or n not between 1 and 5 or n <> trunc(n) then raise exception 'tries must be 1 to 5'; end if;
    when 'report_daily_limit' then if t <> 'number' or n not between 1 and 100 or n <> trunc(n) then raise exception 'limit must be 1 to 100'; end if;
    when 'ai_help_effort', 'ai_recheck_effort' then
      if t <> 'string' or (p_value #>> '{}') not in ('low', 'medium', 'high') then raise exception 'effort must be low, medium or high'; end if;
    else raise exception 'Unknown setting %', p_key;
  end case;
  update pp_settings set value = p_value, updated_at = now(), updated_by = uid where key = p_key;
  if not found then
    insert into pp_settings(key, value, is_public, updated_at, updated_by)
    values (p_key, p_value, p_key in ('ai_help_enabled', 'ai_help_cost', 'ai_help_daily_limit', 'study_aids_enabled'), now(), uid);
  end if;
  return admin_quiz_overview();
end $$;
revoke execute on function public.admin_set_quiz_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_quiz_setting(text, jsonb) to authenticated;

-- Admin can hide a cached answer that turned out wrong; the next student's request makes a fresh one.
create or replace function public.admin_hide_help(p_pq integer, p_kind text, p_lang text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pp__require_admin();
  update pp_ai_help_cache set hidden = true where past_question_id = p_pq and (p_kind is null or kind = p_kind)
    and (p_lang is null or lang = p_lang);
  get diagnostics n = row_count;
  return jsonb_build_object('hidden', n);
end $$;
revoke execute on function public.admin_hide_help(integer, text, text) from public, anon;
grant execute on function public.admin_hide_help(integer, text, text) to authenticated;
