create or replace function public.qb_ingest_thresholds(rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into pp_grade_thresholds(subject_code, year, series, component, variant, grade, raw_mark, max_mark, updated_at)
  select r->>'subject_code', (r->>'year')::smallint, r->>'series', (r->>'component')::smallint, (r->>'variant')::smallint,
         r->>'grade', (r->>'raw_mark')::int, (r->>'max_mark')::int, now()
  from jsonb_array_elements(rows) r
  on conflict (subject_code, year, series, component, coalesce(variant, 0), grade)
  do update set raw_mark = excluded.raw_mark, max_mark = excluded.max_mark, updated_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.qb_ingest_thresholds(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_thresholds(jsonb) to service_role;