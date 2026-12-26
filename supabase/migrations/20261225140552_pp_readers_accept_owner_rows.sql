-- The bank loads new subjects as rows owned by Sachal's account (pipeline.restricted_owner).
-- App readers accepted only pipeline rows (owner_id is null); accept those owner rows too.
-- Who may see them is still decided by pp__open_subjects() in every reader.
create or replace function public.pp__bank_owner_ok(p_owner uuid)
returns boolean language sql stable security definer set search_path = public, pipeline as $$
  select p_owner is null or p_owner = (select user_id from pipeline.restricted_owner limit 1)
$$;
revoke all on function public.pp__bank_owner_ok(uuid) from public, anon;
grant execute on function public.pp__bank_owner_ok(uuid) to authenticated, service_role;

do $$
declare f text; d text; d2 text;
begin
  foreach f in array array[
    'public.app_questions(text,integer,integer,integer,integer,integer,text,integer[],integer[],text)',
    'public.app_paper(text)', 'public.app_papers(text)', 'public.app__part_json(integer)',
    'public.app__ref_blocks(integer)', 'public.app__ready_counts_compute()',
    'public.srv_ai_begin(uuid,integer,text,boolean)'] loop
    d := pg_get_functiondef(f::regprocedure);
    d2 := regexp_replace(d, '\m([a-z][a-z0-9_]*)\.owner_id is null', 'public.pp__bank_owner_ok(\1.owner_id)', 'g');
    if d2 <> d then execute d2; end if;
  end loop;
  select p.oid::regprocedure::text into f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'pp_complete_session' limit 1;
  d := pg_get_functiondef(f::regprocedure);
  d2 := regexp_replace(d, '\m([a-z][a-z0-9_]*)\.owner_id is null', 'public.pp__bank_owner_ok(\1.owner_id)', 'g');
  if d2 <> d then execute d2; end if;
end $$;

update pp_ready_cache set refreshed_at = now() - interval '1 day';