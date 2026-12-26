-- Restore the papers lock on page images (a later bank migration replaced it with an owner-only check
-- that left Physics, Chemistry and Maths open to every signed-in account).
drop policy if exists "qb images: app users read pipeline" on storage.objects;
create policy "qb images: app users read pipeline" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = 'pipeline'
         and public.pp__subject_open((storage.foldername(name))[2]));
comment on policy "qb images: app users read pipeline" on storage.objects is
  'Papers lock (Sachal, Dec 25): only subjects pp__open_subjects() allows; admins only until papers_open. Do not loosen.';