
-- ============ CONTENT: syllabus ============
create table public.qb_subjects (
  code text primary key,                 -- '9702','9701','9709'
  name text not null,
  syllabus_years text,
  syllabus_url text,
  sort smallint default 0
);

create table public.qb_components (
  id serial primary key,
  subject_code text not null references public.qb_subjects(code) on delete cascade,
  component smallint not null,
  name text not null,
  level text check (level in ('AS','A','AS/A')),
  duration_min int,
  total_marks int,
  question_format text,                  -- mcq | structured | practical | planning_analysis
  weighting text,
  structure jsonb default '{}'::jsonb,
  unique(subject_code, component)
);

create table public.qb_topics (
  id serial primary key,
  subject_code text not null references public.qb_subjects(code) on delete cascade,
  code text not null,                    -- '1', '1.2', 'P1.3'
  parent_id int references public.qb_topics(id) on delete cascade,
  title text not null,
  level text check (level in ('AS','A')),
  description text,
  sort int default 0,
  unique(subject_code, code)
);
create index on public.qb_topics(parent_id);

-- ============ CONTENT: lessons (Duolingo-style) ============
create table public.qb_units (
  id serial primary key,
  subject_code text not null references public.qb_subjects(code) on delete cascade,
  topic_id int not null references public.qb_topics(id) on delete cascade,  -- subtopic
  slug text not null unique,             -- e.g. '9702-3.1-u1'
  title text not null,
  description text,
  tier smallint not null default 1 check (tier between 1 and 5), -- 1 foundations .. 5 exam mastery
  sort int not null default 0,
  xp_reward int not null default 20,     -- bonus for completing the unit
  icon text,
  created_at timestamptz default now()
);
create index on public.qb_units(topic_id, sort);

create type public.qb_item_type as enum
  ('mcq','multi_select','true_false','numeric','expression','short_text','fill_blank','ordering','matching','multi_step');

create table public.qb_items (
  id uuid primary key default gen_random_uuid(),
  slug text unique,                      -- stable id from generator, e.g. '9702-3.1-u1-i04'
  subject_code text not null references public.qb_subjects(code) on delete cascade,
  topic_id int not null references public.qb_topics(id) on delete cascade,
  secondary_topic_ids int[] default '{}',
  unit_id int references public.qb_units(id) on delete set null,
  sort int not null default 0,           -- order within unit (easy -> hard)
  item_type public.qb_item_type not null,
  difficulty smallint not null check (difficulty between 1 and 5),
  xp int not null default 10,
  prompt text not null,                  -- markdown; maths in $...$ (KaTeX), chemistry via \ce{} (mhchem)
  payload jsonb not null default '{}'::jsonb,   -- type-specific answer spec (see qb_item_type docs)
  steps jsonb,                           -- multi_step: [{prompt,type,payload,hint,explanation,xp}]
  hint text,
  solution text,                         -- full worked solution
  explanation text,                      -- short "why" shown after answering
  common_mistakes text,
  diagram_svg text,                      -- original SVG
  diagram_data jsonb,                    -- structured diagram/graph data
  marks smallint,                        -- exam-style marks equivalent
  component_hint smallint,               -- paper this item resembles
  est_seconds int default 60,
  tags text[] default '{}',
  exam_style boolean default false,
  source text not null default 'claude-original',
  status text not null default 'published' check (status in ('draft','published','retired')),
  created_at timestamptz default now()
);
create index on public.qb_items(topic_id, difficulty);
create index on public.qb_items(unit_id, sort);
create index on public.qb_items(subject_code, item_type);
create index on public.qb_items using gin(secondary_topic_ids);

-- ============ CONTENT: past paper metadata (no copied text) ============
create table public.qb_papers (
  id serial primary key,
  subject_code text not null references public.qb_subjects(code) on delete cascade,
  component smallint not null,
  variant smallint not null,
  session text not null check (session in ('m','s','w')),   -- Feb/March, May/June, Oct/Nov
  year int not null,
  paper_code text not null unique,       -- '9702_w23_qp_43'
  qp_url text,
  ms_url text,
  source text default 'papacambridge',
  question_count int,
  total_marks int,
  indexed_at timestamptz default now()
);
create index on public.qb_papers(subject_code, component, year);

create table public.qb_past_questions (
  id serial primary key,
  paper_id int not null references public.qb_papers(id) on delete cascade,
  question_no text not null,             -- '1', '2', ...
  part text not null default '',         -- '' = whole question
  marks int,
  page int,                              -- PDF page where it starts
  topic_id int references public.qb_topics(id) on delete set null,
  secondary_topic_ids int[] default '{}',
  difficulty smallint check (difficulty between 1 and 5),
  difficulty_basis text,
  descriptor text,                       -- own-words summary, never quoted text
  question_type text,                    -- mcq | calculation | explanation | graph | practical | proof ...
  unique(paper_id, question_no, part)
);
create index on public.qb_past_questions(topic_id);

-- ============ MOCKS & PRACTICE TEMPLATES ============
create table public.qb_mock_templates (
  id serial primary key,
  subject_code text not null references public.qb_subjects(code) on delete cascade,
  component smallint not null,
  name text not null,
  duration_min int,
  total_marks int,
  blueprint jsonb not null default '{}'::jsonb,  -- {sections:[{label,count,item_types,marks_each,difficulty:[min,max]}], topic_weights:{topic_code:weight}}
  notes text,
  unique(subject_code, component, name)
);
