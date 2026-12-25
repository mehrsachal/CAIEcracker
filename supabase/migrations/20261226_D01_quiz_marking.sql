-- Group D (quiz and marking), part 1: marks you can question (B5).
-- One free re-check per AI check (server-capped, logged in pp_ai_checks) and a report button that feeds an
-- admin review queue. Also the shared access helper the quiz features use: a part is reachable only in an
-- open subject (pp__subject_open) and only while the server has handed it to this account (pp_served for
-- 12 hours, or a scan grant from migration 18 for 24 hours), or for admins.

-- ---------- access helper ----------
create or replace function public.pp__can_see_part(p_uid uuid, p_pq integer) returns boolean
language sql stable security definer set search_path = public as $$
  select p_uid is not null and exists (
    select 1 from qb_past_questions pq
    where pq.id = p_pq and pp__subject_open(pq.subject_code, p_uid)
      and (exists (select 1 from pp_admins a where a.user_id = p_uid)
        or exists (select 1 from pp_served s where s.user_id = p_uid and s.past_question_id = p_pq
                   and s.served_at > now() - interval '12 hours')
        or exists (select 1 from pp_scan_grants g where g.user_id = p_uid and g.paper_id = pq.paper_id
                   and g.question_no = pq.question_no and g.granted_at > now() - interval '24 hours')))
$$;
revoke execute on function public.pp__can_see_part(uuid, integer) from public, anon, authenticated;

-- ---------- re-checks ----------
-- A re-check is a new pp_ai_checks row (credits 0) pointing at the check it re-marks. When it succeeds the
-- original becomes 'replaced', so only the re-check's mark can be used in a saved session (pp_complete_session
-- only accepts checks with status 'done').
alter table public.pp_ai_checks add column if not exists recheck_of uuid references public.pp_ai_checks(id) on delete cascade;
alter table public.pp_ai_checks drop constraint if exists pp_ai_checks_status_check;
alter table public.pp_ai_checks add constraint pp_ai_checks_status_check check (status in ('pending', 'done', 'failed', 'replaced'));
create index if not exists pp_ai_checks_recheck on public.pp_ai_checks(recheck_of) where recheck_of is not null;

insert into public.pp_settings(key, value, is_public) values
  ('ai_recheck_effort', '"high"', false),   -- a re-check thinks harder than the first check
  ('ai_recheck_tries', '2', false),          -- re-check attempts per check (only failed attempts free a second try)
  ('report_daily_limit', '10', false)        -- mark reports per student per day
on conflict (key) do nothing;

-- Refunds this user's own checks that were left pending (the edge function crashed or timed out).
create or replace function public.pp__ai_sweep_user(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare stale record;
begin
  for stale in select id, user_id, credits from pp_ai_checks
               where user_id = p_user and status = 'pending' and created_at < now() - interval '4 minutes'
               for update skip locked loop
    update pp_ai_checks set status = 'failed', error = 'timed out', finished_at = now() where id = stale.id;
    if stale.credits > 0 then perform pp__credit(stale.user_id, stale.credits, 'refund', stale.id::text, 'Refund: AI check timed out'); end if;
  end loop;
end $$;
revoke execute on function public.pp__ai_sweep_user(uuid) from public, anon, authenticated;

-- Starts a free re-check of one of the user's own finished checks. The answer comes from the stored check
-- (typed text plus what was read from the photo), never from the client, so a re-check can't mark a new answer.
create or replace function public.srv_ai_recheck_begin(p_user uuid, p_check uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_ai_checks; cid uuid := gen_random_uuid(); subj text; n_hour int; n_day int; tries int;
begin
  perform pp__ai_sweep_user(p_user);
  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  perform 1 from pp_wallets where user_id = p_user for update;
  select * into c from pp_ai_checks where id = p_check and user_id = p_user for update;
  if c.id is null or c.status <> 'done' or c.recheck_of is not null then
    raise exception 'no_recheck' using errcode = 'P0001';
  end if;
  if c.created_at < now() - interval '7 days' then raise exception 'recheck_expired' using errcode = 'P0001'; end if;
  select pq.subject_code into subj from qb_past_questions pq where pq.id = c.past_question_id;
  if subj is null or not pp__subject_open(subj, p_user) then raise exception 'no_question' using errcode = 'P0001'; end if;
  select count(*) into tries from pp_ai_checks where recheck_of = c.id;
  if tries >= pp__setting_int('ai_recheck_tries', 2)
     or exists (select 1 from pp_ai_checks where recheck_of = c.id and status in ('pending', 'done', 'replaced')) then
    raise exception 'recheck_used' using errcode = 'P0001';
  end if;
  if exists (select 1 from pp_ai_checks where user_id = p_user and status = 'pending') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  -- Free re-checks still count towards the hourly and daily limits.
  select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into n_hour, n_day from pp_ai_checks where user_id = p_user and created_at > now() - interval '1 day';
  if n_hour >= pp__setting_int('ai_hourly_limit', 10) or n_day >= pp__setting_int('ai_daily_user_limit', 40) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;
  insert into pp_ai_checks(id, user_id, past_question_id, answer_text, had_photo, credits, marks_max, recheck_of)
  values (cid, p_user, c.past_question_id, c.answer_text, c.had_photo, 0, c.marks_max, c.id);
  return jsonb_build_object('check_id', cid, 'past_question_id', c.past_question_id, 'marks_max', c.marks_max,
    'answer', coalesce(c.answer_text, ''), 'transcription', coalesce(c.result->>'transcription', ''),
    'first_marks', c.marks_awarded,
    'model', pp__setting('ai_model') #>> '{}', 'effort', coalesce(pp__setting('ai_recheck_effort') #>> '{}', 'high'));
end $$;
revoke execute on function public.srv_ai_recheck_begin(uuid, uuid) from public, anon, authenticated;
grant execute on function public.srv_ai_recheck_begin(uuid, uuid) to service_role;

-- Finishes a re-check through srv_ai_finish (no credits to refund) and, when it worked, retires the first check.
create or replace function public.srv_ai_recheck_finish(p_id uuid, p_ok boolean, p_result jsonb, p_marks numeric,
                                                        p_model text, p_in integer, p_out integer, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_ai_checks; r jsonb;
begin
  select * into c from pp_ai_checks where id = p_id;
  if c.id is null or c.recheck_of is null then raise exception 'not a recheck'; end if;
  r := srv_ai_finish(p_id, p_ok, p_result, p_marks, p_model, p_in, p_out, p_error);
  if p_ok then update pp_ai_checks set status = 'replaced' where id = c.recheck_of and status = 'done'; end if;
  return r || jsonb_build_object('replaced', p_ok);
end $$;
revoke execute on function public.srv_ai_recheck_finish(uuid, boolean, jsonb, numeric, text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.srv_ai_recheck_finish(uuid, boolean, jsonb, numeric, text, integer, integer, text) to service_role;

-- ---------- reports ----------
create table if not exists public.pp_mark_reports (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  past_question_id integer not null,
  check_id uuid references public.pp_ai_checks(id) on delete set null,
  reason text not null check (reason in ('mark_too_low', 'mark_too_high', 'misread', 'mark_scheme_wrong', 'question_problem', 'other')),
  status text not null default 'open' check (status in ('open', 'upheld', 'rejected')),
  refunded integer not null default 0,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);
create unique index if not exists pp_mark_reports_once
  on public.pp_mark_reports(user_id, past_question_id, coalesce(check_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists pp_mark_reports_open on public.pp_mark_reports(status, created_at desc);
alter table public.pp_mark_reports enable row level security;
revoke all on public.pp_mark_reports from anon, authenticated;

-- A student questions a mark (with an AI check) or reports a problem with a question (without one).
-- Fixed reasons only, no free text.
create or replace function public.app_report_mark(p_pq integer, p_check uuid default null, p_reason text default 'other')
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_id bigint; n int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_reason not in ('mark_too_low', 'mark_too_high', 'misread', 'mark_scheme_wrong', 'question_problem', 'other') then
    raise exception 'Pick a reason from the list' using errcode = 'P0001';
  end if;
  if p_check is not null then
    if not exists (select 1 from pp_ai_checks where id = p_check and user_id = uid and past_question_id = p_pq
                   and status in ('done', 'replaced')) then
      raise exception 'That check could not be found' using errcode = 'P0001';
    end if;
  elsif not pp__can_see_part(uid, p_pq)
        and not exists (select 1 from pp_attempts a where a.user_id = uid and a.past_question_id = p_pq) then
    raise exception 'That question could not be found' using errcode = 'P0001';
  end if;
  select count(*) into n from pp_mark_reports where user_id = uid and created_at > now() - interval '1 day';
  if n >= pp__setting_int('report_daily_limit', 10) then
    raise exception 'You have sent a lot of reports today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  insert into pp_mark_reports(user_id, past_question_id, check_id, reason) values (uid, p_pq, p_check, p_reason)
  on conflict do nothing returning id into v_id;
  return jsonb_build_object('ok', true, 'already', v_id is null);
end $$;
revoke execute on function public.app_report_mark(integer, uuid, text) from public, anon;
grant execute on function public.app_report_mark(integer, uuid, text) to authenticated;

-- Admin review queue.
create or replace function public.admin_mark_reports(p_status text default 'open', p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(row_to_json(x) order by x.created_at desc) from (
    select r.id, r.created_at, r.reason, r.status, r.refunded, r.resolved_at, r.past_question_id, r.check_id,
           pq.code, pq.subject_code,
           coalesce(p.display_name, u.email) as who,
           left(c.answer_text, 1500) as answer_text, c.had_photo, c.credits, c.marks_awarded, c.marks_max, c.status as check_status,
           c.result - 'transcription' as result, left(c.result->>'transcription', 1500) as transcription,
           (select jsonb_build_object('marks_awarded', rc.marks_awarded, 'status', rc.status, 'result', rc.result - 'transcription')
              from pp_ai_checks rc where rc.recheck_of = c.id and rc.status = 'done' order by rc.created_at desc limit 1) as recheck
    from pp_mark_reports r
    left join qb_past_questions pq on pq.id = r.past_question_id
    left join pp_ai_checks c on c.id = r.check_id
    left join pp_profiles p on p.user_id = r.user_id
    left join auth.users u on u.id = r.user_id
    where p_status is null or r.status = p_status
    order by r.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end $$;
revoke execute on function public.admin_mark_reports(text, integer) from public, anon;
grant execute on function public.admin_mark_reports(text, integer) to authenticated;

-- Admin decides. Upheld with refund gives back the credits the student paid for that check, once.
create or replace function public.admin_resolve_mark_report(p_id bigint, p_status text, p_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); r pp_mark_reports; paid int := 0; got int;
begin
  if p_status not in ('upheld', 'rejected', 'open') then raise exception 'status must be upheld, rejected or open'; end if;
  select * into r from pp_mark_reports where id = p_id for update;
  if r.id is null then raise exception 'Report not found'; end if;
  if p_status = 'upheld' and p_refund and r.check_id is not null and r.refunded = 0 then
    select coalesce(c.credits, 0) + coalesce(o.credits, 0) into paid
    from pp_ai_checks c left join pp_ai_checks o on o.id = c.recheck_of where c.id = r.check_id;
    if paid > 0 then
      got := pp__credit(r.user_id, paid, 'refund', 'report:' || r.id, 'Refund: a mark you questioned was wrong', uid);
      if got is not null then update pp_mark_reports set refunded = paid where id = r.id; end if;
    end if;
  end if;
  update pp_mark_reports set status = p_status, resolved_at = case when p_status = 'open' then null else now() end,
         resolved_by = case when p_status = 'open' then null else uid end
  where id = p_id;
  return jsonb_build_object('ok', true, 'refunded', (select refunded from pp_mark_reports where id = p_id));
end $$;
revoke execute on function public.admin_resolve_mark_report(bigint, text, boolean) from public, anon;
grant execute on function public.admin_resolve_mark_report(bigint, text, boolean) to authenticated;

-- ---------- AI marks that land after the quiz was saved (B1) ----------
-- The student can carry on while an AI check runs, so a quiz may be saved before its checks finish. When a
-- check lands, the app attaches it to the saved attempt here. A re-check can replace the check already attached.
-- Rules: own session saved in the last 2 hours, own finished check for the same part, made after the session
-- started, not attached to any other attempt; multiple-choice attempts keep their automatic mark.
create or replace function public.app_attach_ai_check(p_session uuid, p_pq integer, p_check uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s pp_sessions; a pp_attempts; c pp_ai_checks; m numeric; tot numeric; mx numeric;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into s from pp_sessions where id = p_session and user_id = uid for update;
  if s.id is null or s.finished_at is null or s.finished_at < now() - interval '2 hours' then
    raise exception 'That quiz can no longer be updated' using errcode = 'P0001';
  end if;
  select * into a from pp_attempts where session_id = s.id and user_id = uid and past_question_id = p_pq for update;
  if a.id is null or a.marking_method = 'auto' then raise exception 'That answer can''t take an AI mark' using errcode = 'P0001'; end if;
  select * into c from pp_ai_checks where id = p_check and user_id = uid and past_question_id = p_pq and status = 'done';
  if c.id is null or c.created_at < s.started_at - interval '1 minute' then
    raise exception 'That check could not be found' using errcode = 'P0001';
  end if;
  if a.ai_check_id is not null and a.ai_check_id <> c.id and c.recheck_of is distinct from a.ai_check_id then
    raise exception 'This answer already has an AI mark' using errcode = 'P0001';
  end if;
  if exists (select 1 from pp_attempts x where x.ai_check_id = c.id and x.id <> a.id) then
    raise exception 'That check is already used' using errcode = 'P0001';
  end if;
  m := case when a.skipped then 0 else least(greatest(coalesce(c.marks_awarded, 0), 0), a.marks_max) end;
  update pp_attempts set marks_awarded = m, correct = (not a.skipped) and m >= a.marks_max, marking_method = 'ai', ai_check_id = c.id
  where id = a.id;
  select coalesce(sum(marks_awarded), 0), coalesce(sum(marks_max), 0) into tot, mx from pp_attempts where session_id = s.id;
  update pp_sessions set marks_awarded = tot where id = s.id;
  return jsonb_build_object('past_question_id', p_pq, 'marks_awarded', m, 'session_marks', tot, 'session_max', mx);
end $$;
revoke execute on function public.app_attach_ai_check(uuid, integer, uuid) from public, anon;
grant execute on function public.app_attach_ai_check(uuid, integer, uuid) to authenticated;
