-- J01: one live AI marking test for the examiner (Sachal's yes, 26 Dec: 51 sample answers, 3 passes, about $0.20).
-- The sample answers summarise mark schemes, so they live only in this private table (loaded by SQL, not in the repo).
-- Admin starts it from Admin > AI > Guardrails. It never touches student credits, attempts or stats.
-- Hard stop: 153 calls or $0.25, whichever comes first, checked on the server before and after every call.

create table if not exists public.pp_examiner_samples (
  id int generated always as identity primary key,
  past_question_id int not null,
  code text not null,
  max_marks int not null check (max_marks between 1 and 30),
  answer_no int not null,
  kind text,
  answer_text text not null check (char_length(answer_text) <= 6000),
  expect numeric not null,
  unique (past_question_id, answer_no)
);
create table if not exists public.pp_examiner_runs (
  id int generated always as identity primary key,
  started_by uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  calls int not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  locked_until timestamptz,
  max_calls int not null default 153,
  max_cost_usd numeric(10, 6) not null default 0.25,
  passes int not null default 3
);
create table if not exists public.pp_examiner_results (
  id bigint generated always as identity primary key,
  run_id int not null references public.pp_examiner_runs on delete cascade,
  sample_id int not null references public.pp_examiner_samples on delete cascade,
  past_question_id int not null,
  answer_no int not null,
  pass_no int not null,
  marks_awarded numeric, marks_max numeric, expect numeric,
  status text, points jsonb, flags jsonb, removed int,
  model text, input_tokens int, output_tokens int, cost_usd numeric(10, 6), error text,
  created_at timestamptz not null default now(),
  unique (run_id, sample_id, pass_no)
);
alter table public.pp_examiner_samples enable row level security;
alter table public.pp_examiner_runs enable row level security;
alter table public.pp_examiner_results enable row level security;
revoke all on public.pp_examiner_samples, public.pp_examiner_runs, public.pp_examiner_results from anon, authenticated;

-- Next batch to mark. One run only (his yes covers one): a finished run can't be started again.
create or replace function public.srv_exam_batch(p_user uuid, p_size int default 6)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r pp_examiner_runs; left_calls int; items jsonb;
begin
  if not exists (select 1 from pp_admins where user_id = p_user) then raise exception 'Only admins can run the examiner test' using errcode = '42501'; end if;
  if not exists (select 1 from pp_examiner_samples) then raise exception 'The sample answers are not loaded yet' using errcode = 'P0001'; end if;
  select * into r from pp_examiner_runs order by id desc limit 1 for update;
  if r.id is null then
    insert into pp_examiner_runs(started_by) values (p_user) returning * into r;
  end if;
  if r.finished_at is not null then
    return jsonb_build_object('run_id', r.id, 'done', true, 'already_run', true, 'calls', r.calls, 'cost_usd', r.cost_usd, 'items', '[]'::jsonb);
  end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('run_id', r.id, 'busy', true, 'calls', r.calls, 'cost_usd', r.cost_usd, 'items', '[]'::jsonb);
  end if;
  left_calls := greatest(r.max_calls - r.calls, 0);
  if left_calls = 0 or r.cost_usd >= r.max_cost_usd then
    update pp_examiner_runs set finished_at = now(), locked_until = null where id = r.id;
    return jsonb_build_object('run_id', r.id, 'done', true, 'calls', r.calls, 'cost_usd', r.cost_usd, 'items', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into items from (
    select s.id as sample_id, s.past_question_id, s.answer_no, p.pass_no, s.answer_text as text, s.max_marks as max, s.expect
    from pp_examiner_samples s cross join generate_series(1, r.passes) p(pass_no)
    where not exists (select 1 from pp_examiner_results x where x.run_id = r.id and x.sample_id = s.id and x.pass_no = p.pass_no)
    order by p.pass_no, s.id
    limit least(greatest(coalesce(p_size, 2), 1), 2, left_calls)) x;
  if jsonb_array_length(items) = 0 then
    update pp_examiner_runs set finished_at = now(), locked_until = null where id = r.id;
    return jsonb_build_object('run_id', r.id, 'done', true, 'calls', r.calls, 'cost_usd', r.cost_usd, 'items', '[]'::jsonb);
  end if;
  update pp_examiner_runs set locked_until = now() + interval '3 minutes' where id = r.id;
  return jsonb_build_object('run_id', r.id, 'done', false, 'calls', r.calls, 'cost_usd', r.cost_usd,
    'max_calls', r.max_calls, 'max_cost_usd', r.max_cost_usd, 'total', (select count(*) * r.passes from pp_examiner_samples), 'items', items);
end $$;
revoke execute on function public.srv_exam_batch(uuid, int) from public, anon, authenticated;
grant execute on function public.srv_exam_batch(uuid, int) to service_role;

-- Reserves one call before it is paid for (security review, 26 Dec): counts the call and a $0.01 estimate now,
-- so a worker killed mid-batch has already counted what it spent, and the item is never sent again.
create or replace function public.srv_exam_reserve(p_run int, p_sample int, p_pass int)
returns boolean language plpgsql security definer set search_path = public as $$
declare r pp_examiner_runs; s pp_examiner_samples; est numeric := 0.01;
begin
  select * into r from pp_examiner_runs where id = p_run for update;
  if r.id is null or r.finished_at is not null then return false; end if;
  if r.calls + 1 > r.max_calls or r.cost_usd + est > r.max_cost_usd then
    update pp_examiner_runs set finished_at = now(), locked_until = null where id = p_run;
    return false;
  end if;
  select * into s from pp_examiner_samples where id = p_sample;
  if s.id is null then return false; end if;
  insert into pp_examiner_results(run_id, sample_id, past_question_id, answer_no, pass_no, expect, cost_usd, error)
  values (p_run, p_sample, s.past_question_id, s.answer_no, p_pass, s.expect, est, 'reserved, no answer saved')
  on conflict (run_id, sample_id, pass_no) do nothing;
  if not found then return false; end if;
  update pp_examiner_runs set calls = calls + 1, cost_usd = cost_usd + est where id = p_run;
  return true;
end $$;
revoke execute on function public.srv_exam_reserve(int, int, int) from public, anon, authenticated;
grant execute on function public.srv_exam_reserve(int, int, int) to service_role;

-- Saves a reserved call's result and swaps the estimate for its cost. A missing cost is worked out from tokens
-- at the price settings, doubled; with no tokens either, the $0.01 estimate stays.
create or replace function public.srv_exam_save(p_run int, p_sample int, p_pass int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r pp_examiner_runs; x pp_examiner_results; c numeric; tin int; tout int;
  pin numeric := coalesce((pp__setting('ai_price_in_per_m') #>> '{}')::numeric, 0.10);
  pout numeric := coalesce((pp__setting('ai_price_out_per_m') #>> '{}')::numeric, 0.50);
begin
  select * into r from pp_examiner_runs where id = p_run for update;
  if r.id is null then return jsonb_build_object('stop', true); end if;
  select * into x from pp_examiner_results where run_id = p_run and sample_id = p_sample and pass_no = p_pass for update;
  if x.id is null or x.error is distinct from 'reserved, no answer saved' then
    return jsonb_build_object('stop', r.finished_at is not null, 'calls', r.calls, 'cost_usd', r.cost_usd);
  end if;
  tin := greatest(coalesce((p->>'input_tokens')::int, 0), 0);
  tout := greatest(coalesce((p->>'output_tokens')::int, 0), 0);
  c := least(greatest(coalesce((p->>'cost_usd')::numeric, 0), 0), 1);
  if c = 0 and (tin + tout) > 0 then c := 2 * (tin * pin + tout * pout) / 1000000; end if;
  if c = 0 then c := x.cost_usd; end if;
  update pp_examiner_results set marks_awarded = (p->>'marks_awarded')::numeric, marks_max = (p->>'marks_max')::numeric,
    status = left(p->>'status', 20), points = case when jsonb_typeof(p->'points') = 'array' then p->'points' end,
    flags = case when jsonb_typeof(p->'flags') = 'array' then p->'flags' end, removed = (p->>'removed')::int,
    model = left(p->>'model', 80), input_tokens = nullif(tin, 0), output_tokens = nullif(tout, 0), cost_usd = c, error = left(p->>'error', 300)
  where id = x.id;
  update pp_examiner_runs set cost_usd = cost_usd - x.cost_usd + c where id = p_run returning * into r;
  return jsonb_build_object('stop', r.finished_at is not null or r.calls >= r.max_calls or r.cost_usd >= r.max_cost_usd, 'calls', r.calls, 'cost_usd', r.cost_usd);
end $$;
revoke execute on function public.srv_exam_save(int, int, int, jsonb) from public, anon, authenticated;
grant execute on function public.srv_exam_save(int, int, int, jsonb) to service_role;

create or replace function public.srv_exam_release(p_run int)
returns void language sql security definer set search_path = public as $$
  update pp_examiner_runs set locked_until = null where id = p_run;
$$;
revoke execute on function public.srv_exam_release(int) from public, anon, authenticated;
grant execute on function public.srv_exam_release(int) to service_role;

-- Admin view of progress (no answer texts or points: the examiner reads those by SQL).
create or replace function public.admin_exam_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r pp_examiner_runs;
begin
  perform pp__require_admin();
  select * into r from pp_examiner_runs order by id desc limit 1;
  return jsonb_build_object('samples', (select count(*) from pp_examiner_samples),
    'run', case when r.id is null then null else jsonb_build_object('id', r.id, 'calls', r.calls, 'cost_usd', r.cost_usd, 'finished', r.finished_at is not null,
      'max_calls', r.max_calls, 'max_cost_usd', r.max_cost_usd,
      'exact', (select count(*) from pp_examiner_results x where x.run_id = r.id and x.marks_awarded = x.expect),
      'errors', (select count(*) from pp_examiner_results x where x.run_id = r.id and x.error is not null)) end);
end $$;
revoke execute on function public.admin_exam_status() from public, anon;
grant execute on function public.admin_exam_status() to authenticated;
