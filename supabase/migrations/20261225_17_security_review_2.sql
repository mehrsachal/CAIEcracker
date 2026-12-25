-- Security review 2: H1 (paper and daily-goal rewards), H2 (refused AI checks), H3 (Safepay sandbox).

-- H1.1 Record where each served question came from.
alter table public.pp_served add column if not exists source text not null default 'lesson';
alter table public.pp_served add column if not exists paper_code text;

drop function if exists public.pp__mark_served(uuid, integer[]);
create or replace function public.pp__mark_served(p_uid uuid, p_ids integer[], p_source text default 'lesson', p_paper text default null)
returns void language sql security definer set search_path = public as $$
  insert into pp_served(user_id, past_question_id, served_at, source, paper_code)
  select p_uid, x, now(), case when p_source = 'paper' then 'paper' else 'lesson' end, left(p_paper, 40) from unnest(p_ids) x
  on conflict (user_id, past_question_id) do update set served_at = now(), source = excluded.source, paper_code = excluded.paper_code
$$;
revoke execute on function public.pp__mark_served(uuid, integer[], text, text) from public, anon, authenticated;

create or replace function public.pp__paper_parts(p_paper_code text) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from qb_papers p
  join qb_past_questions pq on pq.paper_id = p.id
  join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
  where p_paper_code is not null and (p.paper_code = p_paper_code or p.cie_code = p_paper_code)
$$;
revoke execute on function public.pp__paper_parts(text) from public, anon, authenticated;

-- The paper's real duration in seconds (component duration, or about a minute a part if unknown).
create or replace function public.pp__paper_seconds(p_paper_code text, p_parts int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select max(k.duration_min) * 60.0 from qb_papers p
                   join qb_components k on k.subject_code = p.subject_code and k.component = p.component
                   where p.paper_code = p_paper_code or p.cie_code = p_paper_code), greatest(coalesce(p_parts, 0), 1) * 60.0)
$$;
revoke execute on function public.pp__paper_seconds(text, int) from public, anon, authenticated;

create or replace function public.app_paper(p_paper_code text)
returns setof jsonb language plpgsql security definer set search_path to 'public' as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
  select array_agg(id order by ord) into ids from (
    select pq.id, row_number() over (order by nullif(regexp_replace(pq.question_no, '\D', '', 'g'), '')::int nulls last, pq.code) ord
    from qb_papers p join qb_past_questions pq on pq.paper_id = p.id
    join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
    where (p.paper_code = p_paper_code or p.cie_code = p_paper_code) and p.subject_code = any(v_open)
  ) s;
  if ids is null then return; end if;
  perform pp__mark_served(uid, ids, 'paper', p_paper_code);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;

-- H1.2 The server decides whether a session was a real paper.
create or replace function public.pp_complete_session(p_mode text, p_subject text, p_attempts jsonb, p_unit_id integer DEFAULT NULL::integer, p_topic_id integer DEFAULT NULL::integer, p_dmin integer DEFAULT NULL::integer, p_dmax integer DEFAULT NULL::integer, p_paper_code text DEFAULT NULL::text, p_started_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_local_date date DEFAULT NULL::date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  sid uuid;
  today date;
  d date;
  tot numeric := 0; mx numeric := 0; n_tried int := 0; n_all int := 0;
  v_xp int; prof pp_profiles; prev_streak int; new_streak int;
  rewards jsonb := '[]'::jsonb; k text; amt int; got int;
  v_mode text := p_mode; n_ok int := 0; n_sent int := 0; n_parts int := 0;
  v_started timestamptz; v_secs numeric;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_mode not in ('lesson','paper','review','weak') then raise exception 'bad mode'; end if;
  if jsonb_typeof(p_attempts) <> 'array' or jsonb_array_length(p_attempts) = 0 or jsonb_array_length(p_attempts) > 200 then
    raise exception 'attempts must be a non-empty array';
  end if;

  if p_mode = 'paper' then
    select count(*) filter (where s.source = 'paper' and s.paper_code = left(p_paper_code, 40)), count(*)
      into n_ok, n_sent
    from (select distinct (x->>'past_question_id')::int as pqid from jsonb_array_elements(p_attempts) x
          where (x->>'past_question_id') ~ '^\d{1,9}$') a
    left join pp_served s on s.user_id = uid and s.past_question_id = a.pqid;
    n_parts := pp__paper_parts(p_paper_code);
    -- The start time comes from when the server handed out the paper, not from the app.
    select min(s.served_at) into v_started from pp_served s
    where s.user_id = uid and s.source = 'paper' and s.paper_code = left(p_paper_code, 40);
    v_secs := pp__paper_seconds(p_paper_code, n_parts);
    if p_paper_code is null or n_parts = 0 or n_ok < n_sent or n_ok * 5 < n_parts * 4
       or v_started is null or extract(epoch from now() - v_started) < 0.4 * v_secs then
      v_mode := 'lesson';
    end if;
  end if;

  perform pp__setup_user(uid, null);
  today := pp__today(uid);
  d := least(greatest(coalesce(p_local_date, today), today - 1), today);

  insert into pp_sessions(user_id, mode, subject_code, unit_id, topic_id, difficulty_min, difficulty_max, paper_code, started_at, local_date)
  values (uid, v_mode, left(p_subject, 10), p_unit_id, p_topic_id, p_dmin, p_dmax, left(p_paper_code, 40),
          least(coalesce(p_started_at, now()), now()), d)
  returning id into sid;

  with a as (
    select distinct on ((x->>'past_question_id')::int) x, (x->>'past_question_id')::int as pqid
    from jsonb_array_elements(p_attempts) x
    where (x->>'past_question_id') ~ '^\d{1,9}$'
  ), q as (
    select a.x, pq.id, pq.code, pq.subject_code, pq.topic_id, pq.difficulty, pq.question_type,
           c.answer_type, c.correct_answer,
           coalesce(nullif(pq.marks,0), nullif(c.marks,0), 1)::numeric as mmax,
           coalesce(t.parent_id, t.id) as unit,
           ai.marks_awarded as ai_marks, ai.id as ai_id
    from a
    join pp_served s on s.user_id = uid and s.past_question_id = a.pqid and s.served_at > now() - interval '12 hours'
    join qb_past_questions pq on pq.id = a.pqid
    left join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id)
    left join qb_topics t on t.id = pq.topic_id
    left join pp_ai_checks ai on ai.user_id = uid and ai.past_question_id = pq.id and ai.status = 'done'
         and (a.x->>'ai_check_id') ~ '^[0-9a-f-]{36}$' and ai.id = (a.x->>'ai_check_id')::uuid
  ), marked as (
    select q.*,
      (q.x->'answer' is null or jsonb_typeof(q.x->'answer') = 'null'
         or (jsonb_typeof(q.x->'answer') = 'string' and btrim(q.x->>'answer') = ''))
       and coalesce((q.x->>'marks_awarded')::numeric, 0) = 0 as is_skip,
      case
        when q.answer_type = 'mcq' and q.correct_answer ? 'option' then
          case when upper(coalesce(q.x->'answer'->>'option', '')) = upper(q.correct_answer->>'option') then q.mmax else 0 end
        when q.ai_id is not null then least(q.ai_marks, q.mmax)
        else least(greatest(coalesce((q.x->>'marks_awarded')::numeric, 0), 0), q.mmax)
      end as m,
      case when q.answer_type = 'mcq' and q.correct_answer ? 'option' then 'auto'
           when q.ai_id is not null then 'ai' else 'self' end as method
    from q
  )
  insert into pp_attempts(user_id, session_id, past_question_id, code, subject_code, topic_id, unit_id, difficulty, question_type,
                          marks_awarded, marks_max, correct, answer, time_ms, marking_method, ai_check_id, skipped)
  select uid, sid, id, code, subject_code, topic_id, unit, difficulty, question_type,
         case when is_skip then 0 else m end, mmax, (not is_skip) and m >= mmax,
         x->'answer', least(greatest(nullif(x->>'time_ms','')::numeric, 0), 86400000)::int,
         method, ai_id, is_skip
  from marked;

  delete from pp_served s using pp_attempts a
  where a.session_id = sid and s.user_id = uid and s.past_question_id = a.past_question_id;

  select coalesce(sum(marks_awarded),0), coalesce(sum(marks_max),0), count(*) filter (where not skipped), count(*)
  into tot, mx, n_tried, n_all from pp_attempts where session_id = sid;

  if n_all = 0 then
    delete from pp_sessions where id = sid;
    raise exception 'These questions have expired. Start a new quiz to save your progress.' using errcode = 'P0001';
  end if;

  v_xp := (tot * 2)::int
        + case when v_mode = 'paper' and n_tried * 2 >= n_all then 25
               when v_mode <> 'paper' and n_tried >= 3 then 5 else 0 end
        + case when n_tried >= 3 and mx > 0 and tot = mx then 5 else 0 end;
  update pp_sessions set marks_awarded = tot, marks_max = mx, xp_earned = v_xp, finished_at = now() where id = sid;

  select * into prof from pp_profiles where user_id = uid for update;
  prev_streak := case when prof.last_active in (d, d - 1) then coalesce(prof.streak, 0) else 0 end;
  if n_tried > 0 then
    new_streak := case
      when prof.last_active = d then greatest(prof.streak, 1)
      when prof.last_active = d - 1 then prof.streak + 1
      when prof.last_active > d then prof.streak
      else 1 end;
    update pp_profiles p set xp = p.xp + v_xp, streak = new_streak, best_streak = greatest(p.best_streak, new_streak),
           last_active = greatest(coalesce(p.last_active, d), d), updated_at = now()
    where p.user_id = uid returning * into prof;

    for k, amt in select key, (value #>> '{}')::int from jsonb_each(coalesce(pp__setting('streak_rewards'), '{}'))
                  where key ~ '^\d+$' and jsonb_typeof(value) = 'number' loop
      if prev_streak < k::int and new_streak >= k::int and amt > 0 then
        got := pp__grant_reward(uid, 'streak:' || k || ':' || (d - new_streak + 1), amt, k || '-day streak');
        if got > 0 then rewards := rewards || jsonb_build_object('streak', k::int, 'credits', got); end if;
      end if;
    end loop;
  else
    update pp_profiles p set xp = p.xp + v_xp, updated_at = now() where p.user_id = uid returning * into prof;
  end if;

  return jsonb_build_object('session_id', sid, 'mode', v_mode, 'marks_awarded', tot, 'marks_max', mx, 'xp_earned', v_xp,
    'saved', n_all, 'sent', jsonb_array_length(p_attempts), 'profile', to_jsonb(prof), 'rewards', rewards,
    'credits', (select balance from pp_wallets where user_id = uid));
end $function$;

-- H1.3 and H1.4: paper reward once per paper with at least half its parts tried; daily goal counts only
-- AI-checked marks for now (multiple-choice answers still reach the app with the question).
create or replace function public.pp__after_session()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare goal int; xp_checked numeric; inv record; qs int; per_month int; got int; tried int; parts int;
begin
  if new.finished_at is null then return new; end if;
  select daily_goal_xp into goal from pp_profiles where user_id = new.user_id;
  select coalesce(sum(a.marks_awarded), 0) * 2 into xp_checked
  from pp_sessions s join pp_attempts a on a.session_id = s.id
  where s.user_id = new.user_id and s.local_date = new.local_date and s.finished_at is not null
    and a.marking_method = 'ai';
  if goal > 0 and xp_checked >= goal then
    perform pp__grant_rule(new.user_id, 'daily_goal', new.local_date::text, 'Daily goal reached');
  end if;
  if new.mode = 'paper' and new.paper_code is not null then
    select count(*) filter (where not skipped) into tried from pp_attempts where session_id = new.id;
    parts := pp__paper_parts(new.paper_code);
    if parts > 0 and tried * 2 >= parts then
      perform pp__grant_rule(new.user_id, 'paper_complete', new.paper_code, 'Finished a full paper');
    end if;
  end if;
  select * into inv from pp_invites where invitee = new.user_id and rewarded_at is null;
  if found then
    select count(*) into qs from pp_attempts where user_id = new.user_id;
    if qs >= coalesce((pp__rule(array['invite','min_questions']) #>> '{}')::int, 5)
       and exists (select 1 from auth.users where id = new.user_id and email_confirmed_at is not null) then
      update pp_invites set rewarded_at = now() where invitee = new.user_id and rewarded_at is null;
      if found then
        select count(*) into per_month from pp_invites where inviter = inv.inviter and rewarded_at >= date_trunc('month', now());
        if per_month <= coalesce((pp__rule(array['invite','monthly_cap']) #>> '{}')::int, 5) then
          got := pp__grant_reward(inv.inviter, 'invite:' || new.user_id, coalesce((pp__rule(array['invite','inviter']) #>> '{}')::int, 0), 'A friend you invited joined');
        end if;
        got := pp__grant_reward(new.user_id, 'invited:' || inv.inviter, coalesce((pp__rule(array['invite','invitee']) #>> '{}')::int, 0), 'Joined with a friend''s invite');
      end if;
    end if;
  end if;
  return new;
exception when others then
  return new;
end $function$;

-- H2: limits on AI checks. Per user: 10 an hour, 40 a day. Refused answers are refunded at most 5 times a day.
-- The global daily cap counts only finished checks, so refused ones can't switch marking off for everyone.
insert into pp_settings(key, value) values ('ai_daily_user_limit', '40'), ('ai_daily_refund_limit', '5')
  on conflict (key) do nothing;
update pp_settings set value = '10', updated_at = now() where key = 'ai_hourly_limit' and (value #>> '{}')::int > 10;

create or replace function public.srv_ai_begin(p_user uuid, p_pq integer, p_answer text, p_photo boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare mx numeric; cost int; cid uuid := gen_random_uuid(); n_hour int; n_day int; lim int; stale record; subj text;
begin
  for stale in select id, user_id, credits from pp_ai_checks
               where status = 'pending' and created_at < now() - interval '4 minutes' for update skip locked loop
    update pp_ai_checks set status = 'failed', error = 'timed out', finished_at = now() where id = stale.id;
    if stale.credits > 0 then perform pp__credit(stale.user_id, stale.credits, 'refund', stale.id::text, 'Refund: AI check timed out'); end if;
  end loop;

  if coalesce((pp__setting('ai_enabled') #>> '{}')::boolean, false) is not true then
    raise exception 'ai_disabled' using errcode = 'P0001';
  end if;
  select pq.subject_code into subj from qb_past_questions pq where pq.id = p_pq;
  if subj is null or not pp__subject_open(subj, p_user)
     or not exists (select 1 from pp_served s where s.user_id = p_user and s.past_question_id = p_pq and s.served_at > now() - interval '12 hours') then
    raise exception 'no_question' using errcode = 'P0001';
  end if;
  perform 1 from pp_wallets where user_id = p_user for update;
  if exists (select 1 from pp_ai_checks where user_id = p_user and status = 'pending') then
    raise exception 'ai_busy' using errcode = 'P0001';
  end if;
  lim := pp__setting_int('ai_hourly_limit', 10);
  select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into n_hour, n_day from pp_ai_checks where user_id = p_user and created_at > now() - interval '1 day';
  if n_hour >= lim or n_day >= pp__setting_int('ai_daily_user_limit', 40) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;
  if (select count(*) from pp_ai_checks where status = 'done' and created_at > now() - interval '1 day') >= pp__setting_int('ai_daily_global_limit', 500) then
    raise exception 'ai_rate_limited' using errcode = 'P0001';
  end if;

  select coalesce(nullif(pq.marks, 0), nullif(c.marks, 0), 1) into mx
  from qb_past_questions pq join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
  where pq.id = p_pq limit 1;
  if mx is null then raise exception 'no_question' using errcode = 'P0001'; end if;

  cost := case when mx >= pp__setting_int('ai_large_marks', 5) then pp__setting_int('ai_cost_large', 2)
               else pp__setting_int('ai_cost_small', 1) end;
  insert into pp_ai_checks(id, user_id, past_question_id, answer_text, had_photo, credits, marks_max)
  values (cid, p_user, p_pq, left(p_answer, 8000), coalesce(p_photo, false), cost, mx);
  if cost > 0 then
    perform pp__credit(p_user, -cost, 'ai_check', cid::text, 'AI marking check');
  end if;
  return jsonb_build_object('check_id', cid, 'cost', cost, 'marks_max', mx,
                            'model', pp__setting('ai_model') #>> '{}', 'effort', pp__setting('ai_effort') #>> '{}');
end $function$;

create or replace function public.srv_ai_finish(p_id uuid, p_ok boolean, p_result jsonb, p_marks numeric, p_model text, p_in integer, p_out integer, p_error text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare c pp_ai_checks; bal int; refused_today int; refunded boolean := false;
begin
  select * into c from pp_ai_checks where id = p_id for update;
  if c.id is null or c.status <> 'pending' then raise exception 'check not pending'; end if;
  if p_ok then
    update pp_ai_checks set status = 'done', result = p_result, marks_awarded = least(greatest(coalesce(p_marks, 0), 0), c.marks_max),
           model = p_model, input_tokens = p_in, output_tokens = p_out, finished_at = now() where id = p_id;
  else
    update pp_ai_checks set status = 'failed', model = p_model, input_tokens = p_in, output_tokens = p_out,
           error = left(p_error, 500), finished_at = now() where id = p_id;
    -- Our own failures are always refunded. Refused answers (blank, unreadable, off topic) only up to the daily limit.
    if coalesce(p_error, '') like 'refused:%' then
      select count(*) into refused_today from pp_ai_checks
      where user_id = c.user_id and status = 'failed' and error like 'refused:%' and id <> p_id
        and created_at > now() - interval '1 day';
      refunded := refused_today < pp__setting_int('ai_daily_refund_limit', 5);
    else
      refunded := true;
    end if;
    if refunded and c.credits > 0 then perform pp__credit(c.user_id, c.credits, 'refund', p_id::text, 'Refund: AI check failed'); end if;
  end if;
  select balance into bal from pp_wallets where user_id = c.user_id;
  return jsonb_build_object('credits', coalesce(bal, 0), 'refunded', refunded);
end $function$;

-- H3: Safepay orders remember their environment. Sandbox payments never give real credits:
-- only admins can start one, and they get clearly labelled test credits.
alter table public.pp_safepay_orders add column if not exists env text not null default 'sandbox';
alter table public.pp_payments drop constraint if exists pp_payments_kind_check;
alter table public.pp_payments add constraint pp_payments_kind_check check (kind = any (array['pack','subscription','test']));

create or replace function public.srv_safepay_order(p_tracker text, p_user uuid, p_plan text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare pl record; v_env text := coalesce(pp__setting('safepay_env') #>> '{}', 'sandbox');
begin
  if v_env <> 'production' and not exists (select 1 from pp_admins where user_id = p_user) then
    raise exception 'sandbox_admin_only';
  end if;
  select * into pl from pp_plans where id = p_plan and active and provider = 'safepay';
  if not found then raise exception 'no_plan'; end if;
  insert into pp_safepay_orders(tracker, user_id, plan_id, amount_paisa, currency, credits, env)
  values (p_tracker, p_user, pl.id, pl.price_cents, pl.currency, pl.credits, case when v_env = 'production' then 'production' else 'sandbox' end);
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.srv_safepay_paid(p_tracker text, p_amount integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare o record; bal int; is_admin boolean;
begin
  select * into o from pp_safepay_orders where tracker = p_tracker for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_order'); end if;
  if o.status = 'paid' then return jsonb_build_object('ok', true, 'duplicate', true, 'user', o.user_id); end if;
  -- Safepay may report the amount in rupees or in paisa; accept either, never less than the order.
  if p_amount is null or not (p_amount >= o.amount_paisa or p_amount::bigint * 100 = o.amount_paisa) then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;
  update pp_safepay_orders set status = 'paid', paid_at = now() where tracker = p_tracker;
  if o.env = 'sandbox' then
    insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits)
    values (o.user_id, 'safepay-test:' || p_tracker, o.plan_id, 'test', o.amount_paisa, o.currency, 0)
    on conflict (stripe_ref) do nothing;
    is_admin := exists (select 1 from pp_admins where user_id = o.user_id);
    if is_admin then
      bal := pp__credit(o.user_id, o.credits, 'admin', 'safepay-test:' || p_tracker, 'Test credits (Safepay sandbox)');
    end if;
    return jsonb_build_object('ok', true, 'test', true, 'credits', bal, 'user', o.user_id);
  end if;
  insert into pp_payments(user_id, stripe_ref, plan_id, kind, amount_cents, currency, credits)
  values (o.user_id, 'safepay:' || p_tracker, o.plan_id, 'pack', o.amount_paisa, o.currency, o.credits)
  on conflict (stripe_ref) do nothing;
  bal := pp__credit(o.user_id, o.credits, 'purchase', 'safepay:' || p_tracker, 'Credit pack (Safepay)');
  return jsonb_build_object('ok', true, 'credits', bal, 'user', o.user_id);
end $function$;

-- While Safepay is in sandbox, only admins see the rupee option (others would only reach the test checkout).
create or replace function public.app_public_settings()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
         || jsonb_build_object(
              'stripe_ready', exists (select 1 from pp_secret_meta where name = 'stripe_secret_key')
                              and exists (select 1 from pp_secret_meta where name = 'stripe_webhook_secret'),
              'safepay_ready', exists (select 1 from pp_secret_meta where name = 'safepay_api_key')
                              and exists (select 1 from pp_secret_meta where name = 'safepay_secret_key')
                              and (coalesce((select value #>> '{}' from pp_settings where key = 'safepay_env'), 'sandbox') = 'production'
                                   or exists (select 1 from pp_admins where user_id = auth.uid())),
              'safepay_sandbox', coalesce((select value #>> '{}' from pp_settings where key = 'safepay_env'), 'sandbox') <> 'production',
              'ai_ready', exists (select 1 from pp_secret_meta where name = 'openrouter_api_key'))
  from pp_settings where is_public
$function$;
