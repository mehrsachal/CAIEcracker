-- Group E, part 3: teacher credit pool and allocation (F4).
-- A teacher's pool is filled by an admin grant, or by the teacher moving credits they bought into it.
-- Allocation moves pool credits to students in the teacher's own classes. Every student credit goes
-- through pp__credit (kind 'teacher', ref alloc:<teacher>:<request>:<student>), so a retried request
-- never pays twice. The pool has its own ledger with the same idempotency rule.

-- Add this group's ledger kinds to whatever the current list is (merge-safe with other groups).
do $$
declare def text; vals text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
  where conrelid = 'public.pp_credit_ledger'::regclass and conname = 'pp_credit_ledger_kind_check';
  vals := array(select distinct v from unnest(
    coalesce(array(select m[1] from regexp_matches(coalesce(def, ''), '''([a-z_]+)''', 'g') m), '{}')
    || array['signup', 'purchase', 'subscription', 'admin', 'reward', 'ai_check', 'refund', 'reversal', 'teacher', 'teacher_pool', 'voucher']) v);
  alter table public.pp_credit_ledger drop constraint if exists pp_credit_ledger_kind_check;
  execute format('alter table public.pp_credit_ledger add constraint pp_credit_ledger_kind_check check (kind = any (%L::text[]))', vals);
end $$;

create table if not exists public.pp_teacher_pool_ledger (
  id bigint generated always as identity primary key,
  teacher_id uuid not null references auth.users on delete cascade,
  delta int not null,
  kind text not null check (kind in ('grant', 'fund', 'allocate')),
  ref text not null,
  note text,
  actor uuid,
  students int,
  class_id bigint,
  balance_after int,
  created_at timestamptz not null default now(),
  unique (teacher_id, kind, ref)
);
create index if not exists pp_teacher_pool_ledger_t on public.pp_teacher_pool_ledger(teacher_id, created_at desc);
alter table public.pp_teacher_pool_ledger enable row level security;
revoke all on public.pp_teacher_pool_ledger from anon, authenticated;

insert into pp_settings(key, value) values ('teacher_alloc_max', '100'::jsonb) on conflict (key) do nothing;

-- The one place a pool changes. Returns the new balance, or null if this ref was already applied.
create or replace function public.pp__pool(p_teacher uuid, p_delta int, p_kind text, p_ref text, p_note text default null,
                                           p_actor uuid default null, p_students int default null, p_class bigint default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_bal int;
begin
  select pool_balance into v_bal from pp_teachers where user_id = p_teacher for update;
  if not found then raise exception 'No such teacher'; end if;
  if v_bal + p_delta < 0 then raise exception 'Your class credit pool has % credits.', v_bal using errcode = 'P0001'; end if;
  insert into pp_teacher_pool_ledger(teacher_id, delta, kind, ref, note, actor, students, class_id)
  values (p_teacher, p_delta, p_kind, p_ref, left(p_note, 200), p_actor, p_students, p_class)
  on conflict (teacher_id, kind, ref) do nothing returning id into v_id;
  if v_id is null then return null; end if;
  update pp_teachers set pool_balance = pool_balance + p_delta, updated_at = now() where user_id = p_teacher returning pool_balance into v_bal;
  update pp_teacher_pool_ledger set balance_after = v_bal where id = v_id;
  return v_bal;
end $$;
revoke execute on function public.pp__pool(uuid, int, text, text, text, uuid, int, bigint) from public, anon, authenticated;

-- Admin: add to (or take from) a teacher's pool.
create or replace function public.admin_teacher_pool_grant(p_user uuid, p_amount int, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); bal int;
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000 then raise exception 'Amount must be between -100000 and 100000, not 0'; end if;
  bal := pp__pool(p_user, p_amount, 'grant', 'admin:' || gen_random_uuid(), coalesce(nullif(btrim(p_note), ''), 'Added by CAIE Cracker'), uid);
  return jsonb_build_object('pool', bal);
end $$;
grant execute on function public.admin_teacher_pool_grant(uuid, int, text) to authenticated;

-- Teacher: move own credits into the pool. p_request is a uuid from the app so a retry is not counted twice.
create or replace function public.app_teacher_fund_pool(p_amount int, p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); bal int; pool int; movable int;
begin
  if not pp__teacher_ok(uid) then raise exception 'Only approved teachers have a class pool.' using errcode = '42501'; end if;
  if coalesce(p_amount, 0) not between 1 and 100000 or p_request is null then raise exception 'Pick how many credits to move.'; end if;
  -- Only bought credits can go into the pool (free and earned credits stay personal), so the pool can't be
  -- used to pass free credits around.
  if exists (select 1 from pp_teacher_pool_ledger where teacher_id = uid and kind = 'fund' and ref = p_request::text) then
    return jsonb_build_object('duplicate', true, 'pool', (select pool_balance from pp_teachers where user_id = uid),
                              'credits', (select balance from pp_wallets where user_id = uid));
  end if;
  movable := coalesce((select lifetime_purchased from pp_wallets where user_id = uid), 0)
           - coalesce((select sum(delta) from pp_teacher_pool_ledger where teacher_id = uid and kind = 'fund'), 0);
  if p_amount > movable then
    raise exception 'Only credits you bought can go into your class pool. You can move % more.', greatest(movable, 0) using errcode = 'P0001';
  end if;
  begin
    bal := pp__credit(uid, -p_amount, 'teacher_pool', 'fund:' || p_request, 'Moved to your class pool');
  exception when sqlstate 'P0001' then
    raise exception 'You don''t have that many credits.' using errcode = 'P0001';
  end;
  if bal is null then  -- already done
    return jsonb_build_object('duplicate', true, 'pool', (select pool_balance from pp_teachers where user_id = uid),
                              'credits', (select balance from pp_wallets where user_id = uid));
  end if;
  pool := pp__pool(uid, p_amount, 'fund', p_request::text, 'From your own credits', uid);
  return jsonb_build_object('pool', pool, 'credits', bal);
end $$;
grant execute on function public.app_teacher_fund_pool(int, uuid) to authenticated;

-- Teacher: give p_each credits to each chosen student (p_users null = the whole class) from the pool.
create or replace function public.app_teacher_allocate(p_class bigint, p_users uuid[], p_each int, p_note text, p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c pp_classes := pp__my_class(p_class); targets uuid[]; n int; total int; pool int; s uuid;
        cap int := pp__setting_int('teacher_alloc_max', 100);
        note text := left(coalesce(nullif(btrim(p_note), ''), 'From your teacher, ' || c.name), 200);
begin
  if p_request is null then raise exception 'Missing request id'; end if;
  if coalesce(p_each, 0) not between 1 and cap then raise exception 'Give 1 to % credits to each student.', cap; end if;
  if exists (select 1 from pp_teacher_pool_ledger where teacher_id = c.teacher_id and kind = 'allocate' and ref = p_request::text) then
    return jsonb_build_object('duplicate', true, 'pool', (select pool_balance from pp_teachers where user_id = c.teacher_id));
  end if;
  targets := array(select m.user_id from pp_class_members m where m.class_id = p_class
                   and (p_users is null or m.user_id = any(p_users)) and m.user_id <> c.teacher_id);
  n := coalesce(cardinality(targets), 0);
  if n = 0 then raise exception 'Pick at least one student in this class.' using errcode = 'P0001'; end if;
  total := n * p_each;
  -- Takes from the pool first (locks the teacher row and fails if the pool is too small).
  pool := pp__pool(c.teacher_id, -total, 'allocate', p_request::text, note, c.teacher_id, n, p_class);
  foreach s in array targets loop
    perform pp__credit(s, p_each, 'teacher', 'alloc:' || c.teacher_id || ':' || p_request || ':' || s, note, c.teacher_id);
  end loop;
  return jsonb_build_object('students', n, 'each', p_each, 'total', total, 'pool', pool);
end $$;
grant execute on function public.app_teacher_allocate(bigint, uuid[], int, text, uuid) to authenticated;

create or replace function public.app_teacher_pool_history(p_limit int default 30)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if not exists (select 1 from pp_teachers where user_id = uid) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('delta', l.delta, 'kind', l.kind, 'note', l.note, 'students', l.students,
      'class', (select name from pp_classes where id = l.class_id), 'balance_after', l.balance_after, 'created_at', l.created_at) order by l.created_at desc)
    from (select * from pp_teacher_pool_ledger where teacher_id = uid order by created_at desc limit least(greatest(p_limit, 1), 100)) l), '[]');
end $$;
grant execute on function public.app_teacher_pool_history(int) to authenticated;

create or replace function public.admin_teacher_pool_history(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('delta', l.delta, 'kind', l.kind, 'note', l.note, 'students', l.students,
      'balance_after', l.balance_after, 'created_at', l.created_at) order by l.created_at desc)
    from (select * from pp_teacher_pool_ledger where teacher_id = p_user order by created_at desc limit 100) l), '[]');
end $$;
grant execute on function public.admin_teacher_pool_history(uuid) to authenticated;
