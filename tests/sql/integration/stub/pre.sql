-- Extra live objects the batch 1 migrations expect (stand-ins, local test only).
create schema if not exists pipeline;
create table if not exists pipeline.restricted_owner (user_id uuid);
create table if not exists public.qb_units (id serial primary key, subject_code text, code text, title text);
create table if not exists public.qb_items (id serial primary key);
create table if not exists public.qb_achievements (id serial primary key);
create table if not exists public.qb_mock_templates (id integer primary key default nextval('qb_mock_templates_id_seq'::regclass));
do $$ declare t text; begin
  foreach t in array array['qb_subjects','qb_components','qb_topics','qb_units','qb_items','qb_papers','qb_achievements','qb_past_questions','qb_mock_templates','qb_question_content'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "content readable by everyone" on public.%I for select using (true)', t);
  end loop;
  foreach t in array array['qb_papers','qb_past_questions'] loop
    execute format('create policy "owner_only subjects hidden" on public.%I as restrictive for select using (true)', t);
  end loop;
end $$;
alter table auth.users add column if not exists instance_id uuid, add column if not exists aud text, add column if not exists role text,
  add column if not exists raw_app_meta_data jsonb default '{}', add column if not exists updated_at timestamptz default now(),
  add column if not exists encrypted_password text, add column if not exists is_anonymous boolean default false, add column if not exists banned_until timestamptz,
  add column if not exists deleted_at timestamptz, add column if not exists phone text;
create or replace function public.app__ref_blocks(p_pq integer) returns jsonb language sql stable as $$ select '[]'::jsonb $$;
alter table storage.buckets add column if not exists file_size_limit bigint, add column if not exists allowed_mime_types text[], add column if not exists created_at timestamptz default now(), add column if not exists updated_at timestamptz default now(), add column if not exists owner uuid;
-- auth.uid() as Supabase defines it (reads either setting).
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
