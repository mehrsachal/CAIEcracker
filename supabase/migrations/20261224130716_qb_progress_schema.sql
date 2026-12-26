
-- ============ USER PROGRESS (gamification) ============
create table public.qb_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  xp_total int not null default 0,
  level int not null default 1,
  streak_current int not null default 0,
  streak_best int not null default 0,
  last_active_date date,
  daily_goal_xp int not null default 50,
  streak_freezes int not null default 0,
  timezone text default 'Asia/Karachi',
  created_at timestamptz default now()
);

create table public.qb_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('lesson','practice','review','mock','challenge')),
  subject_code text references public.qb_subjects(code),
  unit_id int references public.qb_units(id) on delete set null,
  mock_template_id int references public.qb_mock_templates(id) on delete set null,
  item_ids uuid[] default '{}',
  started_at timestamptz default now(),
  finished_at timestamptz,
  correct_count int default 0,
  total_count int default 0,
  xp_earned int default 0
);
create index on public.qb_sessions(user_id, started_at desc);

create table public.qb_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_id uuid not null references public.qb_items(id) on delete cascade,
  session_id uuid references public.qb_sessions(id) on delete set null,
  step_index smallint,                   -- for multi_step items; null = whole item
  answer jsonb,
  is_correct boolean not null,
  score numeric default null,            -- 0..1 partial credit
  hints_used smallint default 0,
  time_ms int,
  xp_awarded int default 0,
  created_at timestamptz default now()
);
create index on public.qb_attempts(user_id, created_at desc);
create index on public.qb_attempts(user_id, item_id);

-- spaced repetition (SM-2 style)
create table public.qb_item_reviews (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null references public.qb_items(id) on delete cascade,
  ease numeric not null default 2.5,
  interval_days numeric not null default 0,
  repetitions int not null default 0,
  lapses int not null default 0,
  due_at timestamptz not null default now(),
  last_result boolean,
  last_reviewed_at timestamptz,
  primary key(user_id, item_id)
);
create index on public.qb_item_reviews(user_id, due_at);

create table public.qb_topic_mastery (
  user_id uuid not null references auth.users(id) on delete cascade,
  topic_id int not null references public.qb_topics(id) on delete cascade,
  attempts int not null default 0,
  correct int not null default 0,
  mastery numeric not null default 0,     -- 0..1, recency-weighted
  last_practiced_at timestamptz,
  primary key(user_id, topic_id)
);

create table public.qb_unit_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  unit_id int not null references public.qb_units(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress','completed')),
  crowns smallint not null default 0,      -- times completed (0-5)
  best_accuracy numeric,
  completed_at timestamptz,
  updated_at timestamptz default now(),
  primary key(user_id, unit_id)
);

create table public.qb_daily_activity (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  xp int not null default 0,
  items_answered int not null default 0,
  correct int not null default 0,
  primary key(user_id, day)
);

create table public.qb_achievements (
  code text primary key,
  name text not null,
  description text,
  xp_bonus int default 0,
  rule jsonb                               -- e.g. {"type":"streak","value":7}
);

create table public.qb_user_achievements (
  user_id uuid not null references auth.users(id) on delete cascade,
  code text not null references public.qb_achievements(code) on delete cascade,
  earned_at timestamptz default now(),
  primary key(user_id, code)
);

-- ============ RLS ============
do $$
declare t text;
begin
  foreach t in array array['qb_subjects','qb_components','qb_topics','qb_units','qb_items','qb_papers','qb_past_questions','qb_mock_templates','qb_achievements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "content readable by everyone" on public.%I for select to anon, authenticated using (true)', t);
  end loop;
  foreach t in array array['qb_profiles','qb_sessions','qb_attempts','qb_item_reviews','qb_topic_mastery','qb_unit_progress','qb_daily_activity','qb_user_achievements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows: select" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- users write their own sessions and attempts; derived tables are written by the trigger only
create policy "own rows: insert" on public.qb_sessions for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own rows: update" on public.qb_sessions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows: insert" on public.qb_attempts for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own rows: update" on public.qb_profiles for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
