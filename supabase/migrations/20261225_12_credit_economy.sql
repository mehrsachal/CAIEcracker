-- Credits as the app's one currency: earn rules with caps, invites, and an admin ledger.
-- Every grant goes through pp__credit (idempotent per user, kind and reference), so nothing can be
-- granted twice or from the browser.

-- Earn rules, all editable in Admin. Streak rewards keep their own setting (streak_rewards).
insert into pp_settings(key, value) values
  ('earn_rules', '{
     "daily_goal":     {"amount": 1, "daily_cap": 1},
     "paper_complete": {"amount": 1, "daily_cap": 1},
     "invite":         {"inviter": 3, "invitee": 2, "monthly_cap": 5, "min_questions": 5},
     "duel_win":       {"amount": 1, "daily_cap": 3},
     "leaderboard":    {"1": 5, "3": 3, "10": 1}
   }'::jsonb),
  ('reward_lifetime_cap', '150'::jsonb)
on conflict (key) do nothing;

create or replace function public.pp__rule(p_path text[])
returns jsonb language sql stable security definer set search_path = public as $$
  select (select value from pp_settings where key = 'earn_rules') #> p_path
$$;

-- Free credits, limited per month and per lifetime. Returns how many were given.
create or replace function public.pp__grant_reward(p_user uuid, p_ref text, p_amount int, p_note text)
returns int language plpgsql security definer set search_path = public as $$
declare
  cap int := pp__setting_int('reward_monthly_cap', 8);
  life int := pp__setting_int('reward_lifetime_cap', 150);
  used int; used_life int; give int;
begin
  if p_user is null or coalesce(p_amount, 0) <= 0 then return 0; end if;
  select coalesce(sum(delta) filter (where created_at >= date_trunc('month', now())), 0), coalesce(sum(delta), 0)
    into used, used_life
  from pp_credit_ledger where user_id = p_user and kind = 'reward';
  give := least(p_amount, cap - used, life - used_life);
  if give <= 0 then return 0; end if;
  if pp__credit(p_user, give, 'reward', p_ref, p_note) is null then return 0; end if;
  return give;
end $$;

-- A reward from a rule with a daily cap (counted in the user's own day by reference prefix).
create or replace function public.pp__grant_rule(p_user uuid, p_rule text, p_ref text, p_note text)
returns int language plpgsql security definer set search_path = public as $$
declare amt int := coalesce((pp__rule(array[p_rule, 'amount']) #>> '{}')::int, 0);
        cap int := coalesce((pp__rule(array[p_rule, 'daily_cap']) #>> '{}')::int, 0);
        today int;
begin
  if amt <= 0 or cap <= 0 then return 0; end if;
  select count(*) into today from pp_credit_ledger
  where user_id = p_user and kind = 'reward' and source_ref like p_rule || ':%' and created_at >= now() - interval '24 hours';
  if today >= cap then return 0; end if;
  return pp__grant_reward(p_user, p_rule || ':' || p_ref, amt, p_note);
end $$;

-- ---------- invites ----------
alter table public.pp_profiles add column if not exists invite_code text;
create unique index if not exists pp_profiles_invite_code_uq on public.pp_profiles(invite_code) where invite_code is not null;

create table if not exists public.pp_invites (
  invitee uuid primary key references auth.users on delete cascade,
  inviter uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (invitee <> inviter)
);
create index if not exists pp_invites_inviter on public.pp_invites(inviter, created_at desc);
alter table public.pp_invites enable row level security;
revoke all on public.pp_invites from anon, authenticated;

create or replace function public.app_my_invite()
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); code text;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select invite_code into code from pp_profiles where user_id = uid;
  while code is null loop
    code := upper(substr(translate(md5(random()::text || clock_timestamp()::text), '01', ''), 1, 7));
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

-- Called once after a new account signs in with a saved invite code. Only accounts created in the
-- last 7 days can claim, and only once.
create or replace function public.app_claim_invite(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); inv uuid; made timestamptz;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select created_at into made from auth.users where id = uid;
  if made < now() - interval '7 days' then return jsonb_build_object('ok', false, 'reason', 'too_late'); end if;
  select user_id into inv from pp_profiles where invite_code = upper(trim(p_code));
  if inv is null or inv = uid then return jsonb_build_object('ok', false, 'reason', 'bad_code'); end if;
  insert into pp_invites(invitee, inviter) values (uid, inv) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- After each finished session: daily goal, finished paper, and invite rewards once the invited
-- friend has confirmed their email and answered enough questions.
create or replace function public.pp__after_session()
returns trigger language plpgsql security definer set search_path = public as $$
declare goal int; xp_today int; inv record; qs int; per_month int; got int;
begin
  if new.finished_at is null then return new; end if;

  select daily_goal_xp into goal from pp_profiles where user_id = new.user_id;
  select coalesce(sum(xp_earned), 0) into xp_today from pp_sessions where user_id = new.user_id and local_date = new.local_date;
  if goal > 0 and xp_today >= goal then
    perform pp__grant_rule(new.user_id, 'daily_goal', new.local_date::text, 'Daily goal reached');
  end if;
  if new.mode = 'paper' then
    perform pp__grant_rule(new.user_id, 'paper_complete', new.id::text, 'Finished a full paper');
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
  -- rewards must never stop a session from saving
  return new;
end $$;
drop trigger if exists pp_sessions_rewards on public.pp_sessions;
-- runs at commit, after the session's answers are saved
create constraint trigger pp_sessions_rewards after insert on public.pp_sessions deferrable initially deferred for each row execute function public.pp__after_session();

-- ---------- admin ----------
create or replace function public.admin_set_earn_rules(p_rules jsonb, p_monthly int, p_lifetime int, p_signup int, p_streak jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k text; v jsonb;
begin
  if not pp_is_admin(auth.uid()) then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rules) <> 'object' then raise exception 'rules must be an object'; end if;
  for k, v in select * from jsonb_each(p_rules) loop
    if k not in ('daily_goal','paper_complete','invite','duel_win','leaderboard') then raise exception 'Unknown rule %', k; end if;
    if jsonb_typeof(v) <> 'object' then raise exception 'Rule % must be an object', k; end if;
    if exists (select 1 from jsonb_each(v) e where jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}')::numeric not between 0 and 1000) then
      raise exception 'Rule % values must be numbers from 0 to 1000', k;
    end if;
  end loop;
  if p_monthly not between 0 and 10000 or p_lifetime not between 0 and 100000 or p_signup not between 0 and 1000 then
    raise exception 'Caps must be 0 to 10000 a month, 0 to 100000 in total, and sign-up credits 0 to 1000';
  end if;
  if jsonb_typeof(p_streak) <> 'object' or exists (select 1 from jsonb_each(p_streak) e where e.key !~ '^\d{1,4}$' or jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}')::numeric not between 0 and 1000) then
    raise exception 'Streak rewards must look like {"7": 2, "30": 5}';
  end if;
  insert into pp_settings(key, value) values
    ('earn_rules', p_rules), ('reward_monthly_cap', to_jsonb(p_monthly)), ('reward_lifetime_cap', to_jsonb(p_lifetime)),
    ('signup_credits', to_jsonb(p_signup)), ('streak_rewards', p_streak)
  on conflict (key) do update set value = excluded.value;
  return admin_earn_rules();
end $$;

create or replace function public.admin_earn_rules()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not pp_is_admin(auth.uid()) then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'rules', (select value from pp_settings where key = 'earn_rules'),
    'streak', (select value from pp_settings where key = 'streak_rewards'),
    'monthly_cap', pp__setting_int('reward_monthly_cap', 8),
    'lifetime_cap', pp__setting_int('reward_lifetime_cap', 150),
    'signup', pp__setting_int('signup_credits', 3));
end $$;

-- Every credit movement, newest first, with totals by type for the period.
create or replace function public.admin_credit_ledger(p_days int default 30, p_limit int default 100)
returns jsonb language plpgsql security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => least(greatest(p_days, 1), 365));
begin
  if not pp_is_admin(auth.uid()) then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'totals', (select coalesce(jsonb_object_agg(t, n), '{}') from (
      select case when kind = 'reward' then 'earned' when kind in ('purchase','subscription') then 'bought'
                  when kind = 'admin' then 'granted' when kind = 'signup' then 'signup'
                  when kind = 'ai_check' then 'spent' when kind = 'refund' then 'refunded' else kind end t, sum(delta) n
      from pp_credit_ledger where created_at >= since group by 1) x),
    'by_rule', (select coalesce(jsonb_object_agg(r, n), '{}') from (
      select split_part(source_ref, ':', 1) r, sum(delta) n from pp_credit_ledger
      where kind = 'reward' and created_at >= since group by 1) x),
    'outstanding', (select coalesce(sum(balance), 0) from pp_wallets),
    'rows', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
      select l.id, l.created_at, l.delta, l.kind, split_part(l.source_ref, ':', 1) as rule, l.note, l.balance_after,
             coalesce(p.display_name, u.email) as who
      from pp_credit_ledger l left join pp_profiles p on p.user_id = l.user_id left join auth.users u on u.id = l.user_id
      where l.created_at >= since order by l.created_at desc limit least(greatest(p_limit, 1), 500)) x));
end $$;

revoke all on function public.pp__rule(text[]), public.pp__grant_rule(uuid, text, text, text), public.pp__after_session() from public, anon, authenticated;
revoke all on function public.app_my_invite(), public.app_claim_invite(text), public.admin_set_earn_rules(jsonb, int, int, int, jsonb),
  public.admin_earn_rules(), public.admin_credit_ledger(int, int) from public, anon;
grant execute on function public.app_my_invite(), public.app_claim_invite(text), public.admin_set_earn_rules(jsonb, int, int, int, jsonb),
  public.admin_earn_rules(), public.admin_credit_ledger(int, int) to authenticated;
