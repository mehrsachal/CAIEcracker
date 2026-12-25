-- B03 Social core: admin moderation (schools queue, reports), school CSV import, and nightly clean-up.

-- Queue: student-added schools not yet reviewed (with likely duplicates), and open reports.
create or replace function public.admin_social_queue() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return jsonb_build_object(
    'schools', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'city', s.city, 'country', s.country, 'created_at', s.created_at,
          'added_by', (select coalesce(p.username, p.display_name) from pp_profiles p where p.user_id = s.added_by),
          'students', (select count(*) from pp_profiles p where p.school_id = s.id),
          'similar', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'city', o.city, 'source', o.source)), '[]'::jsonb)
                      from (select o.* from pp_schools o
                            where o.country = s.country and o.id <> s.id and not o.hidden and o.merged_into is null
                              and extensions.similarity(lower(o.name), lower(s.name)) > 0.45
                            order by extensions.similarity(lower(o.name), lower(s.name)) desc limit 3) o))
        order by s.created_at)
      from (select * from pp_schools where source = 'student' and reviewed_at is null and not hidden and merged_into is null
            order by created_at limit 100) s), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'context', r.context, 'created_at', r.created_at,
          'reporter', (select coalesce(p.username, p.display_name) from pp_profiles p where p.user_id = r.reporter),
          'target_user', r.target_user,
          'target', case when r.target_user is not null then
              (select jsonb_build_object('username', p.username, 'name', p.display_name, 'city', p.city, 'discord', p.discord_username)
               from pp_profiles p where p.user_id = r.target_user)
            else (select jsonb_build_object('school_id', s.id, 'name', s.name, 'city', s.city) from pp_schools s where s.id = r.target_school) end,
          'reports_on_target', (select count(*) from pp_reports r2 where r2.status = 'open'
                                and coalesce(r2.target_user::text, r2.target_school::text) = coalesce(r.target_user::text, r.target_school::text)))
        order by r.created_at)
      from (select * from pp_reports where status = 'open' order by created_at limit 100) r), '[]'::jsonb),
    'counts', jsonb_build_object(
      'schools', (select count(*) from pp_schools where not hidden and merged_into is null),
      'by_country', (select coalesce(jsonb_object_agg(country, n), '{}'::jsonb) from (select country, count(*) n from pp_schools where not hidden and merged_into is null group by country) x),
      'student_added', (select count(*) from pp_schools where source = 'student'),
      'open_reports', (select count(*) from pp_reports where status = 'open')));
end $$;

-- approve | rename | merge (into p_target) | hide
create or replace function public.admin_school_action(p_school bigint, p_action text, p_target bigint default null,
                                                      p_name text default null, p_city text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); s pp_schools; t pp_schools;
begin
  select * into s from pp_schools where id = p_school for update;
  if not found then raise exception 'No such school'; end if;
  case p_action
    when 'approve' then update pp_schools set reviewed_at = now() where id = s.id;
    when 'rename' then
      if char_length(btrim(coalesce(p_name, ''))) < 3 then raise exception 'Name is too short'; end if;
      update pp_schools set name = btrim(p_name), city = coalesce(nullif(btrim(coalesce(p_city, '')), ''), city), reviewed_at = now() where id = s.id;
    when 'merge' then
      select * into t from pp_schools where id = p_target;
      if not found or t.id = s.id or t.hidden or t.merged_into is not null then raise exception 'Pick a live school to merge into'; end if;
      update pp_profiles set school_id = t.id where school_id = s.id;
      update pp_schools set merged_into = t.id, hidden = true, reviewed_at = now() where id = s.id;
      update pp_schools set merged_into = t.id where merged_into = s.id;
    when 'hide' then
      update pp_profiles set school_id = null where school_id = s.id;
      update pp_schools set hidden = true, reviewed_at = now() where id = s.id;
      update pp_reports set status = 'actioned', handled_at = now(), handled_by = uid where target_school = s.id and status = 'open';
    else raise exception 'Unknown action';
  end case;
  return admin_social_queue();
end $$;

-- dismiss | clear_username (student picks a new one) | clear_details (city and Discord) | block_school (hide the reported school)
create or replace function public.admin_report_action(p_report bigint, p_action text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); r pp_reports;
begin
  select * into r from pp_reports where id = p_report for update;
  if not found then raise exception 'No such report'; end if;
  case p_action
    when 'dismiss' then null;
    when 'clear_username' then
      if r.target_user is null then raise exception 'Not a student report'; end if;
      update pp_profiles set username = null, username_changed_at = null where user_id = r.target_user;
    when 'clear_details' then
      if r.target_user is null then raise exception 'Not a student report'; end if;
      update pp_profiles set city = null, show_city = false, discord_username = null, show_discord = false where user_id = r.target_user;
    when 'block_school' then
      if r.target_school is null then raise exception 'Not a school report'; end if;
      perform admin_school_action(r.target_school, 'hide');
    else raise exception 'Unknown action';
  end case;
  -- close every open report on the same target
  update pp_reports set status = case when p_action = 'dismiss' then 'dismissed' else 'actioned' end, handled_at = now(), handled_by = uid
  where status = 'open' and coalesce(target_user::text, target_school::text) = coalesce(r.target_user::text, r.target_school::text);
  return admin_social_queue();
end $$;

-- School import from the seed script's CSV (parsed in the browser): up to 2,000 rows a call.
-- Rows: {osm_id?, name, city?, country}. Rows with an osm_id update in place; others are added once by name, city and country.
create or replace function public.admin_import_schools(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_name text; v_city text; v_country text; v_osm text; ins int := 0; upd int := 0; skip int := 0; v_id bigint;
begin
  perform pp__require_admin();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'Send up to 2,000 rows at a time'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    v_name := left(btrim(regexp_replace(coalesce(r->>'name', ''), '\s+', ' ', 'g')), 120);
    v_city := nullif(left(btrim(regexp_replace(coalesce(r->>'city', ''), '\s+', ' ', 'g')), 60), '');
    v_country := upper(btrim(coalesce(r->>'country', '')));
    v_osm := nullif(lower(btrim(coalesce(r->>'osm_id', ''))), '');
    if char_length(v_name) < 3 or v_country !~ '^[A-Z]{2}$' or (v_osm is not null and v_osm !~ '^[nwr][0-9]{1,12}$') then
      skip := skip + 1; continue;
    end if;
    if v_osm is not null then
      update pp_schools set name = v_name, city = coalesce(v_city, city), country = v_country where osm_id = v_osm;
      if found then upd := upd + 1; continue; end if;
      insert into pp_schools(name, city, country, osm_id, source, reviewed_at) values (v_name, v_city, v_country, v_osm, 'osm', now());
      ins := ins + 1;
    else
      select id into v_id from pp_schools where country = v_country and pp__norm_name(name) = pp__norm_name(v_name)
        and coalesce(pp__norm_name(city), '') = coalesce(pp__norm_name(v_city), '') limit 1;
      if v_id is not null then skip := skip + 1; continue; end if;
      insert into pp_schools(name, city, country, source, reviewed_at) values (v_name, v_city, v_country, 'admin', now());
      ins := ins + 1;
    end if;
  end loop;
  return jsonb_build_object('added', ins, 'updated', upd, 'skipped', skip);
end $$;

-- Bots: the arena helper owns them (admin_save_bot, and is_bot cannot change once set). Not touched here.

-- Nightly clean-up (rule 8: raw rows kept 30 days): feed older than 30 days, weekly rows older than 26 weeks, handled reports older than 180 days, stale rate rows.
create or replace function public.pp__social_cleanup() returns void
language sql security definer set search_path = public as $$
  delete from pp_feed where created_at < now() - interval '30 days';
  delete from pp_social_weekly where week_start < (now() - interval '26 weeks')::date;
  delete from pp_reports where status <> 'open' and handled_at < now() - interval '180 days';
  delete from pp_rate where window_start < now() - interval '31 days';
$$;

revoke execute on function public.admin_social_queue(), public.admin_school_action(bigint, text, bigint, text, text),
  public.admin_report_action(bigint, text), public.admin_import_schools(jsonb)
  from public, anon;
grant execute on function public.admin_social_queue(), public.admin_school_action(bigint, text, bigint, text, text),
  public.admin_report_action(bigint, text), public.admin_import_schools(jsonb)
  to authenticated;
revoke execute on function public.pp__social_cleanup() from public, anon, authenticated;

-- pg_cron (free on Supabase). If it can't be enabled here, the clean-up can run from the engine helper's nightly job.
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron not available: %', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pp-social-cleanup', '20 21 * * *', 'select public.pp__social_cleanup()'); -- 02:20 PKT
  end if;
end $$;
