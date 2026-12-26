
-- ===== Codes on papers and past questions =====
-- paper code in Cambridge style: 9702/12/M/J/23
alter table public.qb_papers
  add column session_label text generated always as (case session when 'm' then 'F/M' when 's' then 'M/J' else 'O/N' end) stored,
  add column cie_code text generated always as (
    subject_code || '/' || component::text || variant::text || '/' ||
    (case session when 'm' then 'F/M' when 's' then 'M/J' else 'O/N' end) || '/' || lpad((year % 100)::text, 2, '0')) stored;
create index on public.qb_papers(cie_code);

alter table public.qb_past_questions
  add column subject_code text,
  add column session text,
  add column year int,
  add column component smallint,
  add column variant smallint,
  add column code text;          -- e.g. 9702/12/M/J/23 Q1(b)(ii)

create or replace function public.qb_past_question_code() returns trigger
language plpgsql set search_path = public as $$
declare p qb_papers%rowtype;
begin
  select * into p from qb_papers where id = new.paper_id;
  new.subject_code := p.subject_code; new.session := p.session; new.year := p.year;
  new.component := p.component; new.variant := p.variant;
  new.code := p.cie_code || ' Q' || new.question_no ||
    coalesce((select string_agg('(' || x || ')', '') from regexp_split_to_table(nullif(new.part,''), '[^a-z0-9]+') x where x <> ''), '');
  return new;
end $$;
create trigger qb_past_question_code before insert or update of paper_id, question_no, part on public.qb_past_questions
  for each row execute function public.qb_past_question_code();
create index on public.qb_past_questions(subject_code, year, session, component, variant, question_no);
create index on public.qb_past_questions(code);

-- Find questions from a loose code: "Q1 9702/mj/11", "9702/12/M/J/23 Q3(b)", "9702 s23 12 q1", "9709_w22_qp_32 Q5"
create or replace function public.qb_find_question(q text)
returns setof public.qb_past_questions
language plpgsql stable set search_path = public as $$
declare s text := lower(coalesce(q,'')); subj text; comp int; var int; sess text; yr int; qno text; prt text; m text[];
begin
  m := regexp_match(s, '(9702|9701|9709)'); subj := m[1];
  -- paper number: two digits like 12, 41 (component+variant)
  m := regexp_match(s, '(?:9702|9701|9709)[^0-9]*(?:[a-z/ _-]*?)\m([1-6])([1-9])\M');
  if m is null then m := regexp_match(s, '(?:qp|paper|p)[ _/-]*([1-6])([1-9])\M'); end if;
  if m is null then m := regexp_match(s, '/\s*([1-6])([1-9])\s*(?:/|$|\s)'); end if;
  if m is not null then comp := m[1]::int; var := m[2]::int; end if;
  -- session
  if s ~ '(m\s*/\s*j|\mmj\M|may|june|\ms\d{2}\M|_s\d{2})' then sess := 's';
  elsif s ~ '(o\s*/\s*n|\mon\M|oct|nov|\mw\d{2}\M|_w\d{2})' then sess := 'w';
  elsif s ~ '(f\s*/\s*m|\mfm\M|feb|march|\mm\d{2}\M|_m\d{2})' then sess := 'm'; end if;
  -- year: 4-digit, or 2-digit after session marker / at end of code
  m := regexp_match(s, '\m(20[0-3][0-9])\M'); if m is not null then yr := m[1]::int; end if;
  if yr is null then m := regexp_match(s, '(?:[smw]|/j|/n|/m)\s*/?\s*(\d{2})\M'); if m is not null then yr := 2000 + m[1]::int; end if; end if;
  -- question & part
  m := regexp_match(s, '\mq(?:uestion)?\s*\.?\s*(\d{1,2})\s*((?:\(?[a-z]{1,4}\)?)*)');
  if m is not null then qno := m[1]; prt := nullif(regexp_replace(coalesce(m[2],''), '[^a-z]+', '', 'g'), ''); end if;
  return query
    select pq.* from qb_past_questions pq
    where (subj is null or pq.subject_code = subj)
      and (comp is null or pq.component = comp)
      and (var is null or pq.variant = var)
      and (sess is null or pq.session = sess)
      and (yr is null or pq.year = yr)
      and (qno is null or pq.question_no = qno)
      and (prt is null or regexp_replace(pq.part, '[^a-z]+', '', 'g') like prt || '%' )
    order by pq.year desc, pq.session, pq.component, pq.variant, pq.question_no::int nulls last, pq.part
    limit 200;
end $$;
grant execute on function public.qb_find_question(text) to anon, authenticated;

-- ===== Full question content, private to the user who imports it =====
-- Content blocks (array, in order). Each block is one of:
--   {"type":"text","md":"markdown"} | {"type":"math","latex":"...","display":true}
--   {"type":"table","header":["..."],"rows":[["..."]],"blocks_in_cells":false}
--   {"type":"image","bucket":"qb-question-images","path":"<uid>/9702/...png","alt":"...","width":640,"height":360}
--   {"type":"svg","svg":"<svg ...>"} | {"type":"chem","ce":"..."}
create table public.qb_question_content (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  past_question_id int references public.qb_past_questions(id) on delete set null,
  code text not null,                       -- same format as qb_past_questions.code
  answer_type text check (answer_type in ('mcq','numeric','expression','short_text','structured','graph','practical','essay')),
  stem_blocks jsonb not null default '[]',  -- question as blocks (text, maths, tables, images, SVG)
  options jsonb,                            -- MCQ: [{"id":"A","blocks":[...]}, ...]  (an option can be a table row or an image)
  options_layout text,                      -- 'list' | 'table' | 'image' | 'grid'
  correct_answer jsonb,                     -- {"option":"C"} | {"value":3.2,"unit":"m s^-1","tolerance":0.02} | {"text":"..."}
  mark_scheme_blocks jsonb default '[]',
  solution_blocks jsonb default '[]',       -- worked solution / AI explanation
  marks int,
  page int,
  source_file text,                         -- file name the user uploaded
  imported_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique(owner_id, code)
);
create index on public.qb_question_content(owner_id, past_question_id);
alter table public.qb_question_content enable row level security;
create policy "owner select" on public.qb_question_content for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner insert" on public.qb_question_content for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owner update" on public.qb_question_content for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "owner delete" on public.qb_question_content for delete to authenticated using (owner_id = (select auth.uid()));

-- link content to the index row automatically by code
create or replace function public.qb_link_content() returns trigger language plpgsql set search_path = public as $$
begin
  if new.past_question_id is null then
    select id into new.past_question_id from qb_past_questions where code = new.code limit 1;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger qb_link_content before insert or update on public.qb_question_content for each row execute function public.qb_link_content();

-- mixed-format prompts on practice items too
alter table public.qb_items add column prompt_blocks jsonb, add column option_layout text;

-- private storage bucket for question images, one folder per user
insert into storage.buckets (id, name, public) values ('qb-question-images','qb-question-images', false) on conflict (id) do nothing;
create policy "qb images: owner read" on storage.objects for select to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "qb images: owner write" on storage.objects for insert to authenticated
  with check (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "qb images: owner update" on storage.objects for update to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "qb images: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'qb-question-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
