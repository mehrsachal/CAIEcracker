-- W04: tips a student dismissed (design spec 11 section 10). Saved on the profile so a dismissed tip never comes back,
-- on any device. Ids only (short words), at most 100 kept.
alter table public.pp_profiles add column if not exists tips_seen text[] not null default '{}' check (cardinality(tips_seen) <= 100);

create or replace function public.app_tip_seen(p_tip text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_tip is null or p_tip !~ '^[a-z0-9_.-]{2,40}$' then raise exception 'Unknown tip.'; end if;
  update pp_profiles set tips_seen = (select array_agg(t) from (select distinct t from unnest(array_append(tips_seen, p_tip)) t limit 100) x)
  where user_id = uid and not (p_tip = any(tips_seen));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.app_tip_seen(text) from public, anon;
grant execute on function public.app_tip_seen(text) to authenticated;
