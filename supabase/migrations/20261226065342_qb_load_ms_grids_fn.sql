-- Copies clean spec-10 grids from pipeline.ms_grid_stage into ms_scan blocks, only where the block's stored w/h equal the
-- picture the grid was computed from. Run once the app's mark-scheme reader has passed security. Returns rows updated.
create or replace function public.qb_load_ms_grids() returns integer
language plpgsql security definer set search_path = public, pipeline as $$
declare n int;
begin
  with upd as (
    select c.code,
      (select jsonb_agg(case when b->>'role' = 'ms_scan' and s.ok and (b->>'w')::int = s.w and (b->>'h')::int = s.h
                             then b || jsonb_build_object('grid', s.grid) else b - 'grid' end order by o)
       from jsonb_array_elements(c.mark_scheme_blocks) with ordinality x(b, o)
       left join pipeline.ms_grid_stage s on s.path = b->>'path') mb
    from qb_question_content c
    where jsonb_typeof(c.mark_scheme_blocks) = 'array' and jsonb_array_length(c.mark_scheme_blocks) > 0
  )
  update qb_question_content c set mark_scheme_blocks = u.mb
  from upd u where u.code = c.code and u.mb is distinct from c.mark_scheme_blocks;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.qb_load_ms_grids() from public, anon, authenticated;
grant execute on function public.qb_load_ms_grids() to service_role;
