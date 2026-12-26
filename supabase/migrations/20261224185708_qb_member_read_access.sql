
-- Who may read the private past-paper content (pipeline rows with owner_id null, and pipeline/ images)
create table if not exists public.qb_app_members (user_id uuid primary key references auth.users(id) on delete cascade, added_at timestamptz default now());
alter table public.qb_app_members enable row level security;
create policy "members see own row" on public.qb_app_members for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.qb_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from qb_app_members where user_id = auth.uid())
$$;
grant execute on function public.qb_is_member() to authenticated;

create policy "members read pipeline content" on public.qb_question_content for select to authenticated
  using (owner_id is null and (select public.qb_is_member()));
create policy "members read assets" on public.qb_assets for select to authenticated using ((select public.qb_is_member()));
create policy "qb images: members read pipeline" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = 'pipeline' and (select public.qb_is_member()));

-- Sachal's account becomes a member automatically when it signs up (and now, if it already exists)
create or replace function public.qb_auto_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if lower(new.email) = 'mehrsachal@gmail.com' then
    insert into qb_app_members(user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists qb_auto_member on auth.users;
create trigger qb_auto_member after insert or update of email on auth.users for each row execute function public.qb_auto_member();
insert into public.qb_app_members(user_id) select id from auth.users where lower(email) = 'mehrsachal@gmail.com' on conflict do nothing;
