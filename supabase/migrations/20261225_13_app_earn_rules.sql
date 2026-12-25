-- Applied as pp_app_earn_rules: earn rules for the Store page (amounts and caps only, no other settings).
create or replace function public.app_earn_rules()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'rules', (select value from pp_settings where key = 'earn_rules'),
    'streak', (select value from pp_settings where key = 'streak_rewards'),
    'monthly_cap', pp__setting_int('reward_monthly_cap', 8),
    'earned_this_month', coalesce((select sum(delta) from pp_credit_ledger where user_id = auth.uid() and kind = 'reward' and created_at >= date_trunc('month', now())), 0))
$$;
revoke all on function public.app_earn_rules() from public, anon;
grant execute on function public.app_earn_rules() to authenticated;
