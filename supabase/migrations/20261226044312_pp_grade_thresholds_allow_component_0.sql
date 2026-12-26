-- Pakistan Studies papers are 2059/01 and 2059/02, stored as component 0, variant 1/2 (see SCHEMA.md).
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'public.pp_grade_thresholds'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%component%';
  if c is not null then execute format('alter table public.pp_grade_thresholds drop constraint %I', c); end if;
end $$;
alter table public.pp_grade_thresholds add constraint pp_grade_thresholds_component_check check (component between 0 and 9);