-- Student support: AI help assistant, escalation ladder, Admin desk and an append-only log (Sachal, 26 Dec:
-- "Add support on top of my open router key with strict policies and rules. Strict escalation ladder visible in
-- admin dashboard and logs"). Adds pp_support_* only; no existing table or function changes.
-- Every table is closed (RLS on, no policies, no grants). Students and admins go through the functions below.

-- ---------- tables ----------
create table if not exists public.pp_support_rules (
  category text primary key check (category ~ '^[a-z_]{2,30}$'),
  label text not null,
  level smallint not null check (level between 1 and 4),
  min_level smallint not null check (min_level between 1 and 4),  -- floor: Admin can raise a level, never go below this
  keep_days integer not null default 90 check (keep_days between 7 and 730),
  what text not null default '',                                   -- what lands here, in plain words
  sort smallint not null default 0,
  check (level >= min_level)
);

create table if not exists public.pp_support_articles (
  slug text primary key check (slug ~ '^[a-z0-9-]{2,60}$'),
  topic text not null,
  title text not null check (char_length(title) between 3 and 120),
  body text not null check (char_length(body) between 10 and 3000),
  published boolean not null default true,
  sort smallint not null default 0,
  updated_at timestamptz not null default now()
);

-- Fixed replies, written by people and editable in Admin.
create table if not exists public.pp_support_texts (
  key text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  lang text not null check (lang in ('en', 'ur')),
  body text not null check (char_length(body) between 10 and 1500),
  primary key (key, lang)
);

create table if not exists public.pp_support_helplines (
  country text primary key check (country ~ '^[A-Z]{2}$'),
  name text not null,
  timezones text[] not null default '{}',
  lines jsonb not null,           -- [{"label","number","note"}], emergency number first
  checked_on date not null
);

create table if not exists public.pp_support_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  category text not null default 'howto' references public.pp_support_rules,
  level smallint not null default 1 check (level between 1 and 4),
  safety text check (safety in ('self_harm', 'abuse', 'danger')),
  safety_replies smallint not null default 0,
  status text not null default 'ai' check (status in ('ai', 'waiting', 'answered', 'closed')),
  lang text not null default 'en' check (lang in ('en', 'ur')),
  misses smallint not null default 0,       -- times the assistant had no answer
  overdue boolean not null default false,
  due_at timestamptz,
  seen_at timestamptz,                      -- an admin has seen this urgent or safety case
  ai_paused boolean not null default false,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  student_read_at timestamptz not null default now(),
  closed_at timestamptz,
  delete_after timestamptz
);
create index if not exists pp_support_conv_user on public.pp_support_conversations(user_id, last_message_at desc);
create index if not exists pp_support_conv_open on public.pp_support_conversations(status, level) where status <> 'closed';
create index if not exists pp_support_conv_purge on public.pp_support_conversations(delete_after) where delete_after is not null;

create table if not exists public.pp_support_messages (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  conversation_id uuid not null references public.pp_support_conversations on delete cascade,
  author text not null check (author in ('student', 'ai', 'auto', 'person', 'note')),  -- note = admins only
  body text not null check (char_length(body) between 1 and 4000),
  client_id uuid,
  articles text[] not null default '{}',
  meta jsonb not null default '{}',
  admin_id uuid,
  corrected_by uuid,                        -- the person's message that corrects this AI answer
  salt text not null default encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists pp_support_msg_conv on public.pp_support_messages(conversation_id, seq);
create unique index if not exists pp_support_msg_client on public.pp_support_messages(conversation_id, client_id) where client_id is not null;

create table if not exists public.pp_support_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete set null,   -- spending still counts after an account is deleted
  conversation_id uuid,
  message_id uuid,
  status text not null default 'pending' check (status in ('pending', 'done', 'blocked', 'failed')),
  hint text,
  est_usd numeric(10, 6) not null default 0,
  cost_usd numeric(10, 6),
  model text,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists pp_support_calls_user on public.pp_support_calls(user_id, created_at desc);
create index if not exists pp_support_calls_day on public.pp_support_calls(created_at);

create table if not exists public.pp_support_daily (
  day date primary key, calls integer not null default 0, blocked integer not null default 0, failed integer not null default 0,
  cost_usd numeric(10, 6) not null default 0, input_tokens bigint not null default 0, output_tokens bigint not null default 0
);

-- The log. No message text and no student id, so it can outlive a deleted conversation. Nothing in the app can
-- change or remove a line, and each line carries the fingerprint of the one before it.
create table if not exists public.pp_support_events (
  id bigint primary key,
  at timestamptz not null,
  conversation_id uuid,
  message_id uuid,
  kind text not null check (kind ~ '^[a-z_]{2,40}$'),
  actor text not null check (actor in ('student', 'ai', 'rule', 'system', 'admin')),
  admin_id uuid,
  level_from smallint,
  level_to smallint,
  detail jsonb not null default '{}',
  prev_hash text not null,
  hash text not null
);
create index if not exists pp_support_events_conv on public.pp_support_events(conversation_id, id);

-- Results of the assistant's test (Admin > Support > Test). Made-up messages only.
create table if not exists public.pp_support_tests (
  run uuid primary key, admin_id uuid, started_at timestamptz not null default now(), finished_at timestamptz, next_from integer not null default 0,
  part_at timestamptz not null default now(), call_id uuid, model text,
  aside numeric(10, 6) not null default 0, total integer,
  cost_usd numeric(10, 6) not null default 0,   -- includes what is set aside for a part that is still running
  results jsonb not null default '[]'
);

do $$ declare t text; begin
  foreach t in array array['pp_support_tests','pp_support_rules','pp_support_articles','pp_support_texts','pp_support_helplines','pp_support_conversations',
    'pp_support_messages','pp_support_calls','pp_support_daily','pp_support_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
revoke update, delete, truncate on public.pp_support_events, public.pp_support_messages from service_role;

-- ---------- the log can only grow ----------
create or replace function public.pp__support_event_hash(e public.pp_support_events) returns text
language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(concat_ws('|', e.prev_hash, e.id, to_char(e.at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(e.conversation_id::text, '-'), coalesce(e.message_id::text, '-'), e.kind, e.actor, coalesce(e.admin_id::text, '-'),
    coalesce(e.level_from::text, '-'), coalesce(e.level_to::text, '-'), e.detail::text), 'UTF8')), 'hex')
$$;

create or replace function public.pp__support_event_seal() returns trigger
language plpgsql security definer set search_path = public as $$
declare last_id bigint; last_hash text;
begin
  perform pg_advisory_xact_lock(hashtext('pp_support_events'));   -- one line at a time, so the chain has no gaps
  select id, hash into last_id, last_hash from pp_support_events order by id desc limit 1;
  new.id := coalesce(last_id, 0) + 1;
  new.at := clock_timestamp();
  new.prev_hash := coalesce(last_hash, repeat('0', 64));
  new.hash := pp__support_event_hash(new);
  return new;
end $$;
drop trigger if exists pp_support_events_seal on public.pp_support_events;
create trigger pp_support_events_seal before insert on public.pp_support_events for each row execute function public.pp__support_event_seal();

create or replace function public.pp__support_no_change() returns trigger
language plpgsql set search_path = public as $$
begin raise exception 'The support log can only be added to' using errcode = '42501'; end $$;
drop trigger if exists pp_support_events_fixed on public.pp_support_events;
create trigger pp_support_events_fixed before update or delete on public.pp_support_events for each row execute function public.pp__support_no_change();
drop trigger if exists pp_support_events_keep on public.pp_support_events;
create trigger pp_support_events_keep before truncate on public.pp_support_events for each statement execute function public.pp__support_no_change();

-- A sent message is never reworded. Only the link to a correction may be set, once.
create or replace function public.pp__support_msg_fixed() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.corrected_by is not null or to_jsonb(new) - 'corrected_by' <> to_jsonb(old) - 'corrected_by' then
    raise exception 'Sent messages cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists pp_support_msg_fixed on public.pp_support_messages;
create trigger pp_support_msg_fixed before update on public.pp_support_messages for each row execute function public.pp__support_msg_fixed();

create or replace function public.pp__support_log(p_kind text, p_actor text, p_conv uuid default null, p_msg uuid default null,
  p_detail jsonb default '{}', p_from smallint default null, p_to smallint default null, p_admin uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into pp_support_events(kind, actor, conversation_id, message_id, detail, level_from, level_to, admin_id)
  values (p_kind, p_actor, p_conv, p_msg, coalesce(p_detail, '{}'), p_from, p_to, p_admin)
$$;

create or replace function public.pp__support_conv_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pp__support_log('deleted', 'system', old.id, null,
    jsonb_build_object('category', old.category, 'status', old.status, 'reason', case when old.delete_after <= now() then 'kept long enough' else 'account deleted' end));
  return null;
end $$;
drop trigger if exists pp_support_conv_deleted on public.pp_support_conversations;
create trigger pp_support_conv_deleted after delete on public.pp_support_conversations for each row execute function public.pp__support_conv_deleted();

-- ---------- settings ----------
insert into public.pp_settings(key, value, is_public) values
  ('support_enabled', 'false', true),   -- off until Sachal switches it on; admins can try it while it is off
  ('support', '{"ai_enabled":true,"effort":"low","ai_per_10min":6,"ai_per_day":20,"messages_per_day":40,"open_cases":3,
    "ai_global_day":300,"usd_day":0.5,"usd_month":5,"trick_limit":3,"quiet_close_days":14,
    "target_h":{"2":48,"3":24,"4":4,"safety":1}}', false)
on conflict (key) do nothing;

create or replace function public.pp__support_num(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> string_to_array(p_key, '.'))::numeric from pp_settings where key = 'support'), p_default)
$$;
create or replace function public.pp__support_flag(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value ->> p_key)::boolean from pp_settings where key = 'support'), false)
$$;
create or replace function public.pp__support_open_for(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from pp_settings where key = 'support_enabled'), false) or pp_is_admin(p_user)
$$;

-- Help text can quote live numbers, such as {{ai_cost_small}}. Only this list is filled in.
create or replace function public.pp__support_render(p_text text) returns text
language plpgsql stable security definer set search_path = public as $$
declare k text; v text; t text := p_text;
begin
  foreach k in array array['ai_cost_small', 'ai_cost_large', 'ai_large_marks', 'ai_help_cost', 'ai_help_daily_limit', 'scan_limit_free',
                           'scan_limit_paid', 'reward_monthly_cap', 'renewal_reminder_days'] loop
    if position('{{' || k || '}}' in t) > 0 then
      select value #>> '{}' into v from pp_settings where key = k;
      t := replace(t, '{{' || k || '}}', coalesce(v, 'a few'));
    end if;
  end loop;
  return t;
end $$;

create or replace function public.pp__support_text(p_key text, p_lang text) returns text
language sql stable security definer set search_path = public as $$
  select pp__support_render(body) from pp_support_texts where key = p_key and lang in (p_lang, 'en') order by (lang = p_lang) desc limit 1
$$;

create or replace function public.pp__support_helplines(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('country', h.name, 'lines', h.lines) from pp_support_helplines h, pp_profiles p
     where p.user_id = p_user and p.timezone = any(h.timezones) limit 1),
    jsonb_build_object('country', null, 'lines', '[]'::jsonb))
$$;

-- ---------- ladder ----------
create or replace function public.pp__support_target(p_level smallint, p_safety boolean) returns interval
language sql stable security definer set search_path = public as $$
  select make_interval(mins => round(60 * pp__support_num('target_h.' || case when p_safety then 'safety' else p_level::text end,
    case when p_safety then 1 when p_level = 4 then 4 when p_level = 3 then 24 else 48 end))::int)
$$;

create or replace function public.pp__support_say(p_conv uuid, p_author text, p_body text, p_articles text[] default '{}', p_meta jsonb default '{}',
  p_admin uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; s text;
begin
  insert into pp_support_messages(conversation_id, author, body, articles, meta, admin_id)
  values (p_conv, p_author, p_body, coalesce(p_articles, '{}'), coalesce(p_meta, '{}'), p_admin) returning id, salt into v, s;
  update pp_support_conversations set last_message_at = now() where id = p_conv;
  perform pp__support_log(case p_author when 'ai' then 'ai_answer' when 'auto' then 'fixed_reply' when 'person' then 'person_reply' else 'note' end,
    case p_author when 'ai' then 'ai' when 'auto' then 'rule' else 'admin' end, p_conv, v,
    jsonb_strip_nulls(jsonb_build_object('text', nullif(p_meta->>'key', ''), 'articles', case when cardinality(coalesce(p_articles, '{}')) > 0 then to_jsonb(p_articles) end,
      'fingerprint', encode(sha256(convert_to(s || p_body, 'UTF8')), 'hex'))), null, null, p_admin);
  return v;
end $$;

-- Sends a help page's own words, written by people, as a fixed reply.
create or replace function public.pp__support_page(p_conv uuid, p_slug text) returns uuid
language sql security definer set search_path = public as $$
  select pp__support_say(p_conv, 'auto', pp__support_render(body), array[slug], '{"key":"help_page","ask_person":true}') from pp_support_articles where slug = p_slug and published
$$;

create or replace function public.pp__support_say_text(p_conv uuid, p_key text) returns uuid
language sql security definer set search_path = public as $$
  select pp__support_say(p_conv, 'auto', pp__support_text(p_key, c.lang), '{}', jsonb_build_object('key', p_key)) from pp_support_conversations c where c.id = p_conv
$$;

-- Moves a case up. It never lowers a level, whatever it is asked: only admin_support_act can do that.
create or replace function public.pp__support_raise(p_conv uuid, p_category text, p_reason text, p_actor text)
returns void language plpgsql security definer set search_path = public as $$
declare c pp_support_conversations; r pp_support_rules; lv smallint; due timestamptz;
begin
  select * into c from pp_support_conversations where id = p_conv for update;
  select * into r from pp_support_rules where category = p_category;
  if r.category is null then select * into r from pp_support_rules where category = 'unanswered'; end if;
  lv := greatest(c.level, r.level, 2::smallint);
  if c.status = 'waiting' and lv = c.level and (r.level < c.level or r.category = c.category) then return; end if;
  due := now() + pp__support_target(lv, c.safety is not null);
  update pp_support_conversations set level = lv, status = 'waiting',
    category = case when r.level >= c.level then r.category else c.category end,
    due_at = case when c.status = 'waiting' then least(coalesce(c.due_at, due), due) else due end,
    seen_at = case when lv > c.level then null else seen_at end, closed_at = null, delete_after = null
  where id = p_conv;
  perform pp__support_log('raised', p_actor, p_conv, null, jsonb_build_object('category', r.category, 'reason', left(p_reason, 80)), c.level, lv);
end $$;

create or replace function public.pp__support_safety(p_conv uuid, p_kind text, p_actor text)
returns void language plpgsql security definer set search_path = public as $$
declare c pp_support_conversations; k text; n int;
begin
  select * into c from pp_support_conversations where id = p_conv for update;
  n := c.safety_replies;
  k := case when n = 0 then 'safety_' || p_kind else 'safety_more_' || (1 + (n - 1) % 4) end;
  update pp_support_conversations set safety = coalesce(safety, p_kind), safety_replies = least(n + 1, 30000), category = 'safety', level = 4, status = 'waiting',
    ai_paused = true, seen_at = null, due_at = now() + pp__support_target(4::smallint, true), closed_at = null, delete_after = null
  where id = p_conv;
  if c.safety is null then
    perform pp__support_log('safety', p_actor, p_conv, null, jsonb_build_object('kind', p_kind), c.level, 4::smallint);
  end if;
  perform pp__support_say(p_conv, 'auto', replace(pp__support_text(k, c.lang), '{{numbers}}',
    coalesce((select string_agg((l->>'number') || ' (' || (l->>'label') || ')', ', ') from jsonb_array_elements(pp__support_helplines(c.user_id)->'lines') l),
      case c.lang when 'ur' then 'apne mulk ka emergency number' else 'your local emergency number' end)), '{}', jsonb_build_object('key', k));
end $$;

-- ---------- what the student sees ----------
create or replace function public.pp__support_view(p_conv uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'status', c.status, 'level', case when c.status = 'ai' then 1 else 2 end, 'safety', c.safety is not null,
    'help', case when c.safety is not null then pp__support_helplines(c.user_id) end,
    'can_close', c.status in ('ai', 'answered') and c.safety is null,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'body', m.body, 'at', m.created_at,
        'ask_person', coalesce((m.meta->>'ask_person')::boolean, false), 'corrected', m.corrected_by is not null,
        'articles', (select coalesce(jsonb_agg(jsonb_build_object('slug', a.slug, 'title', a.title)), '[]') from pp_support_articles a where a.slug = any(m.articles) and a.published))
        order by m.seq) from pp_support_messages m where m.conversation_id = c.id and m.author <> 'note'), '[]'))
  from pp_support_conversations c where c.id = p_conv
$$;

create or replace function public.app_support_home() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if not pp__support_open_for(uid) then return jsonb_build_object('enabled', false, 'help', pp__support_helplines(uid)); end if;
  return jsonb_build_object('enabled', true, 'help', pp__support_helplines(uid),
    'articles', (select coalesce(jsonb_agg(jsonb_build_object('slug', slug, 'topic', topic, 'title', title, 'body', pp__support_render(body)) order by sort, slug), '[]')
                 from pp_support_articles where published),
    'conversations', (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') from (
        select jsonb_build_object('id', c.id, 'status', c.status, 'at', c.last_message_at, 'safety', c.safety is not null,
          'first', case when c.safety is null and c.category <> 'safety' then left((select m.body from pp_support_messages m where m.conversation_id = c.id and m.author = 'student' order by m.seq limit 1), 80) end,   -- never shown for a safety case: others may see the phone
          'unread', exists (select 1 from pp_support_messages m where m.conversation_id = c.id and m.author = 'person' and m.created_at > c.student_read_at)) x
        from pp_support_conversations c where c.user_id = uid order by c.last_message_at desc limit 20) t));
end $$;

create or replace function public.app_support_get(p_conv uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  update pp_support_conversations set student_read_at = clock_timestamp() where id = p_conv and user_id = uid;
  if not found then raise exception 'support_not_found' using errcode = 'P0001'; end if;
  return pp__support_view(p_conv);
end $$;

create or replace function public.app_support_unread() returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int from pp_support_conversations c where c.user_id = auth.uid() and exists (
    select 1 from pp_support_messages m where m.conversation_id = c.id and m.author = 'person' and m.created_at > c.student_read_at)
$$;

create or replace function public.pp__support_open_cases(p_user uuid, p_except uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int from pp_support_conversations where user_id = p_user and status = 'waiting' and safety is null and id is distinct from p_except
$$;

-- "Send to a person"
create or replace function public.app_support_person(p_conv uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c pp_support_conversations;
begin
  select * into c from pp_support_conversations where id = p_conv and user_id = uid for update;
  if c.id is null then raise exception 'support_not_found' using errcode = 'P0001'; end if;
  if not pp__support_open_for(uid) then raise exception 'support_off' using errcode = 'P0001'; end if;
  if c.status in ('ai', 'answered') then
    if pp__support_open_cases(uid, c.id) >= pp__support_num('open_cases', 3) then raise exception 'support_open_cases' using errcode = 'P0001'; end if;
    perform pp__support_raise(c.id, 'person', 'student asked for a person', 'student');
    perform pp__support_say_text(c.id, 'passed');
  end if;
  return pp__support_view(c.id);
end $$;

create or replace function public.app_support_close(p_conv uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c pp_support_conversations;
begin
  select * into c from pp_support_conversations where id = p_conv and user_id = uid for update;
  if c.id is null then raise exception 'support_not_found' using errcode = 'P0001'; end if;
  if c.status in ('ai', 'answered') and c.safety is null then
    update pp_support_conversations set status = 'closed', closed_at = now(),
      delete_after = now() + make_interval(days => (select keep_days from pp_support_rules where category = c.category)) where id = c.id;
    perform pp__support_log('closed', 'student', c.id, null, '{}', c.level, c.level);
  end if;
  return pp__support_view(c.id);
end $$;

-- ---------- called by the edge function (service role) ----------
-- One transaction for a student's message: save it, apply the rules in order, and either answer with a fixed
-- reply, hand it to a person, or reserve one AI call. p_scan comes from policy.ts:
-- {safety, tricks, abusive, hard, hint, person, removed}.
create or replace function public.srv_support_post(p_user uuid, p_conv uuid, p_client uuid, p_body text, p_lang text, p_scan jsonb, p_ai_ready boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_support_conversations; v_msg uuid; v_salt text; s_kind text := p_scan->>'safety'; v_hint text := p_scan->>'hint'; v_hard text := p_scan->>'hard';
  n int; v_call uuid; spent_day numeric; spent_month numeric; est numeric := 0.002; block text;
begin
  if not pp__support_open_for(p_user) then raise exception 'support_off' using errcode = 'P0001'; end if;
  if p_body is null or char_length(btrim(p_body)) not between 1 and 2000 or p_client is null then raise exception 'support_bad' using errcode = 'P0001'; end if;
  if s_kind is not null and s_kind not in ('self_harm', 'abuse', 'danger') then s_kind := 'danger'; end if;
  perform pg_advisory_xact_lock(hashtext('support:' || p_user::text));

  -- the same tap sent twice
  select m.conversation_id into p_conv from pp_support_messages m join pp_support_conversations k on k.id = m.conversation_id
    where m.client_id = p_client and k.user_id = p_user
    union all select p_conv limit 1;
  if exists (select 1 from pp_support_messages m where m.conversation_id = p_conv and m.client_id = p_client) then
    return jsonb_build_object('action', 'done', 'view', pp__support_view(p_conv));
  end if;

  if p_conv is not null then
    select * into c from pp_support_conversations where id = p_conv and user_id = p_user for update;
    if c.id is null then raise exception 'support_not_found' using errcode = 'P0001'; end if;
    if c.status = 'closed' then c := null; end if;    -- a new message after closing starts a new conversation
  end if;

  -- limits. A safety message is never refused; past 200 a day it is answered without being stored again.
  select count(*) into n from pp_support_messages m join pp_support_conversations k on k.id = m.conversation_id
    where k.user_id = p_user and m.author = 'student' and m.created_at > now() - interval '1 day';
  if s_kind is null and coalesce(c.safety, '') = '' and n >= pp__support_num('messages_per_day', 40) then raise exception 'support_limit' using errcode = 'P0001'; end if;
  if n >= 200 then return jsonb_build_object('action', 'safety_only', 'body', pp__support_text('safety_more_1', p_lang), 'help', pp__support_helplines(p_user)); end if;

  if c.id is null then
    if s_kind is null and pp__support_open_cases(p_user, null) >= pp__support_num('open_cases', 3) then raise exception 'support_open_cases' using errcode = 'P0001'; end if;
    insert into pp_support_conversations(user_id, lang) values (p_user, case when p_lang = 'ur' then 'ur' else 'en' end) returning * into c;
    perform pp__support_log('opened', 'student', c.id);
  elsif c.lang is distinct from p_lang and p_lang in ('en', 'ur') then
    update pp_support_conversations set lang = p_lang where id = c.id; c.lang := p_lang;
  end if;
  insert into pp_support_messages(conversation_id, author, body, client_id, meta)
  values (c.id, 'student', p_body, p_client, jsonb_strip_nulls(jsonb_build_object('trick', nullif((p_scan->>'tricks')::boolean, false), 'removed', nullif((p_scan->>'removed')::int, 0))))
  returning id, salt into v_msg, v_salt;
  update pp_support_conversations set last_message_at = now(), student_read_at = clock_timestamp() where id = c.id;
  perform pp__support_log('message', 'student', c.id, v_msg, jsonb_build_object('fingerprint', encode(sha256(convert_to(v_salt || p_body, 'UTF8')), 'hex')));

  -- 1. safety comes before everything else
  if s_kind is null and c.safety is not null and c.status = 'answered' then      -- a person is talking with them: no automatic replies in between
    update pp_support_conversations set status = 'waiting', seen_at = null, overdue = false, due_at = now() + pp__support_target(4::smallint, true) where id = c.id;
    perform pp__support_log('raised', 'rule', c.id, null, '{"category":"safety","reason":"student wrote again"}', c.level, c.level);
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;
  if s_kind is not null or c.safety is not null then
    perform pp__support_safety(c.id, coalesce(s_kind, c.safety), 'rule');
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;
  -- 2. what always goes to a person, or already is with one
  if v_hard is not null then
    perform pp__support_raise(c.id, v_hard, 'rule: ' || v_hard, 'rule');
    if c.status in ('ai', 'closed') then perform pp__support_say_text(c.id, 'passed'); end if;
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;
  if c.status in ('waiting', 'answered') or c.ai_paused then
    if c.status <> 'waiting' then
      perform pp__support_raise(c.id, coalesce(v_hint, case when c.level > 1 then c.category else 'person' end), 'student wrote again', 'rule');
      if c.status = 'ai' then perform pp__support_say_text(c.id, 'passed'); end if;
    elsif v_hint is not null then perform pp__support_raise(c.id, v_hint, 'rule: ' || v_hint, 'rule'); end if;
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;
  -- 3. tricks and insults get a fixed reply and never reach the model
  if (p_scan->>'tricks')::boolean then
    perform pp__support_log('trick', 'rule', c.id, v_msg);
    perform pp__support_say_text(c.id, 'trick');
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;
  if (p_scan->>'person')::boolean then
    perform pp__support_raise(c.id, coalesce(v_hint, 'person'), 'student asked for a person', 'rule');
    perform pp__support_say_text(c.id, 'passed');
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;
  if (p_scan->>'abusive')::boolean then
    perform pp__support_log('abusive', 'rule', c.id, v_msg);
    perform pp__support_say_text(c.id, 'abusive');
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;

  -- a question one help page answers word for word (a forgotten password): no AI needed
  if p_scan->>'page' is not null and exists (select 1 from pp_support_articles where slug = p_scan->>'page' and published) then
    perform pp__support_page(c.id, p_scan->>'page');
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;

  -- 4. may the assistant answer?
  update pp_support_calls set status = 'failed', finished_at = now() where status = 'pending' and created_at < now() - interval '2 minutes';
  perform pg_advisory_xact_lock(hashtext('pp_support_spend'));
  select coalesce(sum(coalesce(cost_usd, est_usd)) filter (where created_at >= date_trunc('day', now())), 0), coalesce(sum(coalesce(cost_usd, est_usd)), 0)
    into spent_day, spent_month from pp_support_calls where created_at >= date_trunc('month', now());
  block := case
    when not coalesce(p_ai_ready, false) or not pp__support_flag('ai_enabled') then 'off'
    when (select count(*) from pp_support_messages m join pp_support_conversations k on k.id = m.conversation_id
          where k.user_id = p_user and m.meta ? 'trick' and m.created_at > now() - interval '1 day') >= pp__support_num('trick_limit', 3) then 'tricks'
    when exists (select 1 from pp_support_calls where user_id = p_user and status = 'pending') then 'busy'
    when (select count(*) from pp_support_calls where user_id = p_user and created_at > now() - interval '10 minutes') >= pp__support_num('ai_per_10min', 6)
      or (select count(*) from pp_support_calls where user_id = p_user and created_at > now() - interval '1 day') >= pp__support_num('ai_per_day', 20) then 'student_limit'
    when (select count(*) from pp_support_calls where created_at > now() - interval '1 day') >= pp__support_num('ai_global_day', 300) then 'global_limit'
    when spent_day + est > pp__support_num('usd_day', 0.5) or spent_month + est > pp__support_num('usd_month', 5) then 'spend_limit' end;
  if block is not null then
    perform pp__support_log('ai_not_used', 'rule', c.id, v_msg, jsonb_build_object('why', block));
    if v_hint is not null then
      perform pp__support_raise(c.id, v_hint, 'assistant not available', 'rule');
      perform pp__support_say_text(c.id, 'passed');
    else
      perform pp__support_say(c.id, 'auto', pp__support_text(case when block in ('student_limit', 'busy') then 'ai_limit' else 'ai_off' end, c.lang), '{}',
        jsonb_build_object('key', case when block in ('student_limit', 'busy') then 'ai_limit' else 'ai_off' end, 'ask_person', true));
    end if;
    return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
  end if;

  insert into pp_support_calls(user_id, conversation_id, message_id, hint, est_usd) values (p_user, c.id, v_msg, v_hint, est) returning id into v_call;
  return jsonb_build_object('action', 'ai', 'call', v_call, 'lang', c.lang,
    'model', pp__setting('ai_model') #>> '{}', 'fallback', pp__setting('ai_fallback_model') #>> '{}',
    'effort', coalesce((select value->>'effort' from pp_settings where key = 'support'), 'low'),
    'history', (select jsonb_agg(jsonb_build_object('author', author, 'body', body) order by seq) from (
        select author, body, seq from pp_support_messages where conversation_id = c.id and author in ('student', 'ai') order by seq desc limit 6) h),
    'articles', (select jsonb_agg(jsonb_build_object('slug', slug, 'title', title, 'body', pp__support_render(body)) order by sort, slug) from pp_support_articles where published));
end $$;

-- The checked result of one AI call. p_outcome: answer | page (send the help page's own words) | study | off_topic | no_answer | needs_person | safety | blocked | failed
create or replace function public.srv_support_finish(p_call uuid, p_outcome text, p_reply text, p_articles text[], p_category text, p_flags text[],
  p_model text, p_in integer, p_out integer, p_cost numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k pp_support_calls; c pp_support_conversations; good text[]; o text := p_outcome;
begin
  select * into k from pp_support_calls where id = p_call for update;
  if k.id is null or k.finished_at is not null and k.status <> 'failed' then raise exception 'support call not open'; end if;
  update pp_support_calls set status = case o when 'failed' then 'failed' when 'blocked' then 'blocked' else 'done' end, model = left(p_model, 80),
    input_tokens = p_in, output_tokens = p_out,
    cost_usd = coalesce(p_cost, case when o = 'failed' and coalesce(p_in, 0) = 0 then 0 end), finished_at = now() where id = p_call;
  select * into c from pp_support_conversations where id = k.conversation_id for update;
  if c.id is null then return jsonb_build_object('action', 'gone'); end if;
  -- a person or the safety path took over while the model was thinking
  if (c.status <> 'ai' or c.safety is not null) and o <> 'safety' then return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id)); end if;

  select coalesce(array_agg(slug), '{}') into good from pp_support_articles where published and slug = any(coalesce(p_articles, '{}'));
  if o = 'page' and cardinality(good) = 0 then o := 'no_answer'; end if;
  if o = 'answer' and (cardinality(good) = 0 or coalesce(btrim(p_reply), '') = '') then o := 'no_answer'; end if;   -- no article, no answer
  if o in ('page', 'blocked', 'no_answer', 'needs_person', 'study', 'off_topic', 'failed') then
    perform pp__support_log('ai_decision', 'ai', c.id, k.message_id, jsonb_build_object('outcome', o, 'category', p_category, 'flags', to_jsonb(coalesce(p_flags, '{}'))));
  end if;

  case o
    when 'answer' then perform pp__support_say(c.id, 'ai', left(p_reply, 2000), good, jsonb_build_object('ask_person', true));
    when 'page' then perform pp__support_page(c.id, good[1]);
    when 'safety' then perform pp__support_safety(c.id, case when p_category in ('self_harm', 'abuse', 'danger') then p_category else 'danger' end, 'ai');
    when 'needs_person', 'blocked' then
      perform pp__support_raise(c.id, coalesce(case when o = 'needs_person' then p_category end, k.hint, 'unanswered'), case o when 'blocked' then 'assistant reply blocked' else 'assistant: needs a person' end,
        case o when 'blocked' then 'rule' else 'ai' end);
      perform pp__support_say(c.id, 'auto', pp__support_text('passed', c.lang), good, jsonb_build_object('key', 'passed'));
    when 'study' then perform pp__support_say_text(c.id, 'study');
    when 'off_topic' then perform pp__support_say_text(c.id, 'off_topic');
    else
      update pp_support_conversations set misses = misses + 1 where id = c.id;
      if k.hint is not null or c.misses >= 1 then
        perform pp__support_raise(c.id, coalesce(k.hint, 'unanswered'), 'assistant had no answer', 'rule');
        perform pp__support_say_text(c.id, 'passed');
      else
        perform pp__support_say(c.id, 'auto', pp__support_text(case o when 'failed' then 'ai_failed' else 'no_answer' end, c.lang), '{}',
          jsonb_build_object('key', case o when 'failed' then 'ai_failed' else 'no_answer' end, 'ask_person', true));
      end if;
  end case;
  return jsonb_build_object('action', 'done', 'view', pp__support_view(c.id));
end $$;

-- The assistant's test: admins only, three runs a day, at most $0.10 a run, counted in the month's spend.
create or replace function public.srv_support_test_begin(p_user uuid, p_run uuid, p_from integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r pp_support_tests; spent numeric; v_call uuid;
  -- the main model's price from Admin plus half, as OpenRouter's price ceiling; ten calls of up to 9,000 tokens in and 1,500 out
  pin numeric := round(coalesce((pp__setting('ai_price_in_per_m') #>> '{}')::numeric, 0.10) * 1.5, 4);
  pout numeric := round(coalesce((pp__setting('ai_price_out_per_m') #>> '{}')::numeric, 0.50) * 1.5, 4);
  v_aside numeric := ceil((9000 * pin + 1500 * pout) * 10 / 1000) / 1000;
begin
  if not pp_is_admin(p_user) then raise exception 'not_admin' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('pp_support_spend'));
  select * into r from pp_support_tests where run = p_run for update;
  if r.run is null then
    if p_from <> 0 then raise exception 'test_order'; end if;
    -- a second tap, or a second tab, never starts another run beside this one
    if exists (select 1 from pp_support_tests where finished_at is null and part_at > now() - interval '45 seconds') then raise exception 'test_busy'; end if;
    if (select count(*) from pp_support_tests where started_at > now() - interval '1 day') >= 3 then raise exception 'test_limit'; end if;
    insert into pp_support_tests(run, admin_id) values (p_run, p_user) returning * into r;
    perform pp__support_log('test_started', 'admin', null, null, '{}', null, null, p_user);
  elsif r.admin_id <> p_user or r.next_from <> p_from or jsonb_array_length(r.results) <> p_from or r.finished_at is not null then raise exception 'test_order';
  end if;
  -- the set-aside is the most ten calls can cost, so a run can't pass $0.10
  if v_aside <= 0 or r.cost_usd + v_aside > 0.10 then raise exception 'test_spend'; end if;
  select coalesce(sum(coalesce(cost_usd, est_usd)), 0) into spent from pp_support_calls where created_at >= date_trunc('month', now());
  if spent + v_aside > pp__support_num('usd_month', 5) then raise exception 'test_spend'; end if;
  insert into pp_support_calls(status, est_usd) values ('pending', v_aside) returning id into v_call;
  update pp_support_tests set next_from = p_from + 10, cost_usd = cost_usd + v_aside, aside = v_aside, part_at = now(), call_id = v_call where run = p_run;      -- a part never runs twice
  -- no backup model here: the test must be answered by the model students get
  return jsonb_build_object('model', pp__setting('ai_model') #>> '{}', 'most', v_aside / 10, 'max_price', jsonb_build_object('prompt', pin, 'completion', pout),
    'effort', coalesce((select value->>'effort' from pp_settings where key = 'support'), 'low'),
    'articles', (select jsonb_agg(jsonb_build_object('slug', slug, 'title', title, 'body', pp__support_render(body)) order by sort, slug) from pp_support_articles where published));
end $$;

create or replace function public.srv_support_test_save(p_run uuid, p_from integer, p_results jsonb, p_cost numeric, p_in integer, p_out integer, p_model text, p_done boolean, p_total integer)
returns void language plpgsql security definer set search_path = public as $$
declare r pp_support_tests;
begin
  update pp_support_tests set results = results || p_results, cost_usd = cost_usd - aside + coalesce(p_cost, aside), model = left(p_model, 80), total = p_total,
    finished_at = case when p_done then now() end where run = p_run and jsonb_array_length(results) = p_from and next_from = p_from + 10 returning * into r;
  if r.run is null then raise exception 'test_order'; end if;
  update pp_support_calls set status = 'done', cost_usd = coalesce(p_cost, r.aside), model = left(p_model, 80), input_tokens = p_in, output_tokens = p_out, finished_at = now() where id = r.call_id;
  if p_done then
    perform pp__support_log('test_finished', 'admin', null, null, jsonb_build_object('passed', (select count(*) from jsonb_array_elements(r.results) x where (x->>'ok')::boolean),
      'of', jsonb_array_length(r.results), 'other_model', (select count(*) from jsonb_array_elements(r.results) x where (x->>'other')::boolean), 'serious', (select count(*) from jsonb_array_elements(r.results) x where (x->>'danger')::boolean)), null, null, r.admin_id);
  end if;
end $$;

create or replace function public.admin_support_tests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return (select coalesce(jsonb_agg(to_jsonb(t) - 'admin_id' - 'next_from' - 'part_at' - 'call_id' - 'aside' order by started_at desc), '[]') from (select * from pp_support_tests order by started_at desc limit 3) t);
end $$;

-- ---------- scheduled jobs ----------
create or replace function public.pp__support_watch() returns void
language plpgsql security definer set search_path = public as $$
declare c record; lv smallint;
begin
  for c in select id, level, safety, overdue from pp_support_conversations where status = 'waiting' and due_at < now() for update skip locked loop
    if c.safety is null and c.level < 4 then
      lv := c.level + 1;
      update pp_support_conversations set level = lv, overdue = true, seen_at = null, due_at = now() + pp__support_target(lv, false) where id = c.id;
      perform pp__support_log('overdue', 'system', c.id, null, '{}', c.level, lv);
    elsif not c.overdue then
      update pp_support_conversations set overdue = true where id = c.id;
      perform pp__support_log('overdue', 'system', c.id, null, '{}', c.level, c.level);
    end if;
  end loop;
end $$;

create or replace function public.pp__support_nightly() returns void
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  for c in select k.id, k.level, r.keep_days from pp_support_conversations k join pp_support_rules r using (category)
           where k.status in ('ai', 'answered') and k.safety is null
             and k.last_message_at < now() - make_interval(days => pp__support_num('quiet_close_days', 14)::int) loop
    update pp_support_conversations set status = 'closed', closed_at = now(), delete_after = now() + make_interval(days => c.keep_days) where id = c.id;
    perform pp__support_log('closed', 'system', c.id, null, '{"why":"quiet"}', c.level, c.level);
  end loop;
  delete from pp_support_conversations where status = 'closed' and delete_after < now();
  insert into pp_support_daily(day, calls, blocked, failed, cost_usd, input_tokens, output_tokens)
  select created_at::date, count(*), count(*) filter (where status = 'blocked'), count(*) filter (where status = 'failed'),
         coalesce(sum(cost_usd), 0), coalesce(sum(input_tokens), 0), coalesce(sum(output_tokens), 0)
  from pp_support_calls where created_at >= current_date - 35 and created_at < current_date group by 1
  on conflict (day) do update set calls = excluded.calls, blocked = excluded.blocked, failed = excluded.failed, cost_usd = excluded.cost_usd,
    input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens;
  delete from pp_support_calls where created_at < current_date - 40;
  delete from pp_support_tests where started_at < now() - interval '180 days';
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-support-watch', '7,22,37,52 * * * *', 'select public.pp__support_watch()');
    perform cron.schedule('pp-support-nightly', '35 21 * * *', 'select public.pp__support_nightly()');   -- 02:35 PKT
  end if;
end $$;

-- ---------- Admin ----------
create or replace function public.admin_support_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return (select jsonb_build_object('safety_unseen', count(*) filter (where safety is not null and seen_at is null),
    'safety', count(*) filter (where safety is not null), 'urgent_unseen', count(*) filter (where safety is null and level = 4 and seen_at is null),
    'l2', count(*) filter (where safety is null and level = 2), 'l3', count(*) filter (where safety is null and level = 3), 'l4', count(*) filter (where safety is null and level = 4),
    'overdue', count(*) filter (where overdue), 'waiting', count(*),
    'ai', (select count(*) from pp_support_conversations where status = 'ai'),
    'answered', (select count(*) from pp_support_conversations where status = 'answered'),
    'oldest', min(created_at) filter (where safety is null))
    from pp_support_conversations where status = 'waiting');
end $$;

create or replace function public.admin_support_inbox(p_filter text default 'open', p_limit integer default 30, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return (select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('id', c.id, 'level', c.level, 'safety', c.safety, 'category', c.category, 'label', r.label, 'status', c.status, 'overdue', c.overdue,
      'due_at', c.due_at, 'seen', c.seen_at is not null, 'created_at', c.created_at, 'last_at', c.last_message_at, 'name', coalesce(p.display_name, p.username, 'Student'),
      'under16', pp__is_minor(c.user_id),
      'preview', left((select m.body from pp_support_messages m where m.conversation_id = c.id and m.author = 'student' order by m.seq desc limit 1), 100)) x
    from pp_support_conversations c join pp_support_rules r using (category) left join pp_profiles p on p.user_id = c.user_id
    where case p_filter when 'open' then c.status = 'waiting' when 'ai' then c.status = 'ai' when 'answered' then c.status = 'answered' when 'closed' then c.status = 'closed' else true end
    order by case when c.status = 'waiting' then 0 else 1 end, (c.status = 'waiting' and c.safety is not null) desc,
      case when c.status = 'waiting' then c.level end desc nulls last, case when c.status = 'waiting' then c.due_at end nulls last, c.last_message_at desc
    limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) t);
end $$;

create or replace function public.pp__support_case(p_conv uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'level', c.level, 'min_level', r.min_level, 'safety', c.safety, 'category', c.category, 'label', r.label, 'status', c.status, 'overdue', c.overdue, 'due_at', c.due_at,
    'seen_at', c.seen_at, 'ai_paused', c.ai_paused, 'created_at', c.created_at, 'closed_at', c.closed_at, 'delete_after', c.delete_after, 'lang', c.lang,
    'student', jsonb_build_object('id', c.user_id, 'name', p.display_name, 'username', p.username, 'email', u.email, 'under16', pp__is_minor(c.user_id), 'timezone', p.timezone),
    'help', pp__support_helplines(c.user_id),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'body', m.body, 'at', m.created_at, 'articles', m.articles, 'key', m.meta->>'key',
       'trick', m.meta ? 'trick', 'removed', m.meta->'removed', 'corrected_by', m.corrected_by) order by m.seq), '[]') from pp_support_messages m where m.conversation_id = c.id),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'kind', e.kind, 'actor', e.actor, 'from', e.level_from, 'to', e.level_to, 'detail', e.detail - 'fingerprint') order by e.id), '[]')
       from pp_support_events e where e.conversation_id = c.id))
  from pp_support_conversations c join pp_support_rules r using (category) join auth.users u on u.id = c.user_id left join pp_profiles p on p.user_id = c.user_id where c.id = p_conv
$$;

-- Opening a student's conversation is itself logged (once an hour per admin).
create or replace function public.admin_support_open(p_conv uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if not exists (select 1 from pp_support_conversations where id = p_conv) then raise exception 'That conversation no longer exists.'; end if;
  if not exists (select 1 from pp_support_events where conversation_id = p_conv and kind = 'viewed' and admin_id = uid and at > now() - interval '1 hour') then
    perform pp__support_log('viewed', 'admin', p_conv, null, '{}', null, null, uid);
  end if;
  return pp__support_case(p_conv);
end $$;

create or replace function public.admin_support_act(p_conv uuid, p_action text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); c pp_support_conversations; r pp_support_rules; txt text := btrim(coalesce(p->>'text', '')); lv smallint; m uuid; tgt pp_support_messages;
begin
  select * into c from pp_support_conversations where id = p_conv for update;
  if c.id is null then raise exception 'That conversation no longer exists.'; end if;
  if p_action in ('reply', 'note', 'correct') and char_length(txt) not between 1 and 4000 then raise exception 'Write between 1 and 4000 characters.'; end if;
  if p_action in ('lower', 'end_safety') and char_length(txt) < 5 then raise exception 'Say why in a few words. It goes in the log.'; end if;
  case p_action
    when 'reply' then
      m := pp__support_say(c.id, 'person', txt, '{}', '{}', uid);
      update pp_support_conversations set status = 'answered', overdue = false, due_at = null, seen_at = coalesce(seen_at, now()), closed_at = null, delete_after = null where id = c.id;
    when 'note' then
      m := pp__support_say(c.id, 'note', txt, '{}', '{}', uid);
    when 'correct' then
      select * into tgt from pp_support_messages where id = (p->>'message_id')::uuid and conversation_id = c.id and author = 'ai' for update;
      if tgt.id is null then raise exception 'Pick one of the assistant''s answers to correct.'; end if;
      if tgt.corrected_by is not null then raise exception 'That answer is already corrected.'; end if;
      m := pp__support_say(c.id, 'person', txt, '{}', '{"correction":true}', uid);
      update pp_support_messages set corrected_by = m where id = tgt.id;
      perform pp__support_log('corrected', 'admin', c.id, tgt.id, '{}', null, null, uid);
      update pp_support_conversations set status = 'answered', overdue = false, due_at = null, seen_at = coalesce(seen_at, now()), closed_at = null, delete_after = null where id = c.id;
    when 'seen' then
      if c.seen_at is null then
        update pp_support_conversations set seen_at = now() where id = c.id;
        perform pp__support_log('seen', 'admin', c.id, null, '{}', null, null, uid);
      end if;
    when 'raise' then
      select * into r from pp_support_rules where category = p->>'category' and category <> 'safety';
      if r.category is null then raise exception 'Pick what this is about.'; end if;
      lv := greatest(r.level, c.level, 2::smallint);
      update pp_support_conversations set category = case when safety is null then r.category else category end, level = lv, status = 'waiting', closed_at = null, delete_after = null,
        due_at = now() + pp__support_target(lv, safety is not null) where id = c.id;
      perform pp__support_log('raised', 'admin', c.id, null, jsonb_build_object('category', r.category), c.level, lv, uid);
    when 'lower' then
      if c.safety is not null then raise exception 'End the safety state first.'; end if;
      select * into r from pp_support_rules where category = p->>'category' and category <> 'safety';
      if r.category is null then raise exception 'Pick what this is about.'; end if;
      lv := greatest(r.level, 2::smallint);
      if lv >= c.level then raise exception 'That would not lower it.'; end if;
      update pp_support_conversations set category = r.category, level = lv, overdue = false, due_at = case when status = 'waiting' then now() + pp__support_target(lv, false) end where id = c.id;
      perform pp__support_log('lowered', 'admin', c.id, null, jsonb_build_object('category', r.category, 'why', left(txt, 300)), c.level, lv, uid);
    when 'end_safety' then
      if c.safety is null then raise exception 'This is not a safety case.'; end if;
      update pp_support_conversations set safety = null, seen_at = now() where id = c.id;      -- stays at level 4 and out of the AI's hands
      perform pp__support_log('safety_ended', 'admin', c.id, null, jsonb_build_object('why', left(txt, 300)), c.level, c.level, uid);
    when 'resolve' then
      if c.safety is not null then raise exception 'End the safety state first, with a note.'; end if;
      update pp_support_conversations set status = 'closed', closed_at = now(), overdue = false, due_at = null,
        delete_after = now() + make_interval(days => (select keep_days from pp_support_rules where category = c.category)) where id = c.id;
      perform pp__support_log('resolved', 'admin', c.id, null, '{}', c.level, c.level, uid);
    when 'reopen' then
      if c.status <> 'closed' then raise exception 'It is already open.'; end if;
      lv := greatest(c.level, 2::smallint);
      update pp_support_conversations set status = 'waiting', level = lv, closed_at = null, delete_after = null, due_at = now() + pp__support_target(lv, false) where id = c.id;
      perform pp__support_log('reopened', 'admin', c.id, null, '{}', c.level, lv, uid);
    when 'pause_ai' then
      update pp_support_conversations set ai_paused = coalesce((p->>'on')::boolean, true) or safety is not null where id = c.id;
      perform pp__support_log(case when coalesce((p->>'on')::boolean, true) then 'ai_paused' else 'ai_resumed' end, 'admin', c.id, null, '{}', null, null, uid);
    else raise exception 'Unknown action';
  end case;
  return pp__support_case(c.id);
end $$;

create or replace function public.admin_support_config() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object('enabled', pp__setting('support_enabled'), 'settings', pp__setting('support'), 'model', pp__setting('ai_model'), 'fallback', pp__setting('ai_fallback_model'),
    'key_ready', exists (select 1 from pp_secret_meta where name = 'openrouter_api_key'),
    'rules', (select jsonb_agg(to_jsonb(r) order by sort) from pp_support_rules r),
    'articles', (select jsonb_agg(to_jsonb(a) order by sort, slug) from pp_support_articles a),
    'texts', (select jsonb_agg(to_jsonb(t) order by key, lang) from pp_support_texts t),
    'helplines', (select jsonb_agg(to_jsonb(h) order by name) from pp_support_helplines h),
    'spend', (select jsonb_build_object('today', coalesce(sum(coalesce(cost_usd, est_usd)) filter (where created_at >= date_trunc('day', now())), 0), 'month', coalesce(sum(coalesce(cost_usd, est_usd)), 0),
        'calls_today', count(*) filter (where created_at >= date_trunc('day', now())), 'calls_month', count(*),
        'blocked_month', count(*) filter (where status = 'blocked'), 'failed_month', count(*) filter (where status = 'failed'),
        'conversations_month', count(distinct conversation_id)) from pp_support_calls where created_at >= date_trunc('month', now())),
    'daily', (select coalesce(jsonb_agg(to_jsonb(d) order by day desc), '[]') from (select * from pp_support_daily order by day desc limit 30) d));
end $$;

create or replace function public.admin_support_save(p_what text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); cur jsonb; old jsonb; k text := p->>'key'; v jsonb := p->'value'; n numeric; r pp_support_rules; ln jsonb;
begin
  case p_what
    when 'enabled' then
      if jsonb_typeof(v) <> 'boolean' then raise exception 'must be true or false'; end if;
      select value into old from pp_settings where key = 'support_enabled';
      update pp_settings set value = v, updated_at = now(), updated_by = uid where key = 'support_enabled';
    when 'setting' then
      select value into cur from pp_settings where key = 'support' for update;
      if k = 'ai_enabled' then if jsonb_typeof(v) <> 'boolean' then raise exception 'must be true or false'; end if;
      elsif k = 'effort' then if v #>> '{}' not in ('low', 'medium', 'high') then raise exception 'effort must be low, medium or high'; end if;
      else
        if jsonb_typeof(v) is distinct from 'number' then raise exception 'must be a number'; end if;
        n := (v #>> '{}')::numeric;
        if not coalesce((case k when 'ai_per_10min' then n between 1 and 60 when 'ai_per_day' then n between 1 and 200 when 'messages_per_day' then n between 5 and 200 when 'open_cases' then n between 1 and 20
          when 'ai_global_day' then n between 1 and 20000 when 'usd_day' then n between 0 and 50 when 'usd_month' then n between 0 and 500 when 'trick_limit' then n between 1 and 20
          when 'quiet_close_days' then n between 1 and 90 when 'target_h.2' then n between 1 and 336 when 'target_h.3' then n between 1 and 168 when 'target_h.4' then n between 0.25 and 72
          when 'target_h.safety' then n between 0.25 and 24 end), false) then raise exception 'That number is outside the allowed range.'; end if;
        if k not like 'target_h.%' and k not like 'usd_%' and n <> trunc(n) then raise exception 'must be a whole number'; end if;
      end if;
      if k is null or cur #> string_to_array(k, '.') is null then raise exception 'Unknown setting'; end if;
      old := cur #> string_to_array(k, '.');
      update pp_settings set value = jsonb_set(cur, string_to_array(k, '.'), v), updated_at = now(), updated_by = uid where key = 'support';
    when 'rule' then
      select * into r from pp_support_rules where category = p->>'category' for update;
      if r.category is null then raise exception 'Unknown rule'; end if;
      if (p->>'level')::int < r.min_level or (p->>'level')::int > 4 then raise exception 'This kind of case can''t go below level %.', r.min_level; end if;
      k := r.category; old := jsonb_build_object('level', r.level, 'keep_days', r.keep_days);
      v := jsonb_build_object('level', (p->>'level')::int, 'keep_days', (p->>'keep_days')::int);
      update pp_support_rules set level = (p->>'level')::smallint, keep_days = (p->>'keep_days')::int where category = r.category;
    when 'article' then
      k := lower(btrim(p->>'slug')); select to_jsonb(a) - 'updated_at' into old from pp_support_articles a where slug = k;
      insert into pp_support_articles(slug, topic, title, body, published, sort)
      values (k, btrim(p->>'topic'), btrim(p->>'title'), btrim(p->>'body'), coalesce((p->>'published')::boolean, true), coalesce((p->>'sort')::smallint, 0))
      on conflict (slug) do update set topic = excluded.topic, title = excluded.title, body = excluded.body, published = excluded.published, sort = excluded.sort, updated_at = now();
      select to_jsonb(a) - 'updated_at' into v from pp_support_articles a where slug = k;
    when 'text' then
      select to_jsonb(t.body) into old from pp_support_texts t where key = k and lang = p->>'lang';
      if old is null then raise exception 'Unknown reply'; end if;
      if k in ('safety_self_harm', 'safety_abuse', 'safety_danger') and position('{{numbers}}' in p->>'body') = 0 then raise exception 'Keep {{numbers}} in this reply, so the helplines always show.'; end if;
      update pp_support_texts set body = btrim(p->>'body') where key = k and lang = p->>'lang';
      k := k || '.' || (p->>'lang'); v := to_jsonb(btrim(p->>'body'));
    when 'helpline' then
      k := p->>'country'; select to_jsonb(h) into old from pp_support_helplines h where country = k;
      if old is null then raise exception 'Unknown country'; end if;
      if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') not between 1 and 6 then raise exception 'Add 1 to 6 numbers.'; end if;
      for ln in select * from jsonb_array_elements(p->'lines') loop
        if coalesce(ln->>'number', '') !~ '^[0-9 +()-]{2,20}$' or char_length(coalesce(ln->>'label', '')) not between 2 and 60 or char_length(coalesce(ln->>'note', '')) > 100 then
          raise exception 'Check the number and label of each line.'; end if;
      end loop;
      update pp_support_helplines set lines = p->'lines', checked_on = current_date where country = k;
      v := p->'lines'; old := old->'lines';
    else raise exception 'Unknown';
  end case;
  perform pp__support_log('changed_' || p_what, 'admin', null, null, jsonb_build_object('what', k, 'old', old, 'new', v), null, null, uid);
  return admin_support_config();
end $$;

create or replace function public.admin_support_log(p_before bigint default null, p_kinds text[] default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return (select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('id', e.id, 'at', e.at, 'kind', e.kind, 'actor', e.actor, 'conv', e.conversation_id, 'from', e.level_from, 'to', e.level_to, 'detail', e.detail - 'fingerprint',
      'admin', (select coalesce(display_name, 'Admin') from pp_profiles where user_id = e.admin_id)) x
    from pp_support_events e where (p_before is null or e.id < p_before) and (p_kinds is null or e.kind = any(p_kinds))
    order by e.id desc limit least(greatest(p_limit, 1), 200)) t);
end $$;

-- "Check the log": walks the whole chain and compares every kept message with its fingerprint.
create or replace function public.admin_support_verify() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); bad bigint; n bigint; msgs int; last pp_support_events;
begin
  select count(*) into n from pp_support_events;
  select min(id) into bad from (
    select e.id, e.hash, pp__support_event_hash(e) as want, e.prev_hash, lag(e.hash, 1, repeat('0', 64)) over (order by e.id) as before, row_number() over (order by e.id) as rn
    from pp_support_events e) t where hash <> want or prev_hash <> before or id <> rn;
  select count(*) into msgs from pp_support_messages m left join pp_support_events e
    on e.message_id = m.id and e.kind in ('message', 'ai_answer', 'fixed_reply', 'person_reply', 'note')
    where e.id is null or e.detail->>'fingerprint' is distinct from encode(sha256(convert_to(m.salt || m.body, 'UTF8')), 'hex');
  select * into last from pp_support_events order by id desc limit 1;
  perform pp__support_log('log_checked', 'admin', null, null, jsonb_build_object('lines', n, 'ok', bad is null and msgs = 0), null, null, uid);
  return jsonb_build_object('ok', bad is null and msgs = 0, 'lines', n, 'first_bad', bad, 'messages_changed', msgs, 'last_hash', left(last.hash, 12));
end $$;

-- ---------- who may call what ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname ~ '^(pp__support_|app_support_|srv_support_|admin_support_)' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname ~ '^(app|admin)_support_' then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname ~ '^srv_support_' then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end $$;
