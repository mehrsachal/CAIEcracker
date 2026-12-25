-- Applied as pp_speed_inline_owner_check and pp_speed_content_by_question_index (25 Dec 2026).
-- Question loads took 15-20 s: the content join by past_question_id had no usable index.
create or replace function public.pp__bank_owner_ok(p_owner uuid)
returns boolean language sql stable
as $$ select p_owner is null or p_owner = (select r.user_id from pipeline.restricted_owner r limit 1) $$;
revoke all on function public.pp__bank_owner_ok(uuid) from public, anon, authenticated;
create index if not exists qb_question_content_past_question_id_idx on public.qb_question_content (past_question_id);
create index if not exists pp_attempts_user_q_created_idx on public.pp_attempts (user_id, past_question_id, created_at desc);
