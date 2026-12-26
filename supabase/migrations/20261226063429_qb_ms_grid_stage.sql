-- Mark-scheme table grids (spec 10), computed by script from the sharper ms pictures. Private until the reader passes security.
create table if not exists pipeline.ms_grid_stage (
  path text primary key,
  subject_code text not null,
  w integer not null, h integer not null,
  ok boolean not null,
  why text,
  grid jsonb,
  computed_at timestamptz not null default now()
);
revoke all on pipeline.ms_grid_stage from public, anon, authenticated;
create or replace function public.qb_ingest_ms_grid(rows jsonb) returns integer
language plpgsql security definer set search_path = public, pipeline as $$
declare n int;
begin
  insert into pipeline.ms_grid_stage(path, subject_code, w, h, ok, why, grid)
  select r->>'path', r->>'subject_code', (r->>'w')::int, (r->>'h')::int, (r->>'ok')::boolean, r->>'why', r->'grid'
  from jsonb_array_elements(rows) r where (r->>'path') ~ '^pipeline/'
  on conflict (path) do update set w = excluded.w, h = excluded.h, ok = excluded.ok, why = excluded.why, grid = excluded.grid, computed_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.qb_ingest_ms_grid(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_ms_grid(jsonb) to service_role;