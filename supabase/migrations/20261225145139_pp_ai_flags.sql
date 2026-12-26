-- AI marking guardrails: attempts that tried to steer the marker, or marks the model gave without evidence.
create table if not exists public.pp_ai_flags (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete cascade,
  past_question_id integer,
  check_id uuid,
  kind text not null check (kind in ('injection', 'unsupported_marks')),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists pp_ai_flags_created_idx on public.pp_ai_flags (created_at desc);
alter table public.pp_ai_flags enable row level security;
revoke all on public.pp_ai_flags from anon, authenticated;

create or replace function public.admin_ai_flags(p_limit int default 50)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pp_admins where user_id = auth.uid()) then raise exception 'Admins only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select f.id, f.created_at, f.kind, f.detail, f.past_question_id, pq.code, coalesce(p.display_name, u.email) as who
    from pp_ai_flags f
    left join qb_past_questions pq on pq.id = f.past_question_id
    left join pp_profiles p on p.user_id = f.user_id
    left join auth.users u on u.id = f.user_id
    order by f.created_at desc limit least(greatest(p_limit, 1), 200)) x), '[]'::jsonb);
end $$;
revoke all on function public.admin_ai_flags(int) from public, anon;
grant execute on function public.admin_ai_flags(int) to authenticated;