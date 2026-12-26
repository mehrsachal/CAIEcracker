-- Speed: readers join content by past_question_id alone; the existing (owner_id, past_question_id) index can't serve that,
-- so every question load scanned the whole index once per question (about 3 million buffer reads, 15-20 s).
create index if not exists qb_question_content_past_question_id_idx on public.qb_question_content (past_question_id);
create index if not exists pp_attempts_user_q_created_idx on public.pp_attempts (user_id, past_question_id, created_at desc);
analyze public.qb_question_content;
analyze public.qb_past_questions;