-- Schools: same rules as admin_import_schools, for the bank's service-role loader.
create or replace function public.qb_ingest_schools(rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_name text; v_city text; v_country text; v_osm text; ins int := 0; upd int := 0; skip int := 0; v_id bigint;
begin
  if jsonb_typeof(rows) <> 'array' or jsonb_array_length(rows) > 2000 then raise exception 'Send up to 2,000 rows at a time'; end if;
  for r in select value from jsonb_array_elements(rows) loop
    v_name := left(btrim(regexp_replace(coalesce(r->>'name', ''), '\s+', ' ', 'g')), 120);
    v_city := nullif(left(btrim(regexp_replace(coalesce(r->>'city', ''), '\s+', ' ', 'g')), 60), '');
    v_country := upper(btrim(coalesce(r->>'country', '')));
    v_osm := nullif(lower(btrim(coalesce(r->>'osm_id', ''))), '');
    if char_length(v_name) < 3 or v_country !~ '^[A-Z]{2}$' or (v_osm is not null and v_osm !~ '^[nwr][0-9]{1,12}$') then
      skip := skip + 1; continue;
    end if;
    if v_osm is not null then
      update pp_schools set name = v_name, city = coalesce(v_city, city), country = v_country where osm_id = v_osm;
      if found then upd := upd + 1; continue; end if;
      insert into pp_schools(name, city, country, osm_id, source, reviewed_at) values (v_name, v_city, v_country, v_osm, 'osm', now());
      ins := ins + 1;
    else
      select id into v_id from pp_schools where country = v_country and pp__norm_name(name) = pp__norm_name(v_name)
        and coalesce(pp__norm_name(city), '') = coalesce(pp__norm_name(v_city), '') limit 1;
      if v_id is not null then skip := skip + 1; continue; end if;
      insert into pp_schools(name, city, country, source, reviewed_at) values (v_name, v_city, v_country, 'admin', now());
      ins := ins + 1;
    end if;
  end loop;
  return jsonb_build_object('added', ins, 'updated', upd, 'skipped', skip);
end $$;
revoke all on function public.qb_ingest_schools(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_schools(jsonb) to service_role;

-- Study aids written by Claude in the bank thread. Kept in the private pipeline schema while the
-- study_aids_enabled switch is off (the live table's guard refuses writes then); copied to
-- public.pp_question_aids once Sachal turns the switch on.
create table if not exists pipeline.question_aids_stage (
  past_question_id integer primary key,
  code text not null,
  keywords jsonb not null default '[]'::jsonb check (jsonb_typeof(keywords) = 'array' and jsonb_array_length(keywords) <= 12),
  hints jsonb not null default '[]'::jsonb check (jsonb_typeof(hints) = 'array' and jsonb_array_length(hints) <= 3),
  trap text check (trap is null or length(trap) <= 200),
  model text not null default 'claude (bank thread)',
  generated_at timestamptz not null default now()
);
revoke all on pipeline.question_aids_stage from public, anon, authenticated;

create or replace function public.qb_ingest_aids_stage(rows jsonb) returns integer
language plpgsql security definer set search_path = public, pipeline as $$
declare n int;
begin
  insert into pipeline.question_aids_stage(past_question_id, code, keywords, hints, trap)
  select pq.id, r->>'code', coalesce(r->'keywords','[]'), coalesce(r->'hints','[]'), nullif(left(r->>'trap', 200), '')
  from jsonb_array_elements(rows) r join public.qb_past_questions pq on pq.code = r->>'code'
  on conflict (past_question_id) do update set keywords = excluded.keywords, hints = excluded.hints, trap = excluded.trap, generated_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.qb_ingest_aids_stage(jsonb) from public, anon, authenticated;
grant execute on function public.qb_ingest_aids_stage(jsonb) to service_role;