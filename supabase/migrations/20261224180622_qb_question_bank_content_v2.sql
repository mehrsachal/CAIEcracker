
-- Paper-level link to the examiner report
alter table public.qb_papers add column if not exists er_url text;

-- Pipeline-imported content: owner_id null = private (no RLS policy matches null), claimable later
alter table public.qb_question_content alter column owner_id drop not null;
alter table public.qb_question_content alter column owner_id drop default;
create unique index if not exists qb_question_content_pipeline_code_uq on public.qb_question_content(code) where owner_id is null;

alter table public.qb_question_content
  add column if not exists question_no text,
  add column if not exists part text,
  add column if not exists context_blocks jsonb not null default '[]',      -- shared lead-in from parent question levels (text + figures)
  add column if not exists examiner_comment_blocks jsonb not null default '[]', -- examiner report comments on this part
  add column if not exists ai_model text,                                     -- who wrote solution_blocks (AI explanation)
  add column if not exists ai_generated_at timestamptz,
  add column if not exists search_text text,                                  -- plain text of context+stem+options for search
  add column if not exists search_tsv tsvector generated always as (to_tsvector('english', coalesce(code,'') || ' ' || coalesce(search_text,''))) stored;
create index if not exists qb_question_content_tsv_idx on public.qb_question_content using gin(search_tsv);

-- Figures/diagrams cropped from papers (private: no policies, read via service role or a future owner RPC)
create table if not exists public.qb_assets (
  path text primary key,            -- e.g. '9702/s23/22/fig2_1.webp'
  mime text not null,
  width int, height int,
  bytes bytea not null,
  source_file text,                 -- e.g. '9702_s23_qp_22.pdf p4'
  created_at timestamptz default now()
);
alter table public.qb_assets enable row level security;

-- One row per question part with everything joined (respects RLS of the underlying tables)
create or replace view public.qb_question_bank with (security_invoker = true) as
select pq.id as past_question_id, pq.code, pq.subject_code, pq.year, pq.session, p.session_label,
       pq.component, pq.variant, p.paper_code, p.cie_code as paper_cie_code,
       pq.question_no, pq.part, pq.marks, pq.page, pq.question_type,
       t.code as topic_code, t.title as topic_title, pq.difficulty, pq.difficulty_basis,
       c.answer_type, c.context_blocks, c.stem_blocks, c.options, c.options_layout, c.correct_answer,
       c.mark_scheme_blocks, c.solution_blocks as ai_explanation_blocks, c.examiner_comment_blocks,
       p.qp_url, p.ms_url, p.er_url, c.owner_id, c.search_tsv
from public.qb_past_questions pq
join public.qb_papers p on p.id = pq.paper_id
left join public.qb_topics t on t.id = pq.topic_id
left join public.qb_question_content c on c.past_question_id = pq.id;

-- Search by paper/question code ("9702/22/M/J/23 Q2(b)", "9702 s23 22 q5") and/or words in the question
create or replace function public.qb_search(q text, max_rows int default 50)
returns table(code text, topic_code text, difficulty smallint, marks int, rank real, snippet text)
language sql stable security invoker set search_path = public as $$
  with by_code as (select id from qb_find_question(q)),
       has_code as (select (q ~* '(9702|9701|9709)') as yes)
  select b.code, b.topic_code, b.difficulty, b.marks,
         ts_rank(b.search_tsv, websearch_to_tsquery('english', q)) as rank,
         left(c.search_text, 160) as snippet
  from qb_question_bank b
  left join qb_question_content c on c.past_question_id = b.past_question_id
  where ((select yes from has_code) and b.past_question_id in (select id from by_code))
     or (not (select yes from has_code) and b.search_tsv @@ websearch_to_tsquery('english', q))
  order by rank desc, b.year desc, b.code
  limit max_rows
$$;
grant execute on function public.qb_search(text, int) to authenticated;
