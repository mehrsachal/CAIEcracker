-- C02 Duels: live random arena (E11) and duels by link (E10).
-- Multiple choice only, marked on the server. One mark per right answer.
-- Live arena: both players get the same question at the same time; a round ends when both have answered
-- or time runs out, then the right answer is revealed to both. The correct option never leaves the server
-- before the round closes. Duels by link: same questions, each player plays when they like, and answers
-- are only shown once both have finished (so one player cannot pass answers to the other).
-- Every question handed out goes through the paper lock (pp__subject_open), the daily scan limit
-- (pp__grant_scans, all or none) and pp__mark_served. Bots answer on the server from their skill level.
-- Realtime is used only on the arena screen, through private broadcast channels the server writes to;
-- students cannot send anything over them.

-- ---------- tables ----------
create table if not exists public.pp_duels (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('live', 'link')),
  subject_code text not null,
  topic_id int,
  question_ids int[] not null check (cardinality(question_ids) between 1 and 20),
  per_q_s int not null check (per_q_s between 5 and 120),
  status text not null default 'active' check (status in ('active', 'finished', 'expired')),
  link_code text unique,
  created_by uuid references public.pp_profiles(user_id) on delete set null,
  has_bot boolean not null default false,
  cur_idx int not null default 0,        -- live only: the round being played (= number of questions when all are done)
  cur_at timestamptz,                    -- live only: when the current round's question opened
  created_at timestamptz not null default now(),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  finished_at timestamptz
);
create index if not exists pp_duels_active on public.pp_duels (kind, subject_code) where status = 'active';
create index if not exists pp_duels_ends on public.pp_duels (ends_at) where status = 'active';
create index if not exists pp_duels_finished on public.pp_duels (finished_at) where status <> 'active';

create table if not exists public.pp_duel_players (
  id bigint generated always as identity primary key,
  duel_id uuid not null references public.pp_duels(id) on delete cascade,
  user_id uuid references public.pp_profiles(user_id) on delete set null,
  is_bot boolean not null default false,
  name text not null,                 -- what the other player sees (kept if the account or bot is removed)
  avatar text,
  joined_at timestamptz not null default now(),
  done_at timestamptz,
  left_at timestamptz,                -- left a live match early (counts as a loss)
  score int not null default 0,       -- right answers
  answered int not null default 0,    -- questions answered (not timed out)
  total_ms bigint not null default 0,
  result text check (result in ('win', 'loss', 'draw')),
  credited int not null default 0,
  unique (duel_id, user_id)
);
create index if not exists pp_duel_players_user on public.pp_duel_players (user_id, joined_at desc);

create table if not exists public.pp_duel_answers (
  player_id bigint not null references public.pp_duel_players(id) on delete cascade,
  idx smallint not null,
  served_at timestamptz,              -- a bot's planned rows get this when their round opens
  answered_at timestamptz,            -- a bot's is planned ahead: only rows with answered_at <= now() have happened
  choice text,
  correct boolean,
  ms int,
  points int not null default 0,
  primary key (player_id, idx)
);

create table if not exists public.pp_duel_reactions (
  id bigint generated always as identity primary key,
  duel_id uuid not null references public.pp_duels(id) on delete cascade,
  player_id bigint not null references public.pp_duel_players(id) on delete cascade,
  code text not null,
  created_at timestamptz not null default now()   -- a bot's may be planned a moment ahead
);
create index if not exists pp_duel_reactions_duel on public.pp_duel_reactions (duel_id, id);

create table if not exists public.pp_arena_queue (
  user_id uuid primary key references public.pp_profiles(user_id) on delete cascade,
  subject_code text not null,
  topic_id int,
  joined_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  duel_id uuid references public.pp_duels(id) on delete set null
);
create index if not exists pp_arena_queue_subject on public.pp_arena_queue (subject_code, joined_at) where duel_id is null;

-- Who has the arena screen open (one row each), to keep Realtime connections under the plan's limit.
create table if not exists public.pp_arena_presence (
  user_id uuid primary key references public.pp_profiles(user_id) on delete cascade,
  seen_at timestamptz not null default now(),
  realtime boolean not null default false
);
create table if not exists public.pp_arena_peaks (
  day date primary key,
  peak int not null default 0,       -- most arena screens open at once with Realtime on
  refused int not null default 0     -- times a student was put on polling because the cap was reached
);
create table if not exists public.pp_arena_cache (
  key text primary key,
  data jsonb,
  at timestamptz not null default now()
);

alter table public.pp_duels enable row level security;
alter table public.pp_duel_players enable row level security;
alter table public.pp_duel_answers enable row level security;
alter table public.pp_duel_reactions enable row level security;
alter table public.pp_arena_queue enable row level security;
alter table public.pp_arena_presence enable row level security;
alter table public.pp_arena_peaks enable row level security;
alter table public.pp_arena_cache enable row level security;
revoke all on public.pp_duels, public.pp_duel_players, public.pp_duel_answers, public.pp_duel_reactions,
  public.pp_arena_queue, public.pp_arena_presence, public.pp_arena_peaks, public.pp_arena_cache from anon, authenticated;

-- ---------- small helpers ----------
-- Fixed reactions: friendly lines and set emojis only. The app shows its own text for each code.
create or replace function public.pp__duel_reaction_codes() returns text[]
language sql immutable as $$
  select array['gl','nice','close','gg','e_clap','e_fire','e_muscle','e_target','e_brain']
$$;

-- The name an opponent sees: the username if the student has one, else the first word of their name.
-- Never the school, city or full name.
create or replace function public.pp__arena_name(p_uid uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare j jsonb; n text;
begin
  select to_jsonb(p) into j from pp_profiles p where p.user_id = p_uid;
  if j is null then return 'Student'; end if;
  n := nullif(btrim(j ->> 'username'), '');
  if n is null then n := nullif(split_part(btrim(coalesce(j ->> 'display_name', '')), ' ', 1), ''); end if;
  return left(coalesce(n, 'Student'), 20);
end $$;

-- Blocks come from the social helper's function when it exists (blocked students never meet).
create or replace function public.pp__arena_blocked(p_x uuid, p_y uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare r boolean := false;
begin
  if to_regprocedure('public.pp__blocked(uuid,uuid)') is not null then
    execute 'select public.pp__blocked($1, $2)' into r using p_x, p_y;
  end if;
  return coalesce(r, false);
end $$;

-- Room left in today's scan limit (migration 18).
create or replace function public.pp__scan_room(p_uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select greatest(pp__scan_limit(p_uid) - coalesce((select parts from pp_scan_usage
    where user_id = p_uid and day = (now() at time zone 'utc')::date), 0), 0)
$$;

-- Multiple-choice questions that duels can use, one row each (a small index of the paper bank, so picking
-- 10 questions does not scan thousands of rows). Filled per subject on first use and rebuilt nightly.
create table if not exists public.pp_duel_pool (
  past_question_id int primary key,
  subject_code text not null,
  topic_id int,
  difficulty smallint
);
create index if not exists pp_duel_pool_subject on public.pp_duel_pool (subject_code, topic_id);
alter table public.pp_duel_pool enable row level security;
revoke all on public.pp_duel_pool from anon, authenticated;

create or replace function public.pp__duel_pool_fill(p_subject text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from pp_duel_pool where p_subject is null or subject_code = p_subject;
  insert into pp_duel_pool(past_question_id, subject_code, topic_id, difficulty)
  select distinct on (pq.id) pq.id, pq.subject_code, pq.topic_id, pq.difficulty
  from qb_question_content c
  join qb_past_questions pq on pq.id = c.past_question_id
  where c.answer_type = 'mcq' and c.stem_blocks is not null and coalesce(c.correct_answer ->> 'option', '') ~ '^[A-H]$'
    and public.pp__bank_owner_ok(c.owner_id) and (p_subject is null or pq.subject_code = p_subject)
  on conflict (past_question_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Picks multiple-choice questions for a duel from the subject (and topic), new to the players first.
create or replace function public.pp__duel_pick(p_subject text, p_topic int, p_n int, p_uids uuid[]) returns int[]
language plpgsql volatile security definer set search_path = public as $$
declare ids int[];
begin
  if not exists (select 1 from pp_duel_pool where subject_code = p_subject) then perform pp__duel_pool_fill(p_subject); end if;
  select array_agg(id order by rn) into ids from (
    select x.past_question_id id, row_number() over (order by
        exists (select 1 from pp_served s where s.past_question_id = x.past_question_id and s.user_id = any(p_uids)), random()) rn
    from pp_duel_pool x
    where x.subject_code = p_subject and (p_topic is null or x.topic_id = p_topic)
    order by rn limit greatest(1, least(p_n, 20))) y;
  -- The pool can be a day old: keep only questions that are still in the bank.
  select array_agg(i order by o) into ids from unnest(ids) with ordinality u(i, o) where pp__duel_key(i) is not null;
  return ids;
end $$;

-- The correct option, kept on the server.
create or replace function public.pp__duel_key(p_pq int) returns text
language sql stable security definer set search_path = public as $$
  select c.correct_answer ->> 'option' from qb_question_content c
  where c.past_question_id = p_pq and public.pp__bank_owner_ok(c.owner_id) and c.answer_type = 'mcq' limit 1
$$;

-- A question as a player sees it: no answer, mark scheme, explanations or source links.
create or replace function public.pp__duel_question(p_pq int) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.app__part_json(p_pq) - 'correct_answer' - 'mark_scheme_blocks' - 'ai_explanation_blocks'
         - 'examiner_comment_blocks' - 'ms_url' - 'er_url' - 'qp_url' - 'solution_blocks'
$$;

-- Sends a broadcast on a private channel. Never fails the caller (Realtime may be off).
create or replace function public.pp__rt(p_topic text, p_event text, p_payload jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(coalesce(p_payload, '{}'::jsonb), p_event, p_topic, true);
exception when others then null;
end $$;

-- Hands the duel's questions to a real player: paper lock, daily scan limit (all or none), served list.
create or replace function public.pp__duel_grant(p_uid uuid, p_duel public.pp_duels) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not pp__subject_open(p_duel.subject_code, p_uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  perform pp__grant_scans(p_uid, p_duel.question_ids, true, true);
  perform pp__mark_served(p_uid, p_duel.question_ids, 'duel', null);
end $$;

-- ---------- bot play, planned on the server ----------
-- Each answer is decided now from the bot's skill for the subject, the question's difficulty and the bot's
-- speed. Rows wait unopened; a row "happens" only when its round opens (pp__duel_round_open).
create or replace function public.pp__bot_plan(p_player bigint, p_duel public.pp_duels, p_bot public.pp_bots) returns void
language plpgsql security definer set search_path = public as $$
declare i int; n int := cardinality(p_duel.question_ids);
  acc numeric; base numeric := coalesce((p_bot.skill ->> p_duel.subject_code)::numeric, (p_bot.skill ->> 'default')::numeric, 60);
  diff int; v_ms int; ok boolean; v_key text; opts text[]; pick text;
  cap int := p_duel.per_q_s * 1000 - 800;
begin
  for i in 1..n loop
    select coalesce(pq.difficulty, 3) into diff from qb_past_questions pq where pq.id = p_duel.question_ids[i];
    v_key := pp__duel_key(p_duel.question_ids[i]);
    select coalesce(array_agg(o ->> 'id'), array['A','B','C','D']) into opts
    from qb_question_content c, jsonb_array_elements(case when jsonb_typeof(c.options) = 'array' then c.options else '[]'::jsonb end) o
    where c.past_question_id = p_duel.question_ids[i] and public.pp__bank_owner_ok(c.owner_id) and (o ->> 'id') ~ '^[A-H]$';
    acc := least(0.98, greatest(0.05, base / 100.0 - (coalesce(diff, 3) - 3) * 0.07));
    ok := random() < acc;
    v_ms := greatest(1500, least(cap, round(((p_bot.speed_min_s + random() * (p_bot.speed_max_s - p_bot.speed_min_s))
              * (0.85 + coalesce(diff, 3) * 0.05)) * 1000)::int));
    if ok then pick := v_key;
    else
      pick := (select x from unnest(opts) x where x is distinct from v_key order by random() limit 1);
      if pick is null then pick := v_key; ok := true; end if;
    end if;
    insert into pp_duel_answers(player_id, idx, served_at, answered_at, choice, correct, ms, points)
    values (p_player, i - 1, null, null, pick, ok, v_ms, ok::int);
  end loop;
  if random() < 0.6 then
    insert into pp_duel_reactions(duel_id, player_id, code, created_at)
    values (p_duel.id, p_player, (array['gl','e_muscle','e_target'])[1 + floor(random() * 3)::int], p_duel.starts_at - interval '1 second');
  end if;
  update pp_bots set duels = duels + 1, last_duel_at = now() where user_id = p_bot.user_id;
end $$;

-- Opens a live round: bots' planned answers for it get their real times.
create or replace function public.pp__duel_round_open(p_duel uuid, p_idx int, p_at timestamptz) returns void
language sql security definer set search_path = public as $$
  update pp_duel_answers x set served_at = p_at, answered_at = p_at + make_interval(secs => x.ms / 1000.0)
  from pp_duel_players pl
  where pl.id = x.player_id and pl.duel_id = p_duel and pl.is_bot and x.idx = p_idx and x.served_at is null
$$;

-- ---------- creating duels ----------
create or replace function public.pp__duel_new(p_kind text, p_subject text, p_topic int, p_creator uuid, p_uids uuid[], p_has_bot boolean)
returns public.pp_duels language plpgsql security definer set search_path = public as $$
declare d pp_duels; n int; per int := pp__arena_int('question_s', 45); ids int[]; st timestamptz;
begin
  n := case when p_kind = 'live' then pp__arena_int('live_questions', 10) else pp__arena_int('link_questions', 10) end;
  ids := pp__duel_pick(p_subject, p_topic, n, p_uids);
  if ids is null or cardinality(ids) < least(n, 3) then
    raise exception 'There are not enough multiple choice questions for that choice yet. Try the whole subject.' using errcode = 'P0001', hint = 'no_questions';
  end if;
  -- Live matches open after a 5 second intro (cards, and both phones fetch the pictures).
  st := case when p_kind = 'live' then now() + interval '5 seconds' else now() end;
  insert into pp_duels(kind, subject_code, topic_id, question_ids, per_q_s, created_by, has_bot, starts_at, cur_at, ends_at, link_code)
  values (p_kind, p_subject, p_topic, ids, per, p_creator, p_has_bot, st,
          case when p_kind = 'live' then st end,
          case when p_kind = 'live' then st + make_interval(secs => cardinality(ids) * (per + 3) + 30)
               else now() + make_interval(days => pp__arena_int('link_days', 7)) end,
          case when p_kind = 'link' then (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
                                          from generate_series(1, 8)) end)
  returning * into d;
  return d;
end $$;

create or replace function public.pp__duel_add_player(p_duel public.pp_duels, p_uid uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare pid bigint; bot pp_bots;
begin
  select * into bot from pp_bots where user_id = p_uid;
  insert into pp_duel_players(duel_id, user_id, is_bot, name, avatar)
  values (p_duel.id, p_uid, bot.user_id is not null,
          case when bot.user_id is not null then (select display_name from pp_profiles where user_id = p_uid) else pp__arena_name(p_uid) end,
          bot.avatar)
  returning id into pid;
  if bot.user_id is not null then
    perform pp__bot_plan(pid, p_duel, bot);
    perform pp__duel_round_open(p_duel.id, 0, p_duel.starts_at);
  end if;
  return pid;
end $$;

-- ---------- finishing a duel and paying duel_win ----------
-- p_force settles now (a player left, or time is up).
create or replace function public.pp__duel_settle(p_id uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare d pp_duels; n int; best int; nbest int; nleft int; w record; l record; got int; bot_pl bigint;
begin
  select * into d from pp_duels where id = p_id for update;
  if d.id is null or d.status <> 'active' then return; end if;
  n := cardinality(d.question_ids);
  if not p_force and now() < d.ends_at then
    if d.kind = 'live' and d.cur_idx < n then return; end if;
    if d.kind = 'link' and ((select count(*) from pp_duel_players where duel_id = d.id) < 2
        or exists (select 1 from pp_duel_players where duel_id = d.id and done_at is null)) then return; end if;
  end if;

  -- Totals from answers that have happened.
  update pp_duel_players pl set
    score = coalesce(a.a_s, 0), answered = coalesce(a.a_n, 0), total_ms = coalesce(a.a_t, 0),
    done_at = coalesce(least(pl.done_at, now()), now())
  from (select pl2.id, sum(x.points) a_s, count(x.choice) a_n, sum(coalesce(x.ms, 0)) a_t
        from pp_duel_players pl2 left join pp_duel_answers x on x.player_id = pl2.id and x.answered_at <= now()
        where pl2.duel_id = d.id group by pl2.id) a
  where pl.id = a.id;

  if (select count(*) from pp_duel_players where duel_id = d.id) < 2 then
    update pp_duels set status = 'expired', finished_at = now() where id = d.id;
    return;
  end if;
  select count(*) into nleft from pp_duel_players where duel_id = d.id and left_at is not null;
  if nleft > 0 then
    -- Leaving a live match counts as a loss.
    update pp_duel_players set result = case when left_at is not null then 'loss' else 'win' end where duel_id = d.id;
    select count(*) into nbest from pp_duel_players where duel_id = d.id and result = 'win';
  else
    select max(score) into best from pp_duel_players where duel_id = d.id;
    select count(*) into nbest from pp_duel_players where duel_id = d.id and score = best;
    update pp_duel_players set result = case when score < best then 'loss' when nbest > 1 then 'draw' else 'win' end where duel_id = d.id;
  end if;
  update pp_duels set status = 'finished', finished_at = now(), cur_idx = n where id = d.id;
  update pp_bots b set wins = wins + 1 from pp_duel_players pl where pl.duel_id = d.id and pl.is_bot and pl.result = 'win' and b.user_id = pl.user_id;
  select id into bot_pl from pp_duel_players where duel_id = d.id and is_bot limit 1;
  if bot_pl is not null and random() < 0.7 then
    insert into pp_duel_reactions(duel_id, player_id, code, created_at)
    values (d.id, bot_pl, (array['gg','e_clap','nice'])[1 + floor(random() * 3)::int], now() + interval '1 second');
  end if;

  -- duel_win credits (Admin > Credits rule, with its daily cap and the monthly and lifetime caps):
  -- real opponents only, the loser answered at least half, neither account is brand new (5 practised
  -- questions each), and one paid win per pair of students a day.
  if not d.has_bot and nbest = 1 then
    select * into w from pp_duel_players where duel_id = d.id and result = 'win';
    select * into l from pp_duel_players where duel_id = d.id and result = 'loss' order by score desc limit 1;
    if w.user_id is not null and l.user_id is not null and not w.is_bot and not l.is_bot
       and not pp__is_bot(w.user_id) and not pp__is_bot(l.user_id)
       and l.answered * 2 >= n
       and (select count(*) from (select 1 from pp_attempts where user_id = w.user_id limit 5) x) >= 5
       and (select count(*) from (select 1 from pp_attempts where user_id = l.user_id limit 5) x) >= 5
       and not exists (select 1 from pp_duel_players pw join pp_duel_players pl2 on pl2.duel_id = pw.duel_id and pl2.id <> pw.id
                       join pp_duels dd on dd.id = pw.duel_id
                       where pw.user_id = w.user_id and pl2.user_id = l.user_id and pw.credited > 0
                         and dd.finished_at > now() - interval '24 hours') then
      got := pp__grant_rule(w.user_id, 'duel_win', d.id::text, 'Won a duel');
      if got > 0 then update pp_duel_players set credited = got where id = w.id; end if;
    end if;
  end if;
  perform pp__rt('duel:' || d.id, 'tick', jsonb_build_object('status', 'finished'));
end $$;

-- Moves a live match on: closes the current round when both have answered or time is up (missed answers
-- score 0), then opens the next after a 1.5 second reveal. Safe to call from any player's request.
create or replace function public.pp__duel_advance(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d pp_duels; n int; dl timestamptz; endt timestamptz; k int := 0;
begin
  select * into d from pp_duels where id = p_id for update;
  if d.id is null or d.kind <> 'live' or d.status <> 'active' then return; end if;
  n := cardinality(d.question_ids);
  loop
    k := k + 1;
    exit when k > n + 1 or d.cur_idx >= n or now() < d.cur_at;
    dl := d.cur_at + make_interval(secs => d.per_q_s);
    if now() < dl + interval '1 second' and exists (
        select 1 from pp_duel_players pl where pl.duel_id = d.id and pl.left_at is null
          and not exists (select 1 from pp_duel_answers x where x.player_id = pl.id and x.idx = d.cur_idx
                          and x.answered_at is not null and x.answered_at <= now())) then
      exit;
    end if;
    insert into pp_duel_answers(player_id, idx, served_at, answered_at, choice, correct, ms, points)
    select pl.id, d.cur_idx, d.cur_at, dl, null, false, d.per_q_s * 1000, 0
    from pp_duel_players pl where pl.duel_id = d.id and not pl.is_bot
    on conflict (player_id, idx) do nothing;
    select max(least(x.answered_at, dl)) into endt from pp_duel_answers x join pp_duel_players pl on pl.id = x.player_id
    where pl.duel_id = d.id and x.idx = d.cur_idx and x.answered_at is not null;
    endt := coalesce(endt, dl);
    if d.cur_idx + 1 >= n then
      update pp_duel_players set done_at = coalesce(done_at, endt) where duel_id = d.id;
      update pp_duels set cur_idx = n where id = d.id;
      perform pp__duel_settle(d.id);
      return;
    end if;
    update pp_duels set cur_idx = cur_idx + 1, cur_at = greatest(endt, d.cur_at) + interval '1.5 seconds'
    where id = d.id returning * into d;
    perform pp__duel_round_open(d.id, d.cur_idx, d.cur_at);
    perform pp__rt('duel:' || d.id, 'tick', jsonb_build_object('idx', d.cur_idx));
  end loop;
end $$;

-- Settles a few overdue duels; called from the arena calls, and nightly.
create or replace function public.pp__duel_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from pp_duels where status = 'active' and ends_at < now() order by ends_at limit 5 for update skip locked loop
    perform pp__duel_settle(r.id, true);
  end loop;
  delete from pp_arena_queue where seen_at < now() - interval '30 seconds';
end $$;

-- ---------- state for a player ----------
create or replace function public.pp__duel_view(p_id uuid, p_uid uuid, p_since bigint default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d pp_duels; me pp_duel_players; n int; res jsonb; codes text[] := pp__duel_reaction_codes(); fin boolean;
  lim int; mine pp_duel_answers;
begin
  select * into d from pp_duels where id = p_id;
  select * into me from pp_duel_players where duel_id = p_id and user_id = p_uid;
  if d.id is null or me.id is null then return null; end if;
  n := cardinality(d.question_ids);
  fin := d.status <> 'active';
  -- Live: only closed rounds count towards a shown score. Link: nothing per question until both finish.
  lim := case when fin then n when d.kind = 'live' then d.cur_idx else 0 end;
  res := jsonb_build_object(
    'id', d.id, 'kind', d.kind, 'subject_code', d.subject_code, 'topic_id', d.topic_id, 'n', n, 'per_q_s', d.per_q_s,
    'status', d.status, 'starts_at', d.starts_at, 'ends_at', d.ends_at, 'server_now', now(),
    'link_code', case when d.kind = 'link' and d.created_by = p_uid and d.status = 'active' then d.link_code end,
    'counts', not d.has_bot,
    'players', (select coalesce(jsonb_agg(jsonb_build_object(
        'player_id', pl.id, 'me', pl.id = me.id, 'name', pl.name, 'avatar', pl.avatar,
        'is_bot', pl.is_bot, 'label', case when pl.is_bot then 'Practice bot' end,
        'answered', v.v_n,
        'score', case when fin or d.kind = 'live' then v.v_s end,
        'done', pl.done_at is not null and pl.done_at <= now(), 'left', pl.left_at is not null,
        'result', pl.result, 'credited', case when pl.id = me.id then pl.credited end)
        order by pl.id), '[]'::jsonb)
      from pp_duel_players pl
      cross join lateral (select (count(*) filter (where x.choice is not null or x.idx < lim))::int v_n,
                                 coalesce(sum(x.points) filter (where x.idx < lim), 0)::int v_s
                          from pp_duel_answers x where x.player_id = pl.id and x.answered_at <= now()) v
      where pl.duel_id = d.id),
    'reactions', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'mine', r.player_id = me.id, 'code', r.code) order by r.id), '[]'::jsonb)
      from (select * from pp_duel_reactions r where r.duel_id = d.id and r.id > coalesce(p_since, 0) and r.created_at <= now()
              and r.code = any(codes) order by r.id desc limit 20) r));
  if d.kind = 'live' and not fin then
    select * into mine from pp_duel_answers where player_id = me.id and idx = d.cur_idx;
    res := res || jsonb_build_object('round', jsonb_build_object(
      'idx', d.cur_idx, 'opens_at', d.cur_at, 'closes_at', d.cur_at + make_interval(secs => d.per_q_s),
      'answered', mine.answered_at is not null, 'choice', mine.choice,
      'q', case when mine.answered_at is null then pp__duel_question(d.question_ids[d.cur_idx + 1]) end,
      'q_next', case when d.cur_idx + 1 < n then pp__duel_question(d.question_ids[d.cur_idx + 2]) end));
  end if;
  if d.kind = 'live' and d.cur_idx > 0 then
    -- The last closed round, revealed to both.
    res := res || jsonb_build_object('last', (
      select jsonb_build_object('idx', d.cur_idx - 1, 'answer', pp__duel_key(d.question_ids[d.cur_idx]),
        'players', jsonb_object_agg(pl.id::text, jsonb_build_object('choice', x.choice, 'correct', coalesce(x.correct, false))))
      from pp_duel_players pl left join pp_duel_answers x on x.player_id = pl.id and x.idx = d.cur_idx - 1 and x.answered_at <= now()
      where pl.duel_id = d.id));
  end if;
  if fin then
    res := res || jsonb_build_object('review', (
      select jsonb_agg(jsonb_build_object('idx', i - 1, 'past_question_id', d.question_ids[i],
          'answer', pp__duel_key(d.question_ids[i]),
          'players', (select jsonb_object_agg(pl.id::text, jsonb_build_object('choice', x.choice, 'correct', coalesce(x.correct, false), 'ms', x.ms))
                      from pp_duel_players pl left join pp_duel_answers x on x.player_id = pl.id and x.idx = i - 1 and x.answered_at <= now()
                      where pl.duel_id = d.id)) order by i)
      from generate_series(1, n) i));
  end if;
  return res;
end $$;

-- ---------- live arena ----------
-- Presence and the Realtime cap: Realtime is offered while fewer than realtime_cap students have the arena open.
create or replace function public.pp__arena_seen(p_uid uuid, p_rt boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare cap int := pp__arena_int('realtime_cap', 150); live int; allow boolean; v_day date := (now() at time zone 'utc')::date; was boolean;
begin
  select realtime into was from pp_arena_presence where user_id = p_uid and seen_at > now() - interval '60 seconds';
  select count(*) into live from pp_arena_presence where realtime and seen_at > now() - interval '60 seconds' and user_id <> p_uid;
  allow := coalesce(p_rt, true) and (coalesce(was, false) or live < cap);
  insert into pp_arena_presence(user_id, seen_at, realtime) values (p_uid, now(), allow)
  on conflict (user_id) do update set seen_at = now(), realtime = allow;
  insert into pp_arena_peaks(day, peak, refused) values (v_day, live + allow::int, (coalesce(p_rt, true) and not allow)::int)
  on conflict (day) do update set peak = greatest(pp_arena_peaks.peak, excluded.peak), refused = pp_arena_peaks.refused + excluded.refused;
  return allow;
end $$;

-- Waiting and playing counts per subject (real students only; bots are never in the queue), cached 5 seconds.
create or replace function public.pp__arena_counts() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c pp_arena_cache; v jsonb;
begin
  select * into c from pp_arena_cache where key = 'lobby';
  if c.key is not null and c.at > now() - interval '5 seconds' then return c.data; end if;
  select coalesce(jsonb_object_agg(s, jsonb_build_object('waiting', w, 'playing', p)), '{}'::jsonb) into v from (
    select s, sum(w)::int w, sum(p)::int p from (
      select subject_code s, 1 w, 0 p from pp_arena_queue where duel_id is null and seen_at > now() - interval '15 seconds'
      union all
      select d.subject_code, 0, 1 from pp_duels d join pp_duel_players pl on pl.duel_id = d.id and not pl.is_bot
      where d.kind = 'live' and d.status = 'active' and d.ends_at > now()) x group by s) y;
  insert into pp_arena_cache(key, data, at) values ('lobby', v, now())
  on conflict (key) do update set data = excluded.data, at = now();
  return v;
end $$;

-- Tells students looking at a subject that its counts changed (at most every 5 seconds per subject).
create or replace function public.pp__arena_announce(p_subject text) returns void
language plpgsql security definer set search_path = public as $$
declare k text := 'bc:' || p_subject; last timestamptz; v jsonb;
begin
  select at into last from pp_arena_cache where key = k;
  if last is not null and last > now() - interval '5 seconds' then return; end if;
  insert into pp_arena_cache(key, data, at) values (k, null, now()) on conflict (key) do update set at = now();
  delete from pp_arena_cache where key = 'lobby';
  v := pp__arena_counts() -> p_subject;
  perform pp__rt('arena:s:' || p_subject, 'counts', coalesce(v, '{"waiting":0,"playing":0}'::jsonb));
end $$;

-- Pairs a waiting student with another waiting real student (never with a bot: a bot is only played
-- when the student picks "Play a practice bot").
create or replace function public.pp__arena_match(p_uid uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me pp_arena_queue; other pp_arena_queue; d pp_duels;
begin
  select * into me from pp_arena_queue where user_id = p_uid for update;
  if me.user_id is null then return null; end if;
  if me.duel_id is not null then return me.duel_id; end if;

  for other in select * from pp_arena_queue q
      where q.user_id <> p_uid and q.duel_id is null and q.subject_code = me.subject_code
        and (q.topic_id is null or me.topic_id is null or q.topic_id = me.topic_id)
        and q.seen_at > now() - interval '15 seconds'
      order by q.joined_at limit 5 for update skip locked loop
    continue when pp__arena_blocked(p_uid, other.user_id);
    begin
      d := pp__duel_new('live', me.subject_code, coalesce(me.topic_id, other.topic_id), null, array[p_uid, other.user_id], false);
      perform pp__duel_grant(other.user_id, d);
    exception when others then
      -- the other student can't take these questions now (limit reached or subject closed): drop them from the queue
      delete from pp_arena_queue where user_id = other.user_id;
      perform pp__rt('arena:u:' || other.user_id, 'left', jsonb_build_object('reason', 'limit'));
      continue;
    end;
    perform pp__duel_grant(p_uid, d);
    perform pp__duel_add_player(d, p_uid);
    perform pp__duel_add_player(d, other.user_id);
    update pp_arena_queue set duel_id = d.id where user_id in (p_uid, other.user_id);
    perform pp__rt('arena:u:' || other.user_id, 'matched', jsonb_build_object('duel_id', d.id));
    perform pp__arena_announce(me.subject_code);
    return d.id;
  end loop;
  return null;
end $$;

-- Opening the arena screen: counts for the student's subjects, settings, and whether Realtime is on.
create or replace function public.app_arena_enter(p_realtime boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); rt boolean; q pp_arena_queue;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__duel_sweep();
  rt := pp__arena_seen(uid, p_realtime);
  select * into q from pp_arena_queue where user_id = uid;
  return jsonb_build_object(
    'enabled', pp__arena_on('enabled', true),
    'bots', pp__arena_on('bots_enabled', true),
    'realtime', rt,
    'counts', pp__arena_counts(),
    'open', to_jsonb(pp__open_subjects(uid)),
    'question_s', pp__arena_int('question_s', 45),
    'live_questions', pp__arena_int('live_questions', 10),
    'link_questions', pp__arena_int('link_questions', 10),
    'bot_wait_s', pp__arena_int('bot_wait_s', 20),
    'scan_room', pp__scan_room(uid),
    'queued', case when q.user_id is not null then jsonb_build_object('subject_code', q.subject_code, 'topic_id', q.topic_id, 'duel_id', q.duel_id) end,
    'active', (select pl.duel_id from pp_duel_players pl join pp_duels d on d.id = pl.duel_id
               where pl.user_id = uid and d.kind = 'live' and d.status = 'active' and d.ends_at > now()
                 and pl.left_at is null order by pl.joined_at desc limit 1));
end $$;

-- Waiting counts for the Compete card (cached; does not open Realtime or mark the student as in the arena).
create or replace function public.app_arena_counts() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v jsonb := '{}'::jsonb; k text; o text[];
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__arena_on('enabled', true) then return jsonb_build_object('enabled', false, 'counts', '{}'::jsonb); end if;
  o := pp__open_subjects(uid);
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v from jsonb_each(pp__arena_counts()) where key = any(o);
  return jsonb_build_object('enabled', true, 'counts', v);
end $$;

-- Heartbeat while the arena screen is open (every 25 s), so the Realtime count stays right.
-- Without Realtime the lobby calls this every 5 seconds for the cached counts.
create or replace function public.app_arena_ping(p_realtime boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return jsonb_build_object('realtime', pp__arena_seen(uid, p_realtime), 'counts', pp__arena_counts());
end $$;

create or replace function public.app_arena_find(p_subject text, p_topic int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); did uuid; n int := pp__arena_int('live_questions', 10); prior pp_arena_queue;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__arena_on('enabled', true) then raise exception 'The arena is closed right now. Try a duel by link instead.' using errcode = 'P0001'; end if;
  if not pp__subject_open(p_subject, uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  if pp__scan_room(uid) < n then
    raise exception 'You have used today''s questions for your plan. More open at midnight UTC.' using errcode = 'P0001', hint = 'scan_daily_limit';
  end if;
  perform pp__duel_sweep();
  select * into prior from pp_arena_queue where user_id = uid;
  if prior.duel_id is not null and exists (select 1 from pp_duels where id = prior.duel_id and status = 'active') then
    return jsonb_build_object('status', 'matched', 'duel_id', prior.duel_id);
  end if;
  insert into pp_arena_queue(user_id, subject_code, topic_id) values (uid, p_subject, p_topic)
  on conflict (user_id) do update set subject_code = excluded.subject_code, topic_id = excluded.topic_id, duel_id = null, seen_at = now(),
    joined_at = case when pp_arena_queue.subject_code = excluded.subject_code and pp_arena_queue.topic_id is not distinct from excluded.topic_id
                       and pp_arena_queue.duel_id is null then pp_arena_queue.joined_at else now() end;
  did := pp__arena_match(uid);
  if did is null then perform pp__arena_announce(p_subject); end if;
  return case when did is not null then jsonb_build_object('status', 'matched', 'duel_id', did)
    else jsonb_build_object('status', 'waiting', 'counts', pp__arena_counts() -> p_subject, 'waited_s', 0,
                            'bot_after_s', case when pp__arena_on('bots_enabled', true) then pp__arena_int('bot_wait_s', 20) end) end;
end $$;

-- Called every 3 seconds while waiting: keeps the place in the queue and pairs when it can.
create or replace function public.app_arena_poll() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); did uuid; q pp_arena_queue; waited int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  update pp_arena_queue set seen_at = now() where user_id = uid returning * into q;
  if q.user_id is null then return jsonb_build_object('status', 'none'); end if;
  did := pp__arena_match(uid);
  waited := extract(epoch from now() - q.joined_at)::int;
  return case when did is not null then jsonb_build_object('status', 'matched', 'duel_id', did)
    else jsonb_build_object('status', 'waiting', 'counts', pp__arena_counts() -> q.subject_code, 'waited_s', waited,
      'bot_ready', pp__arena_on('bots_enabled', true) and waited >= pp__arena_int('bot_wait_s', 20)) end;
end $$;

-- The student picked "Play a practice bot" after waiting. The match is labelled and never counts.
create or replace function public.app_arena_bot() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); q pp_arena_queue; bot pp_bots; d pp_duels; h int := extract(hour from now() at time zone 'Asia/Karachi')::int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into q from pp_arena_queue where user_id = uid for update;
  if q.user_id is null then raise exception 'Start looking for a match first.' using errcode = 'P0001'; end if;
  if q.duel_id is not null then return jsonb_build_object('status', 'matched', 'duel_id', q.duel_id); end if;
  if not pp__arena_on('bots_enabled', true) then raise exception 'Practice bots are off right now.' using errcode = 'P0001'; end if;
  if q.joined_at > now() - make_interval(secs => pp__arena_int('bot_wait_s', 20)) then
    raise exception 'Keep waiting a few more seconds for a real player.' using errcode = 'P0001', hint = 'too_soon';
  end if;
  select b.* into bot from pp_bots b join pp_profiles p on p.user_id = b.user_id and p.is_bot
  where not b.paused and (cardinality(b.active_hours) = 0 or h = any(b.active_hours))
  order by (b.skill ? q.subject_code) desc, b.last_duel_at nulls first, random() limit 1
  for update of b skip locked;
  if bot.user_id is null then raise exception 'No practice bot is free right now. Try a duel link instead.' using errcode = 'P0001', hint = 'no_bot'; end if;
  d := pp__duel_new('live', q.subject_code, q.topic_id, null, array[uid], true);
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  perform pp__duel_add_player(d, bot.user_id);
  update pp_arena_queue set duel_id = d.id where user_id = uid;
  perform pp__arena_announce(q.subject_code);
  return jsonb_build_object('status', 'matched', 'duel_id', d.id);
end $$;

create or replace function public.app_arena_leave() returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s text;
begin
  if uid is null then return; end if;
  delete from pp_arena_queue where user_id = uid returning subject_code into s;
  delete from pp_arena_presence where user_id = uid;
  if s is not null then perform pp__arena_announce(s); end if;
end $$;

-- ---------- duels by link ----------
create or replace function public.app_duel_link_create(p_subject text, p_topic int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not pp__subject_open(p_subject, uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  if (select count(*) from pp_duels where created_by = uid and kind = 'link' and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You have made 20 duel links today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  d := pp__duel_new('link', p_subject, p_topic, uid, array[uid], false);
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  return jsonb_build_object('duel_id', d.id, 'code', d.link_code, 'n', cardinality(d.question_ids), 'ends_at', d.ends_at);
end $$;

create or replace function public.app_duel_link_info(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; host pp_duel_players; mine boolean; np int; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__duel_settle(d2.id, true) from pp_duels d2 where d2.link_code = v_code and d2.status = 'active' and d2.ends_at < now();
  select * into d from pp_duels where link_code = v_code and kind = 'link';
  if d.id is null then return jsonb_build_object('found', false); end if;
  select * into host from pp_duel_players where duel_id = d.id order by id limit 1;
  mine := exists (select 1 from pp_duel_players where duel_id = d.id and user_id = uid);
  select count(*) into np from pp_duel_players where duel_id = d.id;
  return jsonb_build_object('found', true, 'duel_id', case when mine then d.id end, 'mine', mine,
    'subject_code', d.subject_code, 'n', cardinality(d.question_ids), 'per_q_s', d.per_q_s,
    'from', host.name, 'status', d.status, 'full', np >= 2 and not mine, 'ends_at', d.ends_at,
    'open_for_me', pp__subject_open(d.subject_code, uid));
end $$;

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
  if (select count(*) from pp_duel_players where duel_id = d.id) >= 2 then
    raise exception 'This duel already has two players. Start your own!' using errcode = 'P0001';
  end if;
  if d.created_by is not null and pp__arena_blocked(uid, d.created_by) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  return jsonb_build_object('duel_id', d.id);
end $$;

-- ---------- playing ----------
-- Duel by link: the player's current question (serves the next one if needed; a question left too long
-- counts as missed). Live matches use app_duel_state instead (shared rounds).
create or replace function public.app_duel_next(p_duel uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; me pp_duel_players; cur pp_duel_answers; n int; nxt int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where id = p_duel;
  select * into me from pp_duel_players where duel_id = p_duel and user_id = uid for update;
  if d.id is null or me.id is null then raise exception 'You are not in this duel' using errcode = '42501'; end if;
  if d.kind = 'live' then return app_duel_state(p_duel, 0); end if;
  n := cardinality(d.question_ids);
  if d.status <> 'active' or me.done_at is not null then
    return jsonb_build_object('done', true, 'correct_so_far', (select count(*) filter (where correct) from pp_duel_answers where player_id = me.id));
  end if;
  if not pp__subject_open(d.subject_code, uid) then raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed'; end if;
  select * into cur from pp_duel_answers where player_id = me.id and answered_at is null order by idx limit 1;
  if cur.player_id is not null and now() > cur.served_at + make_interval(secs => d.per_q_s + 3) then
    update pp_duel_answers set answered_at = served_at + make_interval(secs => d.per_q_s), correct = false, ms = d.per_q_s * 1000, points = 0
    where player_id = me.id and idx = cur.idx;
    cur := null;
  end if;
  if cur.player_id is null then
    select coalesce(max(idx) + 1, 0) into nxt from pp_duel_answers where player_id = me.id;
    if nxt >= n or now() >= d.ends_at then
      update pp_duel_players set done_at = now() where id = me.id;
      perform pp__duel_settle(d.id);
      return jsonb_build_object('done', true, 'correct_so_far', (select count(*) filter (where correct) from pp_duel_answers where player_id = me.id));
    end if;
    insert into pp_duel_answers(player_id, idx, served_at) values (me.id, nxt, now()) returning * into cur;
  end if;
  return jsonb_build_object('done', false, 'idx', cur.idx, 'n', n, 'served_at', cur.served_at, 'server_now', now(),
    'per_q_s', d.per_q_s, 'q', pp__duel_question(d.question_ids[cur.idx + 1]),
    'q_next', case when cur.idx + 1 < n then pp__duel_question(d.question_ids[cur.idx + 2]) end);
end $$;

-- Marks an answer on the server. Live: the round's answer is revealed to both once the round closes.
-- Link: nothing is revealed until both players have finished.
create or replace function public.app_duel_answer(p_duel uuid, p_idx int, p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; me pp_duel_players; cur pp_duel_answers; v_key text; ok boolean; v_ms int;
  v_choice text := upper(left(btrim(coalesce(p_choice, '')), 1));
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if v_choice !~ '^[A-H]$' then raise exception 'Pick one of the options' using errcode = '22023'; end if;
  select * into d from pp_duels where id = p_duel;
  if d.id is null then raise exception 'You are not in this duel' using errcode = '42501'; end if;
  if d.kind = 'live' then perform pp__duel_advance(p_duel); select * into d from pp_duels where id = p_duel; end if;
  select * into me from pp_duel_players where duel_id = p_duel and user_id = uid for update;
  if me.id is null then raise exception 'You are not in this duel' using errcode = '42501'; end if;
  if p_idx is null or p_idx < 0 or p_idx >= cardinality(d.question_ids) then
    raise exception 'That question is already done' using errcode = 'P0001', hint = 'stale';
  end if;
  v_key := pp__duel_key(d.question_ids[p_idx + 1]);

  if d.kind = 'live' then
    if d.status <> 'active' or me.left_at is not null or p_idx <> d.cur_idx or now() < d.cur_at
       or now() > d.cur_at + make_interval(secs => d.per_q_s + 1) then
      raise exception 'That question is already done' using errcode = 'P0001', hint = 'stale';
    end if;
    v_ms := least(greatest(0, round(extract(epoch from now() - d.cur_at) * 1000))::int, d.per_q_s * 1000);
    ok := v_choice = v_key;
    insert into pp_duel_answers(player_id, idx, served_at, answered_at, choice, correct, ms, points)
    values (me.id, p_idx, d.cur_at, now(), v_choice, ok, v_ms, ok::int)
    on conflict (player_id, idx) do nothing;
    if not found then raise exception 'That question is already done' using errcode = 'P0001', hint = 'stale'; end if;
    perform pp__rt('duel:' || d.id, 'tick', jsonb_build_object('idx', p_idx));
    perform pp__duel_advance(p_duel);
    return pp__duel_view(p_duel, uid, 0);
  end if;

  -- duel by link
  select * into cur from pp_duel_answers where player_id = me.id and idx = p_idx;
  if d.status <> 'active' or cur.player_id is null or cur.answered_at is not null then
    raise exception 'That question is already done' using errcode = 'P0001', hint = 'stale';
  end if;
  v_ms := greatest(0, round(extract(epoch from now() - cur.served_at) * 1000))::int;
  ok := v_choice = v_key and v_ms <= (d.per_q_s + 2) * 1000;
  update pp_duel_answers set answered_at = now(), choice = v_choice, correct = ok, ms = least(v_ms, d.per_q_s * 1000), points = ok::int
  where player_id = me.id and idx = p_idx;
  return jsonb_build_object('saved', true, 'late', v_ms > (d.per_q_s + 2) * 1000) || app_duel_next(p_duel);
end $$;

-- Live: moves the match on and returns everything the match screen shows. Link: the duel's state.
create or replace function public.app_duel_state(p_duel uuid, p_since bigint default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v jsonb; d pp_duels;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where id = p_duel;
  if d.id is null or not exists (select 1 from pp_duel_players where duel_id = p_duel and user_id = uid) then
    raise exception 'You are not in this duel' using errcode = '42501';
  end if;
  if d.status = 'active' and d.ends_at < now() then perform pp__duel_settle(p_duel, true);
  elsif d.kind = 'live' then perform pp__duel_advance(p_duel);
  end if;
  if d.kind = 'live' and d.status = 'active' and not pp__subject_open(d.subject_code, uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  v := pp__duel_view(p_duel, uid, p_since);
  update pp_arena_presence set seen_at = now() where user_id = uid;
  return v;
end $$;

-- Leaving: a live match ends at once and counts as a loss; in a duel by link the questions left count as missed.
create or replace function public.app_duel_leave(p_duel uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; me pp_duel_players;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where id = p_duel for update;
  select * into me from pp_duel_players where duel_id = p_duel and user_id = uid for update;
  if d.id is null or me.id is null then raise exception 'You are not in this duel' using errcode = '42501'; end if;
  if d.status = 'active' then
    if d.kind = 'live' then
      update pp_duel_players set left_at = now(), done_at = now() where id = me.id;
      perform pp__duel_settle(p_duel, true);
      delete from pp_arena_queue where user_id = uid;
    elsif me.done_at is null then
      update pp_duel_answers set answered_at = now(), correct = false, points = 0, ms = d.per_q_s * 1000
      where player_id = me.id and answered_at is null;
      update pp_duel_players set done_at = now() where id = me.id;
      perform pp__duel_settle(p_duel);
    end if;
  end if;
  return pp__duel_view(p_duel, uid, 0);
end $$;

-- Fixed lines and set emojis only, between questions of a live match. At most one every 2 seconds, 15 a match.
create or replace function public.app_duel_react(p_duel uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); me pp_duel_players; last timestamptz; cnt int; rid bigint; d pp_duels;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_code is null or p_code <> all (pp__duel_reaction_codes()) then raise exception 'Unknown reaction' using errcode = '22023'; end if;
  select * into d from pp_duels where id = p_duel;
  select * into me from pp_duel_players where duel_id = p_duel and user_id = uid for update;
  if d.id is null or me.id is null then raise exception 'You are not in this duel' using errcode = '42501'; end if;
  if d.kind <> 'live' then return jsonb_build_object('ok', false); end if;
  select max(created_at), count(*) into last, cnt from pp_duel_reactions where player_id = me.id;
  if cnt >= 15 or (last is not null and last > now() - interval '2 seconds') then
    return jsonb_build_object('ok', false);
  end if;
  insert into pp_duel_reactions(duel_id, player_id, code) values (p_duel, me.id, p_code) returning id into rid;
  perform pp__rt('duel:' || p_duel, 'tick', '{}'::jsonb);
  return jsonb_build_object('ok', true, 'id', rid);
end $$;

-- The student's recent duels (newest first), for "Your duels".
create or replace function public.app_my_duels(p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__duel_settle(d.id, true) from pp_duels d join pp_duel_players pl on pl.duel_id = d.id
    where pl.user_id = uid and d.status = 'active' and d.ends_at < now();
  return coalesce((select jsonb_agg(x order by x.joined_at desc) from (
    select d.id, d.kind, d.subject_code, d.status, d.created_at, me.joined_at, me.result, me.credited,
      case when d.status <> 'active' then me.score end as score,
      me.done_at is not null as done, cardinality(d.question_ids) n, not d.has_bot as counts,
      case when d.kind = 'link' and d.created_by = uid and d.status = 'active' then d.link_code end as link_code,
      (select jsonb_build_object('name', o.name, 'avatar', o.avatar, 'is_bot', o.is_bot, 'label', case when o.is_bot then 'Practice bot' end,
              'done', o.done_at is not null, 'score', case when d.status <> 'active' then o.score end)
       from pp_duel_players o where o.duel_id = d.id and o.id <> me.id limit 1) as opponent
    from pp_duel_players me join pp_duels d on d.id = me.duel_id
    where me.user_id = uid order by me.joined_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50)) x), '[]'::jsonb);
end $$;

-- ---------- Realtime: who may listen on which private channel ----------
-- duel:<id> players of that duel; arena:u:<uid> that student; arena:s:<subject> students the subject is open for.
create or replace function public.pp__arena_can_listen(p_topic text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null or p_topic is null then return false; end if;
  if p_topic ~ '^duel:[0-9a-f-]{36}$' then
    return exists (select 1 from pp_duel_players where duel_id = substr(p_topic, 6)::uuid and user_id = uid);
  elsif p_topic = 'arena:u:' || uid::text then
    return true;
  elsif p_topic ~ '^arena:s:[0-9]{4}$' then
    return pp__subject_open(substr(p_topic, 9), uid);
  end if;
  return false;
end $$;
-- Used inside the Realtime access policy, which runs as the signed-in student.
revoke execute on function public.pp__arena_can_listen(text) from public, anon;
grant execute on function public.pp__arena_can_listen(text) to authenticated;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "cc arena listen" on realtime.messages';
    execute $p$create policy "cc arena listen" on realtime.messages for select to authenticated
      using (realtime.messages.extension = 'broadcast' and public.pp__arena_can_listen((select realtime.topic())))$p$;
    -- No insert policy: students cannot send on these channels (no free text, no presence).
  end if;
end $$;

-- ---------- admin view of the arena ----------
create or replace function public.admin_arena_live() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'realtime_now', (select count(*) from pp_arena_presence where realtime and seen_at > now() - interval '60 seconds'),
    'polling_now', (select count(*) from pp_arena_presence where not realtime and seen_at > now() - interval '60 seconds'),
    'cap', pp__arena_int('realtime_cap', 150), 'plan_limit_free', 200, 'plan_limit_pro', 500,
    'peaks', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'peak', peak, 'refused', refused) order by day desc), '[]'::jsonb)
              from (select * from pp_arena_peaks order by day desc limit 14) p),
    'waiting', (select count(*) from pp_arena_queue where duel_id is null and seen_at > now() - interval '15 seconds'),
    'live_duels', (select count(*) from pp_duels where kind = 'live' and status = 'active' and ends_at > now()),
    'duels_7d', (select jsonb_build_object(
        'live_real', count(*) filter (where kind = 'live' and not has_bot),
        'live_bot', count(*) filter (where kind = 'live' and has_bot),
        'link', count(*) filter (where kind = 'link'),
        'link_finished', count(*) filter (where kind = 'link' and status = 'finished'))
      from pp_duels where created_at > now() - interval '7 days'),
    'credits_7d', (select coalesce(sum(credited), 0) from pp_duel_players pl join pp_duels d on d.id = pl.duel_id
                   where d.finished_at > now() - interval '7 days'));
end $$;

-- ---------- grants ----------
revoke all on function public.pp__duel_reaction_codes(), public.pp__arena_name(uuid), public.pp__arena_blocked(uuid, uuid),
  public.pp__scan_room(uuid), public.pp__duel_pick(text, int, int, uuid[]), public.pp__duel_pool_fill(text),
  public.pp__duel_key(int), public.pp__duel_question(int), public.pp__rt(text, text, jsonb),
  public.pp__duel_grant(uuid, public.pp_duels), public.pp__bot_plan(bigint, public.pp_duels, public.pp_bots),
  public.pp__duel_round_open(uuid, int, timestamptz),
  public.pp__duel_new(text, text, int, uuid, uuid[], boolean), public.pp__duel_add_player(public.pp_duels, uuid),
  public.pp__duel_settle(uuid, boolean), public.pp__duel_advance(uuid), public.pp__duel_sweep(), public.pp__duel_view(uuid, uuid, bigint),
  public.pp__arena_seen(uuid, boolean), public.pp__arena_counts(), public.pp__arena_announce(text), public.pp__arena_match(uuid)
  from public, anon, authenticated;
revoke all on function public.app_arena_counts(), public.app_arena_enter(boolean), public.app_arena_ping(boolean), public.app_arena_find(text, int),
  public.app_arena_poll(), public.app_arena_bot(), public.app_arena_leave(), public.app_duel_link_create(text, int), public.app_duel_link_info(text),
  public.app_duel_link_join(text), public.app_duel_next(uuid), public.app_duel_answer(uuid, int, text), public.app_duel_state(uuid, bigint),
  public.app_duel_leave(uuid), public.app_duel_react(uuid, text), public.app_my_duels(int), public.admin_arena_live() from public, anon;
grant execute on function public.app_arena_counts(), public.app_arena_enter(boolean), public.app_arena_ping(boolean), public.app_arena_find(text, int),
  public.app_arena_poll(), public.app_arena_bot(), public.app_arena_leave(), public.app_duel_link_create(text, int), public.app_duel_link_info(text),
  public.app_duel_link_join(text), public.app_duel_next(uuid), public.app_duel_answer(uuid, int, text), public.app_duel_state(uuid, bigint),
  public.app_duel_leave(uuid), public.app_duel_react(uuid, text), public.app_my_duels(int), public.admin_arena_live() to authenticated;
