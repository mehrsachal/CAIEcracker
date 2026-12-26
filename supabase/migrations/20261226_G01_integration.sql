-- G01 integration fixes for batch 2 (applied after A to E).
-- 1. app_questions: same body as D03 (migration 18's paper lock and scan grants, D03's retired filter), but the
--    bank owner check runs once per distinct owner instead of once per part (pp__bank_owner_ok is not inlined).
-- 2. pp__ready_parts (engine: first quiz, Today's practice, crash mode): also skips parts whose syllabus point
--    an admin marked retired (D03), like app_questions does. A part-level tag wins over its topic's tag in
--    app_questions; here any retired tag on the part or its topic leaves it out (stricter, never shows retired).
-- 3. Google sign-in switch (google_signin, off by default): app_signin_options() is the one thing readable before
--    sign-in (anon), and says only whether to show "Continue with Google". Admin turns it on in Admin > Settings once
--    the Google provider is set up in Supabase Auth.
-- 4. app_duel_shared_subjects(friend): the open subjects both friends study, for "Challenge" on a friend's
--    profile. Friends only; returns codes, nothing else about the friend.
-- 5. Security review of batch 2 (lows): anon and public lose execute on the nine class and teacher functions.
--    The other batch 2 review fixes are made in place in B01, B02, D02, D03, E01 and E04 (see the batch README).
-- No DROP, DELETE or CREATE EXTENSION in this file.

create or replace function public.app_questions(p_subject text, p_unit_id integer default null, p_topic_id integer default null,
  p_dmin integer default 1, p_dmax integer default 5, p_limit integer default 6, p_mode text default 'new',
  p_exclude integer[] default '{}', p_components integer[] default null, p_kind text default null)
returns setof jsonb language plpgsql security definer set search_path = public as $function$
declare uid uuid := auth.uid(); ids int[]; v_open text[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  v_open := pp__open_subjects(uid);
  -- The bank owner check runs once per distinct owner (2 live), not once per part: 3 s down to about 75 ms
  -- for a full Physics pool when measured read-only on the live data (26 Dec).
  with ok as materialized (
    select o from (select distinct owner_id o from qb_question_content) x where public.pp__bank_owner_ok(o)
  ), last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = uid
    order by a.past_question_id, a.created_at desc
  ), pool as (
    select pq.id, lt.correct, lt.created_at as tried_at
    from qb_question_content c
    join qb_past_questions pq on pq.id = c.past_question_id
    left join qb_topics t on t.id = pq.topic_id
    left join last_try lt on lt.past_question_id = pq.id
    left join pp_syllabus_tags sp on sp.past_question_id = pq.id
    left join pp_syllabus_tags st on st.topic_id = pq.topic_id
    where exists (select 1 from ok where ok.o is not distinct from c.owner_id) and c.stem_blocks is not null
      and pq.subject_code = any(v_open)
      and coalesce(nullif(pq.marks, 0), nullif(c.marks, 0)) is not null
      and (p_subject is null or pq.subject_code = p_subject)
      and (p_unit_id is null or coalesce(t.parent_id, t.id) = p_unit_id)
      and (p_topic_id is null or pq.topic_id = p_topic_id)
      and coalesce(pq.difficulty,3) between p_dmin and p_dmax
      and (p_components is null or cardinality(p_components) = 0 or pq.component = any(p_components))
      and (p_kind is null or (p_kind = 'mcq' and c.answer_type = 'mcq') or (p_kind = 'written' and coalesce(c.answer_type,'') <> 'mcq'))
      and not (pq.id = any(coalesce(p_exclude, '{}')))
      and (p_mode <> 'mistakes' or lt.correct = false)
      and coalesce(sp.status, st.status, 'valid') <> 'retired'
  ), picked as (
    select p.id, row_number() over (order by (p.tried_at is not null), (p.correct is true), random()) rn
    from pool p order by rn limit greatest(1, least(p_limit, 40))
  )
  select array_agg(id order by rn) into ids from picked;
  if ids is null then return; end if;
  ids := pp__grant_scans(uid, ids, true, false);
  perform pp__mark_served(uid, ids, 'lesson', null);
  return query select public.app__part_json(x.id) from unnest(ids) with ordinality x(id, n) order by x.n;
end $function$;

create or replace function public.pp__ready_parts(p_uid uuid, p_subjects text[])
returns table(id int, subject_code text, topic_id int, unit_id int, component smallint, difficulty int, is_mcq boolean, marks numeric,
              tried boolean, last_correct boolean, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  -- the owner check runs once per distinct owner, not once per part (it is not inlined by the planner)
  with owners as materialized (select distinct owner_id o from pp_part_index),
  ok as materialized (select o from owners where public.pp__bank_owner_ok(o)),
  subs as materialized (select array(select unnest(p_subjects) intersect select unnest(pp__open_subjects(p_uid))) a),
  last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = p_uid order by a.past_question_id, a.created_at desc),
  parts as (
    select distinct on (i.past_question_id) i.* from pp_part_index i
    where i.subject_code = any((select a from subs)::text[]) and exists (select 1 from ok where ok.o is not distinct from i.owner_id)
      and not exists (select 1 from pp_syllabus_tags st where st.status = 'retired'
                      and (st.past_question_id = i.past_question_id or st.topic_id = i.topic_id))
    order by i.past_question_id, i.is_mcq desc)
  select p.past_question_id, p.subject_code, p.topic_id, p.unit_id, p.component, p.difficulty::int, p.is_mcq, p.marks,
         lt.past_question_id is not null, lt.correct, lt.created_at
  from parts p left join last_try lt on lt.past_question_id = p.past_question_id
$$;
revoke execute on function public.pp__ready_parts(uuid, text[]) from public, anon, authenticated;

-- 3. Google sign-in switch.
insert into public.pp_settings(key, value, is_public) values ('google_signin', 'false'::jsonb, false)
on conflict (key) do nothing;

-- Readable before sign-in: only the on/off for the Google button, nothing else from pp_settings.
create or replace function public.app_signin_options()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('google', coalesce((select value = 'true'::jsonb from pp_settings where key = 'google_signin'), false));
$$;
revoke execute on function public.app_signin_options() from public;
grant execute on function public.app_signin_options() to anon, authenticated;

create or replace function public.admin_signin_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object('google_signin', coalesce((select value = 'true'::jsonb from pp_settings where key = 'google_signin'), false));
end $$;
revoke execute on function public.admin_signin_settings() from public, anon;
grant execute on function public.admin_signin_settings() to authenticated;

create or replace function public.admin_set_signin_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  if p_key <> 'google_signin' then raise exception 'Unknown setting %', p_key; end if;
  if jsonb_typeof(p_value) <> 'boolean' then raise exception 'Use on or off'; end if;
  insert into pp_settings(key, value, is_public, updated_at, updated_by)
  values (p_key, p_value, false, now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_signin_settings();
end $$;
revoke execute on function public.admin_set_signin_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_signin_setting(text, jsonb) to authenticated;

-- 4. Subjects a student and a friend both study (open for the student), for the duel sheet on the friend's profile.
create or replace function public.app_duel_shared_subjects(p_user uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); r text[];
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_user is null or p_user = uid or not pp__are_friends(uid, p_user) then return '{}'::text[]; end if;
  select coalesce(array_agg(c order by c), '{}'::text[]) into r
  from unnest((select subjects from pp_profiles where user_id = uid)) c
  where c = any((select subjects from pp_profiles where user_id = p_user)) and pp__subject_open(c, uid);
  return r;
end $$;
revoke execute on function public.app_duel_shared_subjects(uuid) from public, anon;
grant execute on function public.app_duel_shared_subjects(uuid) to authenticated;

-- 5. Security review of batch 2, low: Supabase grants new functions to anon by default. These nine check auth.uid()
-- already; this takes anon (and public) off them too, as defence in depth.
revoke execute on function public.app_class_code(bigint, text, int, int), public.app_class_codes_bulk(bigint, int),
  public.app_class_create(text, text), public.app_class_revoke_code(text), public.app_class_update(bigint, text, boolean),
  public.app_teacher_apply(text, bigint, text, text, text[]), public.app_teacher_add_doc(text, text),
  public.app_teacher_me(), public.app_teacher_request_moderation()
  from public, anon;
-- Realtime: the arena joins private channels only (src/api/arena.js, config private: true) and realtime.messages has a
-- select-only policy (C02). The project setting "Allow public access" (Realtime > Settings) must be off as well;
-- that is a dashboard switch, not SQL.

-- 6. Security re-check of batch 2: invite codes open contact with under-16s, so they must not be guessable.
--    New codes are 10 characters from pp__new_code; old 7-character links still work. Wrong codes count
--    against the same guard as class codes and vouchers (10 an hour), and the try is recorded without raising
--    so the row isn't rolled back.
create or replace function public.app_my_invite()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); code text;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select invite_code into code from pp_profiles where user_id = uid;
  while code is null loop
    code := pp__new_code(10);
    begin
      update pp_profiles set invite_code = code where user_id = uid;
    exception when unique_violation then code := null;
    end;
  end loop;
  return jsonb_build_object(
    'code', code,
    'joined', (select count(*) from pp_invites where inviter = uid),
    'rewarded', (select count(*) from pp_invites where inviter = uid and rewarded_at is not null),
    'inviter_credits', coalesce((pp__rule(array['invite','inviter']) #>> '{}')::int, 0),
    'invitee_credits', coalesce((pp__rule(array['invite','invitee']) #>> '{}')::int, 0),
    'min_questions', coalesce((pp__rule(array['invite','min_questions']) #>> '{}')::int, 5));
end $$;

create or replace function public.app_claim_invite(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); inv uuid; made timestamptz; c text := upper(btrim(coalesce(p_code, '')));
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__code_guard(uid, 'invite');
  select created_at into made from auth.users where id = uid;
  if made < now() - interval '7 days' then return jsonb_build_object('ok', false, 'reason', 'too_late'); end if;
  if c ~ '^[0-9A-Z]{7,12}$' then select user_id into inv from pp_profiles where invite_code = c; end if;
  if inv is null then
    insert into pp_code_tries(user_id, kind) values (uid, 'invite');
    return jsonb_build_object('ok', false, 'reason', 'bad_code');
  end if;
  if inv = uid then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  insert into pp_invites(invitee, inviter) values (uid, inv) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.app_friend_by_invite(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t pp_profiles; f pp_friend_links; c text := upper(btrim(coalesce(p_code, '')));
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  perform pp__code_guard(uid, 'invite');
  if c ~ '^[0-9A-Z]{7,12}$' then select * into t from pp_profiles where invite_code = c; end if;
  if t.user_id is null then
    insert into pp_code_tries(user_id, kind) values (uid, 'invite');
    return jsonb_build_object('ok', false, 'reason', 'bad_code');
  end if;
  if t.is_bot or t.user_id = uid or pp__blocked(uid, t.user_id) then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  if not exists (select 1 from pp_profiles where user_id = uid and username is not null) then
    return jsonb_build_object('ok', false, 'reason', 'need_username');
  end if;
  select * into f from pp_friend_links where a = least(uid, t.user_id) and b = greatest(uid, t.user_id) for update;
  if found then
    if f.status = 'pending' and f.requester <> uid then
      update pp_friend_links set status = 'accepted', responded_at = now() where a = f.a and b = f.b;
      return jsonb_build_object('ok', true, 'relation', 'friend');
    end if;
    return jsonb_build_object('ok', true, 'relation', case when f.status = 'accepted' then 'friend' else 'requested' end);
  end if;
  return jsonb_build_object('ok', true) || app__friend_ask(uid, t.user_id);
end $$;
revoke execute on function public.app_friend_by_invite(text), public.app_claim_invite(text), public.app_my_invite() from public, anon;
grant execute on function public.app_friend_by_invite(text), public.app_claim_invite(text), public.app_my_invite() to authenticated;
