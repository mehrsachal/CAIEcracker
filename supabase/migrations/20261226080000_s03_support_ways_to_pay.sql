-- Support: the help page on paying says what the Store doesn't take (AI test, 26 Dec 2026). An admin's own edit is kept.
update public.pp_support_articles set updated_at = now(), body = replace(body, 'and everyone else pays by card through Stripe.', 'and everyone else pays by card through Stripe. The Store doesn''t take cash, Bitcoin or other cryptocurrency.')
where slug = 'buy' and body like '%and everyone else pays by card through Stripe.%' and body not like '%cryptocurrency%';
