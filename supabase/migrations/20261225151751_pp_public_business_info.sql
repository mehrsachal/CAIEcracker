-- Business details shown on the terms, privacy, refund and contact pages (public).
insert into pp_settings(key, value, is_public) values
  ('business_name', '"CAIE Cracker"'::jsonb, true),
  ('contact_email', '""'::jsonb, true),
  ('business_address', '""'::jsonb, true),
  ('legal_updated', to_jsonb(to_char(now(), 'YYYY-MM-DD')), true)
on conflict (key) do nothing;

create or replace function public.admin_set_business_info(p_name text, p_email text, p_address text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  if char_length(coalesce(p_name, '')) not between 2 and 120 then raise exception 'Business name must be 2 to 120 characters'; end if;
  if coalesce(p_email, '') <> '' and p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right'; end if;
  if char_length(coalesce(p_address, '')) > 300 then raise exception 'Address must be under 300 characters'; end if;
  insert into pp_settings(key, value, is_public) values
    ('business_name', to_jsonb(btrim(p_name)), true), ('contact_email', to_jsonb(btrim(coalesce(p_email, ''))), true),
    ('business_address', to_jsonb(btrim(coalesce(p_address, ''))), true), ('legal_updated', to_jsonb(to_char(now(), 'YYYY-MM-DD')), true)
  on conflict (key) do update set value = excluded.value, is_public = true;
  return admin_get_settings();
end $$;
revoke all on function public.admin_set_business_info(text, text, text) from public, anon;
grant execute on function public.admin_set_business_info(text, text, text) to authenticated;

-- The legal pages are readable before sign-in.
create or replace function public.app_business_info()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from pp_settings
  where key in ('business_name', 'contact_email', 'business_address', 'legal_updated', 'signup_credits', 'reward_monthly_cap')
$$;
grant execute on function public.app_business_info() to anon, authenticated;