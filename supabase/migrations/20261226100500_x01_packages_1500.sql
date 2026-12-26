-- X01: packages around Rs 1,500 Monthly (Sachal, 26 Dec: "Go for 1500 plan price calculation, discuss with cost planner
-- agent for best settings and implement"; values from caiecracker-business/packages.md). Card checkout builds its price
-- from price_cents, so no Stripe price objects are needed. The paid daily question limit stays as it is for now.
-- An offer window turns a package on (on_from..on_until) or off (off_from..off_until) by itself, checked every 10 minutes.

alter table public.pp_plans add column if not exists on_from timestamptz;
alter table public.pp_plans add column if not exists on_until timestamptz;
alter table public.pp_plans add column if not exists off_from timestamptz;
alter table public.pp_plans add column if not exists off_until timestamptz;

create or replace function public.pp__plan_windows() returns void
language sql security definer set search_path = public as $$
  update pp_plans set active = w.want, updated_at = now()
  from (select id, case
          when on_from is not null or on_until is not null then now() >= coalesce(on_from, '-infinity') and now() < coalesce(on_until, 'infinity')
          else not (now() >= coalesce(off_from, 'infinity') and now() < coalesce(off_until, 'infinity')) end want
        from pp_plans where on_from is not null or on_until is not null or off_from is not null or off_until is not null) w
  where pp_plans.id = w.id and pp_plans.active is distinct from w.want
$$;
revoke execute on function public.pp__plan_windows() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-plan-windows', '*/10 * * * *', 'select public.pp__plan_windows()');
  end if;
end $$;

update public.pp_plans set name = 'Starter pack', description = '5 picture answers. Credits never run out.',
  credits = 15, price_cents = 299, price_pkr = 49000, photo_answers = 5, currency = 'usd', active = true where id = 'starter';
update public.pp_plans set name = 'Monthly plan', description = '30 picture answers a month.',
  credits = 60, price_cents = 799, price_pkr = 150000, photo_answers = 30, currency = 'usd', active = true where id = 'monthly';
-- Pakistan time: the offer runs from 1 April 00:00 to the end of 15 April.
update public.pp_plans set name = 'Exam pack', description = '75 picture answers. Pay once for the whole exam season.',
  credits = 150, price_cents = 1599, price_pkr = 299000, photo_answers = 75, currency = 'usd',
  off_from = '2027-04-01 00:00+05', off_until = '2027-04-16 00:00+05' where id = 'exam-pack';
insert into public.pp_plans (id, kind, name, description, credits, price_cents, price_pkr, currency, provider, photo_answers, sort, active, on_from, on_until)
values ('exam-pack-early', 'pack', 'Exam pack, early price', '75 picture answers. Rs 2,990 ($15.99) from 16 April.', 150, 1349, 249000, 'usd', 'stripe', 75,
  coalesce((select sort from public.pp_plans where id = 'exam-pack'), 2), false, '2027-04-01 00:00+05', '2027-04-16 00:00+05')
on conflict (id) do update set name = excluded.name, description = excluded.description, credits = excluded.credits, price_cents = excluded.price_cents,
  price_pkr = excluded.price_pkr, photo_answers = excluded.photo_answers, on_from = excluded.on_from, on_until = excluded.on_until;
-- The Demo package is kept for testing but hidden from students (admins still see it).
update public.pp_plans set active = false where id = 'demo-pack';
select public.pp__plan_windows();

