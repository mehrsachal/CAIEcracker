-- Private, per-user data for the A Level Quest app.
create table if not exists public.app_progress (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.my_papers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null,            -- e.g. 9702/11/M/J/11
  subject text not null,
  session text, year int, component smallint, variant smallint,
  title text, pdf_path text, ms_path text,
  status text not null default 'draft',
  question_count int default 0, total_marks int default 0,
  created_at timestamptz not null default now(),
  unique (user_id, code)
);
create table if not exists public.my_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  paper_id uuid not null references public.my_papers(id) on delete cascade,
  code text not null,            -- e.g. Q1 9702/mj/11 or Q3(b)(ii) 9702/42/o/n/19
  subject text not null,
  topic text, difficulty smallint, marks smallint,
  qno int, part text, sort int,
  item jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists my_items_user_idx on public.my_items(user_id, subject);
create index if not exists my_items_paper_idx on public.my_items(paper_id);
create index if not exists my_papers_user_idx on public.my_papers(user_id);

alter table public.app_progress enable row level security;
alter table public.my_papers enable row level security;
alter table public.my_items enable row level security;

do $$ declare t text; begin
  foreach t in array array['app_progress','my_papers','my_items'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Private storage bucket for cropped diagrams and the user's own PDFs: each user only sees their own folder.
insert into storage.buckets (id, name, public, file_size_limit)
values ('papers', 'papers', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "papers: own folder read" on storage.objects;
drop policy if exists "papers: own folder write" on storage.objects;
drop policy if exists "papers: own folder update" on storage.objects;
drop policy if exists "papers: own folder delete" on storage.objects;
create policy "papers: own folder read" on storage.objects for select to authenticated using (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "papers: own folder write" on storage.objects for insert to authenticated with check (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "papers: own folder update" on storage.objects for update to authenticated using (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "papers: own folder delete" on storage.objects for delete to authenticated using (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);