-- The nightly proof clean-up called the live server by a fixed address, so a test copy of this database would have
-- called the live one. The address now comes from the api_url setting; with no setting it makes no call.
create or replace function public.pp__teacher_proof_nightly()
returns void language plpgsql security definer set search_path = public as $$
declare u text;
begin
  perform srv_teacher_proof_expire();
  select value #>> '{}' into u from pp_settings where key = 'api_url';
  if u ~ '^https://[a-z0-9]{20}\.supabase\.co$' and to_regnamespace('net') is not null then
    execute format($q$select net.http_post(url := %L, body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb)$q$,
                   u || '/functions/v1/proof-cleanup');
  end if;
end $$;
revoke execute on function public.pp__teacher_proof_nightly() from public, anon, authenticated;

-- Only the live database holds the full question bank, so only it gets the live address here.
insert into public.pp_settings(key, value, is_public)
select 'api_url', '"https://huhzbqlixhhvonslybpn.supabase.co"'::jsonb, false
where (select count(*) from public.qb_question_content) > 1000
on conflict (key) do nothing;
