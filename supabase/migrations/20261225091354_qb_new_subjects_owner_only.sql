alter table public.qb_subjects add column if not exists qualification text, add column if not exists access text not null default 'all';
alter table public.qb_subjects drop constraint if exists qb_subjects_access_check;
alter table public.qb_subjects add constraint qb_subjects_access_check check (access in ('all','owner_only'));
update public.qb_subjects set qualification = 'AS & A Level' where code in ('9701','9702','9709') and qualification is null;
alter table public.qb_topics drop constraint if exists qb_topics_level_check;
alter table public.qb_topics add constraint qb_topics_level_check check (level = any (array['AS','A','O','AS/A']));
alter table public.qb_components drop constraint if exists qb_components_level_check;
alter table public.qb_components add constraint qb_components_level_check check (level = any (array['AS','A','AS/A','O']));
insert into public.qb_subjects(code, name, qualification, access, sort) values
 ('4024','Mathematics (Syllabus D)','O Level','owner_only',10),
 ('5054','Physics','O Level','owner_only',11),
 ('5070','Chemistry','O Level','owner_only',12),
 ('9609','Business','AS & A Level','owner_only',13),
 ('9618','Computer Science','AS & A Level','owner_only',14),
 ('9700','Biology','AS & A Level','owner_only',15),
 ('2210','Computer Science','O Level','owner_only',16),
 ('5090','Biology','O Level','owner_only',17),
 ('2059','Pakistan Studies','O Level','owner_only',18),
 ('2058','Islamiyat','O Level','owner_only',19),
 ('9708','Economics','AS & A Level','owner_only',20)
on conflict (code) do nothing;
-- who may see a subject's questions: everyone signed in for 'all', only app members (Sachal) for 'owner_only'
create or replace function public.qb_subject_visible(subject text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select s.access = 'all' or public.qb_is_member() from public.qb_subjects s where s.code = subject), false)
$$;
grant execute on function public.qb_subject_visible(text) to authenticated;