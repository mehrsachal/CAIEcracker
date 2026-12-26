-- After sharper re-cuts, kept blocks (src extracted / fallback) still carry the old pixel size. p = {"prefix": "...", "dims": {"path": [w, h], ...}}
create or replace function public.qb_fix_image_dims(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n int; d jsonb := p->'dims';
begin
  if (p->>'prefix') !~ '^\d{4}/\d{2}/[FMO]/[MJN]/\d{2} Q$' then raise exception 'bad prefix'; end if;
  with fix as (
    select c.code,
      (select coalesce(jsonb_agg(case when b ? 'path' and d ? (b->>'path') then b || jsonb_build_object('w', d->(b->>'path')->0, 'h', d->(b->>'path')->1) else b end order by o), '[]'::jsonb) from jsonb_array_elements(coalesce(c.context_blocks,'[]')) with ordinality x(b,o)) cb,
      (select coalesce(jsonb_agg(case when b ? 'path' and d ? (b->>'path') then b || jsonb_build_object('w', d->(b->>'path')->0, 'h', d->(b->>'path')->1) else b end order by o), '[]'::jsonb) from jsonb_array_elements(coalesce(c.stem_blocks,'[]')) with ordinality x(b,o)) sb,
      (select coalesce(jsonb_agg(case when b ? 'path' and d ? (b->>'path') then b || jsonb_build_object('w', d->(b->>'path')->0, 'h', d->(b->>'path')->1) else b end order by o), '[]'::jsonb) from jsonb_array_elements(coalesce(c.mark_scheme_blocks,'[]')) with ordinality x(b,o)) mb
    from qb_question_content c where c.code like (p->>'prefix') || '%'
  )
  update qb_question_content c set context_blocks = f.cb, stem_blocks = f.sb, mark_scheme_blocks = f.mb
  from fix f where f.code = c.code and (c.context_blocks is distinct from f.cb or c.stem_blocks is distinct from f.sb or c.mark_scheme_blocks is distinct from f.mb);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.qb_fix_image_dims(jsonb) from public, anon, authenticated;
grant execute on function public.qb_fix_image_dims(jsonb) to service_role;