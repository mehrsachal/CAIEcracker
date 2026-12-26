-- X02: the "Cambridge permission received" switch (goes live with the redesign, after the security check).
-- One switch for everything that waits on Cambridge's written permission (coordinator, 26 Dec, from Sachal's "Assume
-- Cambridge letter arrived"): the packages' "questions a day" and "study aids" lines, the "Practise more each day"
-- pitch, and keyword bingo and hints. Off: students see none of it; admins preview all of it. On: all at once.
-- The paid daily limit itself is unchanged (scan_limit_paid). Not public: students only see what it switches.
insert into public.pp_settings(key, value, is_public) values ('cambridge_permission', '{"on": false, "date": null, "note": ""}', false)
on conflict (key) do nothing;

create or replace function public.pp__cambridge_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value ->> 'on')::boolean from pp_settings where key = 'cambridge_permission'), false)
$$;
revoke execute on function public.pp__cambridge_on() from public, anon, authenticated;

-- Study aids reach students only with the permission; admins see them as soon as they are switched on, to check them.
create or replace function public.pp__study_aids_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from pp_settings where key = 'study_aids_enabled'), false)
     and (pp__cambridge_on() or pp_is_admin(auth.uid()))
$$;
revoke execute on function public.pp__study_aids_on() from public, anon, authenticated;

create or replace function public.admin_set_cambridge(p_on boolean, p_date date default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform pp__require_admin();
  if p_on and p_date is null then raise exception 'Add the date on Cambridge''s letter.'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  v := jsonb_build_object('on', coalesce(p_on, false), 'date', p_date, 'note', coalesce(p_note, ''), 'changed_at', now(), 'changed_by', auth.uid());
  insert into pp_settings(key, value, is_public, updated_at, updated_by) values ('cambridge_permission', v, false, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  -- Turning it on switches the study aids on with it, so everything changes at once.
  if p_on then
    insert into pp_settings(key, value, is_public, updated_at, updated_by) values ('study_aids_enabled', 'true', true, now(), auth.uid())
    on conflict (key) do update set value = 'true', updated_at = now(), updated_by = auth.uid();
  end if;
  return v;
end $$;
revoke execute on function public.admin_set_cambridge(boolean, date, text) from public, anon;
grant execute on function public.admin_set_cambridge(boolean, date, text) to authenticated;

create or replace function public.admin_cambridge() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select value from pp_settings where key = 'cambridge_permission'), '{"on": false}'::jsonb)
    || jsonb_build_object('aids', coalesce((select value = 'true'::jsonb from pp_settings where key = 'study_aids_enabled'), false));
end $$;
revoke execute on function public.admin_cambridge() from public, anon;
grant execute on function public.admin_cambridge() to authenticated;

-- What paid plans add, for the Store and upgrade banners. show is true once the permission is on, or for an admin
-- previewing (preview tells the app to label it as a preview).
create or replace function public.app_perks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); on_ boolean := pp__cambridge_on(); adm boolean;
begin
  if uid is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  adm := pp_is_admin(uid);
  if not (on_ or adm) then return jsonb_build_object('show', false); end if;
  return jsonb_build_object('show', true, 'preview', not on_,
    'free_limit', pp__setting_int('scan_limit_free', 100), 'paid_limit', pp__setting_int('scan_limit_paid', 300),
    'aids', coalesce((select value = 'true'::jsonb from pp_settings where key = 'study_aids_enabled'), false) or not on_);
end $$;
revoke execute on function public.app_perks() from public, anon;
grant execute on function public.app_perks() to authenticated;

-- Upgrade pitch: "Practise more each day" only with the permission (or for an admin's preview); every pitch carries
-- the perks so the banner can list them.
create or replace function public.app_upgrade_pitch(p_feature text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); b pp_mk_banners; paid boolean;
begin
  if uid is null or p_feature not in ('photo_answers', 'ai_checks', 'daily_limit', 'good_result', 'last_credit') then return null; end if;
  if pp__is_minor(uid) then return jsonb_build_object('minor', true, 'feature', p_feature); end if;
  if p_feature = 'daily_limit' and not (pp__cambridge_on() or pp_is_admin(uid)) then return null; end if;
  paid := exists (select 1 from pp_subscriptions where user_id = uid and status in ('active', 'trialing') and current_period_end > now());
  if paid and p_feature in ('good_result', 'last_credit') then return null; end if;
  select * into b from pp_mk_banners where placement = 'upgrade' and feature = p_feature and active and now() between starts_at and ends_at
    and (audience = 'all' or audience = 'signed_in' or (audience = 'free' and not paid) or (audience = 'paid' and paid))
  order by priority desc, id limit 1;
  if b.id is null then return null; end if;
  return jsonb_build_object('banner_id', b.id, 'feature', p_feature, 'title', b.title, 'body', b.body, 'cta_label', b.cta_label,
    'frequency', b.frequency, 'perks', app_perks(),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'credits', credits, 'price_cents', price_cents,
                                                           'currency', currency, 'price_pkr', price_pkr, 'photo_answers', photo_answers) order by sort, id)
                       from pp_plans where active and (p_feature <> 'photo_answers' or photo_answers > 0)), '[]'::jsonb));
end $$;
revoke execute on function public.app_upgrade_pitch(text) from public, anon;
grant execute on function public.app_upgrade_pitch(text) to authenticated;

-- Making aids (by the server or an admin) follows the aids switch alone, so they can be checked before the permission.
create or replace function public.pp__aids_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select value = 'true'::jsonb from pp_settings where key = 'study_aids_enabled'), false) then
    raise exception 'Keyword bingo and hints are switched off in Admin > Access. Turn them on there before generating.'
      using errcode = '42501';
  end if;
  return new;
end $$;
