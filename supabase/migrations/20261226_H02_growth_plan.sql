-- H02: the joint growth plan Sachal approved on 26 Dec (caiecracker-business/joint-growth-plan.md).
-- Sign-up credits stay at 3 until CAPTCHA and the throwaway-email block are on, as the plan says.

update public.pp_settings set value = '30', updated_at = now() where key = 'reward_monthly_cap';
update public.pp_settings set value = '300', updated_at = now() where key = 'reward_lifetime_cap';
update public.pp_settings set value = '{"7": 3, "30": 10, "100": 25}', updated_at = now() where key = 'streak_rewards';
update public.pp_settings set value = jsonb_build_object(
    'invite', jsonb_build_object('invitee', 5, 'inviter', 5, 'monthly_cap', 5, 'min_questions', 5),
    'duel_win', jsonb_build_object('amount', 1, 'daily_cap', 2),
    'daily_goal', jsonb_build_object('amount', 1, 'daily_cap', 1),
    'paper_complete', jsonb_build_object('amount', 2, 'daily_cap', 2),
    'leaderboard', jsonb_build_object('1', 10, '3', 5, '10', 2)),
  updated_at = now() where key = 'earn_rules';
update public.pp_settings set value = '1', updated_at = now() where key = 'banner_daily_cap';

insert into public.pp_mk_scheduled(key, value, apply_on, note)
select 'reward_monthly_cap', '15', date '2027-04-01', 'Growth plan: free cap drops to 15 from 1 April'
where not exists (select 1 from public.pp_mk_scheduled where key = 'reward_monthly_cap' and apply_on = date '2027-04-01');

insert into public.pp_mk_campaigns(name, kind, starts_on, ends_on, note, active)
select v.name, v.kind, v.s, v.e, v.note, v.active from (values
  ('Android app', 'app', date '2026-12-26', date '2027-12-31', 'APK download now; switch to Google Play in Settings when it is published.', true),
  ('Free launch', 'season', date '2027-02-01', date '2027-03-31', 'Two months free. Free cap 30 a month.', true),
  ('Founder offer', 'founder', date '2027-02-01', date '2027-04-30', 'Feb-Mar sign-ups who pay by 30 Apr get double credits in their first paid month.', true),
  ('Ambassador and school codes', 'codes', date '2027-02-01', date '2027-06-11', '15-credit vouchers, 8+ characters, one use per student.', true),
  ('Exam push', 'exam_push', date '2027-04-01', date '2027-04-26', 'Real countdown, timed papers. No new offers 27 Apr to 11 Jun.', true),
  ('Exam pass early bird', 'sale', date '2027-04-01', date '2027-04-15', 'Rs 2,490 until 15 Apr, Rs 2,990 from 16 Apr. Needs the exam pass plans in Payments first.', true),
  ('Results week', 'promo', date '2027-08-10', date '2027-08-16', 'Bonus credits, not percent off. Check Cambridge''s published results date first.', true)
) v(name, kind, s, e, note, active)
where not exists (select 1 from public.pp_mk_campaigns c where c.name = v.name);

insert into public.pp_mk_banners(campaign_id, name, title, body, cta_label, cta_kind, cta_target, placement, audience, devices, pages,
                                 starts_at, ends_at, frequency, priority, active)
select (select id from public.pp_mk_campaigns where name = v.camp), v.name, v.title, v.body, v.cta_label, v.cta_kind, v.cta_target,
       v.placement, v.audience, v.devices, v.pages, v.s, v.e, v.freq, v.prio, v.active
from (values
  ('Android app', 'Android app popup', 'Get the CAIE Cracker app', 'Practise from your home screen, with no browser in the way.', 'Download for Android', 'app', null::text,
   'popup', 'all', '{android}'::text[], '{landing,home}'::text[], timestamptz '2026-12-26 00:00+05', timestamptz '2027-12-31 23:59+05', 'weekly', 10, true),
  ('Free launch', 'Launch bar', 'CAIE Cracker is free until 31 March', 'Practise every subject free during launch.', null, 'none', null,
   'top_bar', 'all', '{android,ios,desktop}', '{landing,home}', timestamptz '2027-02-01 00:00+05', timestamptz '2027-03-31 23:59+05', 'daily', 5, true),
  ('Founder offer', 'Founder offer card', 'Founder offer: double credits', 'Join by 31 March and buy by 30 April to get double credits in your first paid month.', 'See plans', 'store', null,
   'home_card', 'free', '{android,ios,desktop}', '{home,store}', timestamptz '2027-02-01 00:00+05', timestamptz '2027-04-30 23:59+05', 'daily', 4, true),
  ('Exam push', 'Exam push card', 'Exams are close', 'Do one timed paper today and check it against the mark scheme.', 'Practise now', 'page', '#/practice',
   'home_card', 'signed_in', '{android,ios,desktop}', '{home}', timestamptz '2027-04-01 00:00+05', timestamptz '2027-04-26 23:59+05', 'daily', 6, true),
  ('Exam pass early bird', 'Early bird popup', 'Exam pass early bird: Rs 2,490', 'Rs 2,990 from 16 April.', 'See the exam pass', 'store', null,
   'popup', 'free', '{android,ios,desktop}', '{home,store}', timestamptz '2027-04-01 00:00+05', timestamptz '2027-04-15 23:59+05', 'daily', 8, false),
  ('Results week', 'Results week popup', 'Results week bonus', 'Bonus credits for everyone planning their next series.', 'Practise now', 'page', '#/practice',
   'popup', 'signed_in', '{android,ios,desktop}', '{home}', timestamptz '2027-08-10 00:00+05', timestamptz '2027-08-16 23:59+05', 'daily', 3, false)
) v(camp, name, title, body, cta_label, cta_kind, cta_target, placement, audience, devices, pages, s, e, freq, prio, active)
where not exists (select 1 from public.pp_mk_banners b where b.name = v.name);
