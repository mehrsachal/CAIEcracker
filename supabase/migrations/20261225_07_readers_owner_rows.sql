-- Applied as migration pp_readers_accept_owner_rows (Dec 25): readers accept rows owned by
-- pipeline.restricted_owner via pp__bank_owner_ok(); see the applied migration for the rewrite.
create or replace function public.pp__bank_owner_ok(p_owner uuid)
returns boolean language sql stable security definer set search_path = public, pipeline as $$
  select p_owner is null or p_owner = (select user_id from pipeline.restricted_owner limit 1)
$$;
