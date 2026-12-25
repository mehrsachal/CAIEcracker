-- Applied as pp_ai_flags (25 Dec 2026): log of answers that tried to steer the AI marker, admin-only.
create table if not exists public.pp_ai_flags (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete cascade,
  past_question_id integer,
  check_id uuid,
  kind text not null check (kind in ('injection', 'unsupported_marks')),
  detail jsonb not null default '{}'::jsonb
);
alter table public.pp_ai_flags enable row level security;
revoke all on public.pp_ai_flags from anon, authenticated;
-- admin_ai_flags(p_limit) returns recent flags for admins only (see the database for the body).
