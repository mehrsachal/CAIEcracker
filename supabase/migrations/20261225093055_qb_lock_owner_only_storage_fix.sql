create or replace function public.qb_subject_is_owner_only(subject text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.qb_subjects s where s.code = subject and s.access = 'owner_only')
$$;
grant execute on function public.qb_subject_is_owner_only(text) to anon, authenticated;
drop policy if exists "qb images: app users read pipeline" on storage.objects;
create policy "qb images: app users read pipeline" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(objects.name))[1] = 'pipeline'
         and not public.qb_subject_is_owner_only((storage.foldername(objects.name))[2]));