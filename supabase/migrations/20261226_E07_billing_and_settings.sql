-- Group E, part 7: honest billing (G10) and this group's Admin settings.
-- Rupee prices: the dollar-to-rupee rate (migration 18) becomes readable by the app so the Store can show
-- "about Rs ..." next to dollar prices for students in Pakistan. Rupee plans themselves are Safepay plans.
-- Renewal reminder: shown in the app a few days before a Stripe plan renews (pp_subscriptions.current_period_end,
-- already sent to the app inside app_me). No email, no new call: the app works it out from what it has.
-- One-tap cancel: the billing edge function opens Stripe's customer portal straight on the cancel page.

insert into pp_settings(key, value, is_public) values ('renewal_reminder_days', '3'::jsonb, true)
on conflict (key) do update set is_public = true;
update pp_settings set is_public = true where key = 'usd_pkr_rate';

-- Settings this group owns, edited in Admin > Schools and drills (kept out of admin_set_setting so other
-- groups' changes to that list don't collide with these).
create or replace function public.admin_schools_settings()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'teacher_class_limits', coalesce(pp__setting('teacher_class_limits'), '{"base": 2, "plans": {}}'::jsonb),
    'class_member_cap', coalesce(pp__setting('class_member_cap'), '300'::jsonb),
    'teacher_alloc_max', coalesce(pp__setting('teacher_alloc_max'), '100'::jsonb),
    'renewal_reminder_days', coalesce(pp__setting('renewal_reminder_days'), '3'::jsonb),
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind) order by sort, id), '[]')
              from pp_plans where kind = 'subscription'));
end $$;
grant execute on function public.admin_schools_settings() to authenticated;

create or replace function public.admin_schools_set_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); t text := jsonb_typeof(p_value); k text; v jsonb;
begin
  case p_key
    when 'teacher_class_limits' then
      if t <> 'object' or jsonb_typeof(p_value->'base') <> 'number' or (p_value->>'base')::numeric not between 0 and 200 then
        raise exception 'Base classes must be 0 to 200';
      end if;
      if p_value ? 'plans' then
        if jsonb_typeof(p_value->'plans') <> 'object' then raise exception 'plans must be like {"teacher-monthly": 10}'; end if;
        for k, v in select * from jsonb_each(p_value->'plans') loop
          if k !~ '^[a-z0-9_-]{2,40}$' or jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 0 and 200 then
            raise exception 'Each plan needs 0 to 200 classes';
          end if;
        end loop;
      end if;
      p_value := jsonb_build_object('base', (p_value->>'base')::int, 'plans', coalesce(p_value->'plans', '{}'::jsonb));
    when 'class_member_cap', 'teacher_alloc_max' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 1 and 1000 then raise exception 'Use 1 to 1000'; end if;
    when 'renewal_reminder_days' then
      if t <> 'number' or (p_value #>> '{}')::numeric not between 0 and 14 then raise exception 'Use 0 (off) to 14 days'; end if;
    else raise exception 'Unknown setting %', p_key;
  end case;
  insert into pp_settings(key, value, is_public, updated_at, updated_by)
  values (p_key, p_value, p_key = 'renewal_reminder_days', now(), uid)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = uid;
  return admin_schools_settings();
end $$;
grant execute on function public.admin_schools_set_setting(text, jsonb) to authenticated;

-- Supabase gives anon execute on new functions by default. This group's app_ and admin_ functions are for
-- signed-in users only, so anon loses execute on all of them (each also checks auth.uid() or admin itself).
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any (array[
      'app_teacher_apply', 'app_teacher_add_doc', 'app_teacher_me', 'app_teacher_request_moderation',
      'app_class_create', 'app_class_update', 'app_class_code', 'app_class_codes_bulk', 'app_class_revoke_code',
      'app_teacher_classes', 'app_class_members', 'app_class_remove', 'app_class_join', 'app_my_classes', 'app_class_leave',
      'app_teacher_fund_pool', 'app_teacher_allocate', 'app_teacher_pool_history',
      'app_redeem_voucher', 'app_my_discount', 'app_drills', 'app_drill', 'app_drill_attempt', 'app_drill_focus',
      'admin_teachers', 'admin_teacher_decide', 'admin_teacher_docs_deleted', 'admin_teacher_leftover_docs',
      'admin_teacher_set_limit', 'admin_moderators', 'admin_moderator_decide', 'admin_teacher_classes',
      'admin_teacher_pool_grant', 'admin_teacher_pool_history', 'admin_vouchers', 'admin_voucher_save',
      'admin_voucher_redemptions', 'admin_drills', 'admin_drill_save', 'admin_drill_delete',
      'admin_schools_settings', 'admin_schools_set_setting'])
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
