-- Copies Claude-written study aids from the private stage into the live table. Only works once study_aids_enabled is on
-- (the live table's guard refuses writes otherwise). Run once after Sachal switches aids on.
create or replace function public.qb_publish_staged_aids() returns integer
language plpgsql security definer set search_path = public, pipeline as $$
declare n int;
begin
  insert into public.pp_question_aids(past_question_id, keywords, hints, trap, model, generated_at)
  select s.past_question_id, s.keywords, s.hints, s.trap, s.model, s.generated_at
  from pipeline.question_aids_stage s join public.qb_past_questions q on q.id = s.past_question_id
  on conflict (past_question_id) do update set keywords = excluded.keywords, hints = excluded.hints, trap = excluded.trap,
    model = excluded.model, generated_at = excluded.generated_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.qb_publish_staged_aids() from public, anon, authenticated;
grant execute on function public.qb_publish_staged_aids() to service_role;