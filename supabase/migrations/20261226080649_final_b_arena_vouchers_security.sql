-- Applied to live as one migration (20261226080649) on 26 Dec: M01 arena groups and vouchers, then N01 security fixes (same end state).
-- M01: release 9 arena items (ledger rows 1 and 41) and rupee percent vouchers.
--  * Group duels: a duel by link or a friend challenge can have 2, 3 or 4 seats. The live arena stays one on one
--    (four phones on shared rounds would multiply realtime traffic on the free plan).
--  * Friend duels started in the app: a challenge invites accepted friends by name; they see it on Compete.
--  * Mutual rematch: after a duel with real people, the first to ask makes a new duel that invites the others;
--    the next to ask joins it. Bots are never rematched.
--  * Percent vouchers now also come off rupee (Safepay) packs; the order records the discount and marks it used
--    only once Safepay confirms the payment.

alter table public.pp_duels add column if not exists max_players int not null default 2;
do $$ begin
  alter table public.pp_duels add constraint pp_duels_max_players_ck check (max_players between 2 and 4 and (kind = 'link' or max_players = 2));
exception when duplicate_object then null; end $$;
alter table public.pp_duels add column if not exists invited uuid[] not null default '{}' check (cardinality(invited) <= 3);
alter table public.pp_duels add column if not exists rematch_of uuid references public.pp_duels(id) on delete set null;
create index if not exists pp_duels_invited on public.pp_duels using gin (invited) where status = 'active' and kind = 'link';
create unique index if not exists pp_duels_one_rematch on public.pp_duels (rematch_of) where rematch_of is not null;

create or replace function public.pp__duel_settle(p_id uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare d pp_duels; n int; best int; nbest int; nleft int; w record; l record; got int; bot_pl bigint;
begin
  select * into d from pp_duels where id = p_id for update;
  if d.id is null or d.status <> 'active' then return; end if;
  n := cardinality(d.question_ids);
  if not p_force and now() < d.ends_at then
    if d.kind = 'live' and d.cur_idx < n then return; end if;
    -- A link duel finishes early only once every seat is taken and everyone has played (2 to 4 seats).
    if d.kind = 'link' and ((select count(*) from pp_duel_players where duel_id = d.id) < d.max_players
        or exists (select 1 from pp_duel_players where duel_id = d.id and done_at is null)) then return; end if;
  end if;

  -- Totals from answers that have happened.
  update pp_duel_players pl set
    score = coalesce(a.a_s, 0), answered = coalesce(a.a_n, 0), total_ms = coalesce(a.a_t, 0),
    done_at = coalesce(least(pl.done_at, now()), now())
  from (select pl2.id, sum(x.points) a_s, count(x.choice) a_n, sum(coalesce(x.ms, 0)) a_t
        from pp_duel_players pl2 left join pp_duel_answers x on x.player_id = pl2.id and x.answered_at <= now()
        where pl2.duel_id = d.id group by pl2.id) a
  where pl.id = a.id;

  if (select count(*) from pp_duel_players where duel_id = d.id) < 2 then
    update pp_duels set status = 'expired', finished_at = now() where id = d.id;
    return;
  end if;
  select count(*) into nleft from pp_duel_players where duel_id = d.id and left_at is not null;
  if nleft > 0 then
    -- Leaving a live match counts as a loss.
    update pp_duel_players set result = case when left_at is not null then 'loss' else 'win' end where duel_id = d.id;
    select count(*) into nbest from pp_duel_players where duel_id = d.id and result = 'win';
  else
    select max(score) into best from pp_duel_players where duel_id = d.id;
    select count(*) into nbest from pp_duel_players where duel_id = d.id and score = best;
    update pp_duel_players set result = case when score < best then 'loss' when nbest > 1 then 'draw' else 'win' end where duel_id = d.id;
  end if;
  update pp_duels set status = 'finished', finished_at = now(), cur_idx = n where id = d.id;
  update pp_bots b set wins = wins + 1 from pp_duel_players pl where pl.duel_id = d.id and pl.is_bot and pl.result = 'win' and b.user_id = pl.user_id;
  select id into bot_pl from pp_duel_players where duel_id = d.id and is_bot limit 1;
  if bot_pl is not null and random() < 0.7 then
    insert into pp_duel_reactions(duel_id, player_id, code, created_at)
    values (d.id, bot_pl, (array['gg','e_clap','nice'])[1 + floor(random() * 3)::int], now() + interval '1 second');
  end if;

  -- duel_win credits (Admin > Credits rule, with its daily cap and the monthly and lifetime caps):
  -- real opponents only, the loser answered at least half, neither account is brand new (5 practised
  -- questions each), and one paid win per pair of students a day.
  if not d.has_bot and nbest = 1 then
    select * into w from pp_duel_players where duel_id = d.id and result = 'win';
    select * into l from pp_duel_players where duel_id = d.id and result = 'loss' order by score desc limit 1;
    if w.user_id is not null and l.user_id is not null and not w.is_bot and not l.is_bot
       and not pp__is_bot(w.user_id) and not pp__is_bot(l.user_id)
       and l.answered * 2 >= n
       and (select count(*) from (select 1 from pp_attempts where user_id = w.user_id limit 5) x) >= 5
       and (select count(*) from (select 1 from pp_attempts where user_id = l.user_id limit 5) x) >= 5
       and not exists (select 1 from pp_duel_players pw join pp_duel_players pl2 on pl2.duel_id = pw.duel_id and pl2.id <> pw.id
                       join pp_duels dd on dd.id = pw.duel_id
                       where pw.user_id = w.user_id and pl2.user_id = l.user_id and pw.credited > 0
                         and dd.finished_at > now() - interval '24 hours') then
      got := pp__grant_rule(w.user_id, 'duel_win', d.id::text, 'Won a duel');
      if got > 0 then update pp_duel_players set credited = got where id = w.id; end if;
    end if;
  end if;
  perform pp__rt('duel:' || d.id, 'tick', jsonb_build_object('status', 'finished'));
end $$;

create or replace function public.app_duel_link_info(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; host pp_duel_players; mine boolean; np int; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__duel_settle(d2.id, true) from pp_duels d2 where d2.link_code = v_code and d2.status = 'active' and d2.ends_at < now();
  select * into d from pp_duels where link_code = v_code and kind = 'link';
  if d.id is null then return jsonb_build_object('found', false); end if;
  select * into host from pp_duel_players where duel_id = d.id order by id limit 1;
  mine := exists (select 1 from pp_duel_players where duel_id = d.id and user_id = uid);
  select count(*) into np from pp_duel_players where duel_id = d.id;
  return jsonb_build_object('found', true, 'duel_id', case when mine then d.id end, 'mine', mine,
    'subject_code', d.subject_code, 'n', cardinality(d.question_ids), 'per_q_s', d.per_q_s,
    'from', host.name, 'status', d.status, 'full', np >= d.max_players and not mine, 'players', np, 'max_players', d.max_players,
    'rematch', d.rematch_of is not null, 'ends_at', d.ends_at,
    'open_for_me', pp__subject_open(d.subject_code, uid));
end $$;

create or replace function public.app_duel_link_join(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where link_code = upper(btrim(coalesce(p_code, ''))) and kind = 'link' for update;
  if d.id is null then raise exception 'That duel link does not work. Ask your friend to send it again.' using errcode = 'P0001'; end if;
  if exists (select 1 from pp_duel_players where duel_id = d.id and user_id = uid) then
    return jsonb_build_object('duel_id', d.id);
  end if;
  if d.status <> 'active' or d.ends_at < now() then raise exception 'This duel has ended. Start your own!' using errcode = 'P0001'; end if;
  if (select count(*) from pp_duel_players where duel_id = d.id) >= d.max_players then
    raise exception 'This duel is full. Start your own!' using errcode = 'P0001';
  end if;
  -- Nobody already in it may have blocked you, or been blocked by you.
  if exists (select 1 from pp_duel_players o where o.duel_id = d.id and o.user_id is not null and pp__arena_blocked(uid, o.user_id)) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  if d.created_by is not null and pp__arena_blocked(uid, d.created_by) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  return jsonb_build_object('duel_id', d.id);
end $$;

create or replace function public.app_my_duels(p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pp__duel_settle(d.id, true) from pp_duels d join pp_duel_players pl on pl.duel_id = d.id
    where pl.user_id = uid and d.status = 'active' and d.ends_at < now();
  return coalesce((select jsonb_agg(x order by x.joined_at desc) from (
    select d.id, d.kind, d.subject_code, d.status, d.created_at, me.joined_at, me.result, me.credited,
      case when d.status <> 'active' then me.score end as score,
      me.done_at is not null as done, cardinality(d.question_ids) n, not d.has_bot as counts,
      case when d.kind = 'link' and d.created_by = uid and d.status = 'active' then d.link_code end as link_code,
      d.max_players, (select count(*) from pp_duel_players c where c.duel_id = d.id) as players,
      (select jsonb_build_object('name', o.name, 'avatar', o.avatar, 'is_bot', o.is_bot, 'label', case when o.is_bot then 'Practice bot' end,
              'done', o.done_at is not null, 'score', case when d.status <> 'active' then o.score end)
       from pp_duel_players o where o.duel_id = d.id and o.id <> me.id limit 1) as opponent
    from pp_duel_players me join pp_duels d on d.id = me.duel_id
    where me.user_id = uid order by me.joined_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50)) x), '[]'::jsonb);
end $$;

-- Duel by link, or a challenge to up to 3 friends (p_invite). p_max seats, 2 to 4.
drop function if exists public.app_duel_link_create(text, int);
create or replace function public.app_duel_link_create(p_subject text, p_topic int default null, p_max int default 2, p_invite uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; inv uuid[] := coalesce(p_invite, '{}'); f uuid;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_max is null or p_max not between 2 and 4 then raise exception 'Pick 2, 3 or 4 players.' using errcode = 'P0001'; end if;
  inv := array(select distinct x from unnest(inv) x where x is not null and x <> uid);
  if cardinality(inv) > p_max - 1 then raise exception 'Invite at most % friends for % players.', p_max - 1, p_max using errcode = 'P0001'; end if;
  foreach f in array inv loop
    if not exists (select 1 from pp_friend_links where a = least(uid, f) and b = greatest(uid, f) and status = 'accepted')
       or pp__arena_blocked(uid, f) or pp__is_bot(f) then
      raise exception 'You can only challenge your friends.' using errcode = 'P0001';
    end if;
  end loop;
  if not pp__subject_open(p_subject, uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  if (select count(*) from pp_duels where created_by = uid and kind = 'link' and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You have made 20 duel links today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  d := pp__duel_new('link', p_subject, p_topic, uid, array[uid] || inv, false);
  update pp_duels set max_players = p_max, invited = inv where id = d.id returning * into d;
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  return jsonb_build_object('duel_id', d.id, 'code', d.link_code, 'n', cardinality(d.question_ids), 'ends_at', d.ends_at,
                            'max_players', d.max_players, 'invited', cardinality(inv));
end $$;
revoke execute on function public.app_duel_link_create(text, int, int, uuid[]) from public, anon;
grant execute on function public.app_duel_link_create(text, int, int, uuid[]) to authenticated;

-- Duels a friend (or a rematch) invited you to and you haven't joined yet.
create or replace function public.app_duel_invites() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'code', d.link_code, 'subject_code', d.subject_code, 'n', cardinality(d.question_ids), 'ends_at', d.ends_at,
      'from', (select h.name from pp_duel_players h where h.duel_id = d.id order by h.id limit 1),
      'players', (select count(*) from pp_duel_players c where c.duel_id = d.id), 'max_players', d.max_players,
      'rematch', d.rematch_of is not null) order by d.created_at desc)
    from (select * from pp_duels d where d.kind = 'link' and d.status = 'active' and d.ends_at > now()
            and uid = any(d.invited)
            and not exists (select 1 from pp_duel_players p where p.duel_id = d.id and p.user_id = uid)
            and (select count(*) from pp_duel_players c where c.duel_id = d.id) < d.max_players
            and (d.created_by is null or not pp__arena_blocked(uid, d.created_by))
          order by d.created_at desc limit 10) d), '[]'::jsonb);
end $$;
revoke execute on function public.app_duel_invites() from public, anon;
grant execute on function public.app_duel_invites() to authenticated;

-- Rematch: same subject and topic, the same real people, seats for all of them. The first to ask makes it and
-- invites the others; anyone else who asks joins that one.
create or replace function public.app_duel_rematch(p_duel uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels; r pp_duels; others uuid[]; o uuid;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where id = p_duel for update;
  if d.id is null or not exists (select 1 from pp_duel_players where duel_id = d.id and user_id = uid) then
    raise exception 'You are not in this duel' using errcode = '42501';
  end if;
  if d.status = 'active' then raise exception 'Finish this duel first.' using errcode = 'P0001'; end if;
  if d.has_bot or exists (select 1 from pp_duel_players where duel_id = d.id and is_bot) then
    raise exception 'Rematches are for duels with real people. Start a new practice duel instead.' using errcode = 'P0001';
  end if;
  select * into r from pp_duels where rematch_of = d.id;
  if r.id is not null then
    if exists (select 1 from pp_duel_players where duel_id = r.id and user_id = uid) then
      return jsonb_build_object('duel_id', r.id, 'code', r.link_code, 'made', false);
    end if;
    return app_duel_link_join(r.link_code) || jsonb_build_object('made', false);
  end if;
  others := array(select p.user_id from pp_duel_players p where p.duel_id = d.id and p.user_id is not null and p.user_id <> uid);
  if cardinality(others) = 0 then raise exception 'The other player has left CAIE Cracker.' using errcode = 'P0001'; end if;
  foreach o in array others loop
    if pp__arena_blocked(uid, o) then raise exception 'A rematch is not possible with this player.' using errcode = 'P0001'; end if;
  end loop;
  if not pp__subject_open(d.subject_code, uid) then
    raise exception 'This subject is not open for your account yet.' using errcode = 'P0001', hint = 'subject_closed';
  end if;
  r := pp__duel_new('link', d.subject_code, d.topic_id, uid, array[uid] || others, false);
  update pp_duels set max_players = least(greatest(cardinality(others) + 1, 2), 4), invited = others[1:3], rematch_of = d.id
  where id = r.id returning * into r;
  perform pp__duel_grant(uid, r);
  perform pp__duel_add_player(r, uid);
  return jsonb_build_object('duel_id', r.id, 'code', r.link_code, 'made', true);
end $$;
revoke execute on function public.app_duel_rematch(uuid) from public, anon;
grant execute on function public.app_duel_rematch(uuid) to authenticated;

-- What the results screen shows under Rematch: nothing yet, you asked, or someone asked you.
create or replace function public.app_duel_rematch_info(p_duel uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); r pp_duels;
begin
  if uid is null or not exists (select 1 from pp_duel_players where duel_id = p_duel and user_id = uid) then return null; end if;
  select * into r from pp_duels where rematch_of = p_duel;
  if r.id is null then return jsonb_build_object('state', 'none'); end if;
  return jsonb_build_object(
    'state', case when exists (select 1 from pp_duel_players where duel_id = r.id and user_id = uid) then 'joined'
                  when r.status <> 'active' or r.ends_at < now() then 'over' else 'offered' end,
    'duel_id', case when exists (select 1 from pp_duel_players where duel_id = r.id and user_id = uid) then r.id end,
    'from', (select h.name from pp_duel_players h where h.duel_id = r.id order by h.id limit 1));
end $$;
revoke execute on function public.app_duel_rematch_info(uuid) from public, anon;
grant execute on function public.app_duel_rematch_info(uuid) to authenticated;


-- ---------- percent vouchers on rupee packs ----------
alter table public.pp_safepay_orders add column if not exists list_paisa int;
alter table public.pp_safepay_orders add column if not exists voucher_redemption bigint references public.pp_voucher_redemptions(id) on delete set null;

-- The price to ask Safepay for: the pack's price, less a held percent voucher, rounded to whole rupees.
create or replace function public.srv_safepay_quote(p_user uuid, p_plan text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl record; disc jsonb; pct int; amt int;
begin
  select * into pl from pp_plans where id = p_plan and active and provider = 'safepay';
  if not found then raise exception 'no_plan'; end if;
  disc := srv_discount_for_checkout(p_user, p_plan);
  pct := least(greatest(coalesce((disc->>'percent')::int, 0), 0), 90);
  amt := case when pct > 0 then greatest((round(pl.price_cents * (100 - pct) / 100.0 / 100.0) * 100)::int, 100) else pl.price_cents end;
  return jsonb_build_object('amount_paisa', amt, 'percent', pct, 'voucher_redemption', case when pct > 0 then disc->>'id' end);
end $$;
revoke execute on function public.srv_safepay_quote(uuid, text) from public, anon, authenticated;
grant execute on function public.srv_safepay_quote(uuid, text) to service_role;

drop function if exists public.srv_safepay_order(text, uuid, text);
create or replace function public.srv_safepay_order(p_tracker text, p_user uuid, p_plan text, p_amount int default null)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare pl record; q jsonb; v_env text := coalesce(pp__setting('safepay_env') #>> '{}', 'sandbox');
begin
  if v_env <> 'production' and not exists (select 1 from pp_admins where user_id = p_user) then
    raise exception 'sandbox_admin_only';
  end if;
  select * into pl from pp_plans where id = p_plan and active and provider = 'safepay';
  if not found then raise exception 'no_plan'; end if;
  -- The price Safepay was asked for must be the price now (a held voucher may have run out in between).
  q := srv_safepay_quote(p_user, pl.id);
  if p_amount is not null and p_amount <> (q->>'amount_paisa')::int then raise exception 'price_changed'; end if;
  insert into pp_safepay_orders(tracker, user_id, plan_id, amount_paisa, currency, credits, env, list_paisa, voucher_redemption)
  values (p_tracker, p_user, pl.id, (q->>'amount_paisa')::int, pl.currency, pl.credits, case when v_env = 'production' then 'production' else 'sandbox' end,
          pl.price_cents, nullif(q->>'voucher_redemption', '')::bigint);
  return jsonb_build_object('ok', true, 'amount_paisa', (q->>'amount_paisa')::int);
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
  -- A percent voucher that took money off this order is used up now, not before.
  if o.voucher_redemption is not null then perform srv_discount_used(o.voucher_redemption, o.user_id, 'safepay:' || p_tracker); end if;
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

revoke execute on function public.srv_safepay_order(text, uuid, text, int) from public, anon, authenticated;
grant execute on function public.srv_safepay_order(text, uuid, text, int) to service_role;
revoke execute on function public.srv_safepay_paid(text, integer) from public, anon, authenticated;
grant execute on function public.srv_safepay_paid(text, integer) to service_role;
-- N01: security's release 9 fixes (26 Dec): under-16s in group duels, one voucher per payment, no fixed live address,
-- a token on the database's own scheduled calls, and the release 8 low item.

-- ---------- 1. under-16s in group duels ----------
create or replace function public.app_duel_link_join(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); d pp_duels;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into d from pp_duels where link_code = upper(btrim(coalesce(p_code, ''))) and kind = 'link' for update;
  if d.id is null then raise exception 'That duel link does not work. Ask your friend to send it again.' using errcode = 'P0001'; end if;
  if exists (select 1 from pp_duel_players where duel_id = d.id and user_id = uid) then
    return jsonb_build_object('duel_id', d.id);
  end if;
  if d.status <> 'active' or d.ends_at < now() then raise exception 'This duel has ended. Start your own!' using errcode = 'P0001'; end if;
  if (select count(*) from pp_duel_players where duel_id = d.id) >= d.max_players then
    raise exception 'This duel is full. Start your own!' using errcode = 'P0001';
  end if;
  -- Nobody already in it may have blocked you, or been blocked by you.
  if exists (select 1 from pp_duel_players o where o.duel_id = d.id and o.user_id is not null and pp__arena_blocked(uid, o.user_id)) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  if d.created_by is not null and pp__arena_blocked(uid, d.created_by) then
    raise exception 'This duel link does not work for you.' using errcode = 'P0001';
  end if;
  -- Under-16s in group duels (security, release 9): a forwarded 3 or 4 seat link must not put strangers with an
  -- under-16. In a group, an under-16 joins only if they are friends with everyone in it, a 16+ joins only if they are
  -- friends with every under-16 in it, and an under-16 host's group is for the friends they invited.
  if d.max_players > 2 then
    if exists (select 1 from pp_duel_players o where o.duel_id = d.id and o.user_id is not null and o.user_id <> uid
                 and (pp__is_minor(uid) or pp__is_minor(o.user_id)) and not pp__are_friends(uid, o.user_id))
       or (d.created_by is not null and pp__is_minor(d.created_by) and not (uid = any(d.invited))) then
      raise exception 'This group duel is for the host''s friends only.' using errcode = 'P0001';
    end if;
  end if;
  perform pp__duel_grant(uid, d);
  perform pp__duel_add_player(d, uid);
  return jsonb_build_object('duel_id', d.id);
end $$;
revoke execute on function public.app_duel_link_join(text) from public, anon;
grant execute on function public.app_duel_link_join(text) to authenticated;

-- ---------- 2. one voucher, one discounted payment ----------
-- A held percent voucher is taken by one checkout or rupee order (its ref) for 2 hours. Another checkout can't use it
-- meanwhile. If two payments still both use it, the student keeps their credits and the admin sees it in Vouchers.
alter table public.pp_voucher_redemptions add column if not exists taken_ref text check (taken_ref is null or char_length(taken_ref) <= 120);
alter table public.pp_voucher_redemptions add column if not exists taken_at timestamptz;
alter table public.pp_voucher_redemptions add column if not exists double_refs text[] not null default '{}';

create or replace function public.srv_discount_for_checkout(p_user uuid, p_plan text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__voucher_expire_holds(p_user);
  return (select jsonb_build_object('id', r.id, 'percent', r.percent)
          from pp_voucher_redemptions r
          where r.user_id = p_user and r.status = 'held' and r.hold_expires_at > now()
            and (r.taken_ref is null or r.taken_at < now() - interval '2 hours')
            and (r.plan_ids is null or cardinality(r.plan_ids) = 0 or p_plan = any(r.plan_ids))
          limit 1);
end $$;
revoke execute on function public.srv_discount_for_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_for_checkout(uuid, text) to service_role;

create or replace function public.srv_discount_take(p_id bigint, p_user uuid, p_ref text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_ref is null or char_length(p_ref) not between 4 and 120 then return false; end if;
  update pp_voucher_redemptions set taken_ref = p_ref, taken_at = now()
  where id = p_id and user_id = p_user and status = 'held' and hold_expires_at > now()
    and (taken_ref is null or taken_at < now() - interval '2 hours' or taken_ref = p_ref);
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke execute on function public.srv_discount_take(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_take(bigint, uuid, text) to service_role;

create or replace function public.srv_discount_used(p_id bigint, p_user uuid, p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r pp_voucher_redemptions;
begin
  select * into r from pp_voucher_redemptions where id = p_id and user_id = p_user for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if r.status = 'used' then
    -- Paid twice with one voucher: keep a note for the admin (credits are added by the payment, not here).
    if r.checkout_ref is distinct from left(p_ref, 120) then
      update pp_voucher_redemptions set double_refs = (double_refs || left(p_ref, 120))[1:10] where id = p_id;
    end if;
    return jsonb_build_object('ok', false, 'double', true);
  end if;
  if r.status not in ('held', 'released') then return jsonb_build_object('ok', false); end if;
  update pp_voucher_redemptions set status = 'used', used_at = now(), checkout_ref = left(p_ref, 120),
    double_refs = case when r.taken_ref is not null and r.taken_ref <> left(p_ref, 120) and r.taken_at > now() - interval '2 hours'
                       then (double_refs || r.taken_ref)[1:10] else double_refs end
  where id = p_id;
  if r.status = 'released' then update pp_vouchers set uses = uses + 1, updated_at = now() where id = r.voucher_id; end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.srv_discount_used(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.srv_discount_used(bigint, uuid, text) to service_role;

create or replace function public.admin_vouchers()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  perform pp__voucher_expire_holds(null);
  return coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object(
      'redeemed', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and r.status in ('credited', 'used')),
      'waiting', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and r.status = 'held'),
      'double_used', (select count(*) from pp_voucher_redemptions r where r.voucher_id = v.id and cardinality(r.double_refs) > 0))
      order by v.created_at desc)
    from pp_vouchers v), '[]');
end $$;
revoke execute on function public.admin_vouchers() from public, anon;
grant execute on function public.admin_vouchers() to authenticated;

-- ---------- 3 and 4. no fixed live address, and a token on the database's own calls ----------
-- The database's scheduled calls to its functions send a random token kept in Vault; status-check and plan-usage
-- answer an unsigned call only with it. Each database makes its own token, and the address comes from api_url.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'cc_cron_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cc_cron_token', 'CAIE Cracker scheduled calls');
  end if;
end $$;

create or replace function public.pp__call_function(p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare u text; tok text;
begin
  if p_name !~ '^[a-z-]{3,30}$' then return; end if;
  select value #>> '{}' into u from pp_settings where key = 'api_url';
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'cc_cron_token';
  if u ~ '^https://[a-z0-9]{20}\.supabase\.co$' and tok is not null and to_regnamespace('net') is not null then
    execute format($q$select net.http_post(url := %L, body := '{}'::jsonb, headers := %L::jsonb)$q$,
                   u || '/functions/v1/' || p_name, jsonb_build_object('Content-Type', 'application/json', 'x-cc-cron', tok)::text);
  end if;
end $$;
revoke execute on function public.pp__call_function(text) from public, anon, authenticated;

create or replace function public.pp__plan_nightly()
returns void language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Karachi')::date;
begin
  perform pp__plan_rollup(d - 1);
  perform pp__plan_rollup(d);
  delete from pp_plan_daily where day < d - 800;
  perform pp__call_function('plan-usage');
end $$;
revoke execute on function public.pp__plan_nightly() from public, anon, authenticated;

create or replace function public.pp__status_tick()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pp__call_function('status-check');
end $$;
revoke execute on function public.pp__status_tick() from public, anon, authenticated;

-- Lets status-check skip its outside calls when a scheduled round already ran in the last 8 minutes.
create or replace function public.srv_status_due()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from pp_status_checks where not live and checked_at > now() - interval '8 minutes')
$$;
revoke execute on function public.srv_status_due() from public, anon, authenticated;
grant execute on function public.srv_status_due() to service_role;

-- Security low item from release 8: an internal helper students could call.
revoke execute on function public.pp__open_subjects(uuid) from public, anon, authenticated;

-- the rupee order takes the voucher (see 2)
create or replace function public.srv_safepay_order(p_tracker text, p_user uuid, p_plan text, p_amount int default null)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare pl record; q jsonb; v_env text := coalesce(pp__setting('safepay_env') #>> '{}', 'sandbox');
begin
  if v_env <> 'production' and not exists (select 1 from pp_admins where user_id = p_user) then
    raise exception 'sandbox_admin_only';
  end if;
  select * into pl from pp_plans where id = p_plan and active and provider = 'safepay';
  if not found then raise exception 'no_plan'; end if;
  -- The price Safepay was asked for must be the price now (a held voucher may have run out in between).
  q := srv_safepay_quote(p_user, pl.id);
  if p_amount is not null and p_amount <> (q->>'amount_paisa')::int then raise exception 'price_changed'; end if;
  -- The voucher is taken by this order now, so it can't take money off a second order or a card checkout too.
  if nullif(q->>'voucher_redemption', '') is not null
     and not srv_discount_take((q->>'voucher_redemption')::bigint, p_user, 'safepay:' || p_tracker) then
    raise exception 'price_changed';
  end if;
  insert into pp_safepay_orders(tracker, user_id, plan_id, amount_paisa, currency, credits, env, list_paisa, voucher_redemption)
  values (p_tracker, p_user, pl.id, (q->>'amount_paisa')::int, pl.currency, pl.credits, case when v_env = 'production' then 'production' else 'sandbox' end,
          pl.price_cents, nullif(q->>'voucher_redemption', '')::bigint);
  return jsonb_build_object('ok', true, 'amount_paisa', (q->>'amount_paisa')::int);
end $function$;
revoke execute on function public.srv_safepay_order(text, uuid, text, int) from public, anon, authenticated;
grant execute on function public.srv_safepay_order(text, uuid, text, int) to service_role;
