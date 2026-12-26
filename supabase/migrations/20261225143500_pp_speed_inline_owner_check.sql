-- Speed: the owner check ran once per content row (36k rows) because SECURITY DEFINER + SET stop inlining.
-- As a plain SQL function it is inlined into the (SECURITY DEFINER) readers, and the owner lookup runs once.
create or replace function public.pp__bank_owner_ok(p_owner uuid)
returns boolean language sql stable
as $$ select p_owner is null or p_owner = (select r.user_id from pipeline.restricted_owner r limit 1) $$;
revoke all on function public.pp__bank_owner_ok(uuid) from public, anon, authenticated;
comment on function public.pp__bank_owner_ok(uuid) is 'Inlined into the reader functions. Keep it plain SQL with no SECURITY DEFINER or SET, or question loads become very slow.';