-- Engine part 2: how often each topic is examined, topic colours (C3, C4), the 5-week grid (C2), segments and
-- personal bests (C9), peer stats (C10), grade thresholds and predicted grades (C5), exam dates, countdown,
-- crash mode and study plan (C7, C8), and the marks-left ranker (C6).

-- ---------- subjects a student practises: chosen ones that are open to them ----------
create or replace function public.pp__my_subjects(p_uid uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare v_open text[] := pp__open_subjects(p_uid); mine text[];
begin
  select array_agg(c) into mine from unnest((select subjects from pp_profiles where user_id = p_uid)) c where c = any(v_open);
  return coalesce(mine, v_open, '{}'::text[]);
end $$;

create or replace function public.pp__freq_label(p_share numeric) returns text
language sql immutable set search_path = public as $$
  select case when p_share is null then null
              when p_share >= 0.6 then 'examined in most papers'
              when p_share >= 0.3 then 'examined often'
              when p_share >= 0.1 then 'examined sometimes'
              else 'rarely examined' end
$$;

create or replace function public.pp__series_label(p_series text) returns text
language sql immutable set search_path = public as $$
  select case p_series when 'm' then 'Feb/March' when 's' then 'May/June' when 'w' then 'Oct/Nov' end
$$;

-- Parses Feb/March, May/June, Oct/Nov in the usual spellings.
create or replace function public.pp__parse_series(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when upper(btrim(p)) in ('M','F/M','FM','FEB/MAR','FEB/MARCH','FEBRUARY/MARCH','MARCH') then 'm'
    when upper(btrim(p)) in ('S','M/J','MJ','MAY/JUN','MAY/JUNE','JUNE','SUMMER') then 's'
    when upper(btrim(p)) in ('W','O/N','ON','OCT/NOV','OCTOBER/NOVEMBER','NOVEMBER','WINTER') then 'w' end
$$;

-- ---------- how often each topic and paper is examined (refreshed nightly) ----------
create or replace function public.pp__refresh_seg_freq() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with q as (
    select pq.id, pq.subject_code, pq.topic_id, pq.component, pq.paper_id, coalesce(nullif(pq.marks, 0), 1)::numeric m
    from qb_past_questions pq
    where exists (select 1 from qb_question_content c where c.past_question_id = pq.id and pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null)
  ), tot as (select subject_code, count(distinct paper_id) papers from q group by 1),
  u as (
    select subject_code, 't'::text kind, topic_id ref, count(distinct paper_id) papers, sum(m) marks from q where topic_id is not null group by 1, 3
    union all
    select subject_code, 'c', component, count(distinct paper_id), sum(m) from q where component is not null group by 1, 3
  )
  insert into pp_seg_freq(seg, subject_code, kind, ref, papers, share, avg_marks, refreshed_at)
  select case when u.kind = 't' then 't:' || u.ref else 'c:' || u.subject_code || ':' || u.ref end,
         u.subject_code, u.kind, u.ref, u.papers, round(u.papers::numeric / tot.papers, 4),
         -- topics: marks on that topic per paper of the subject; papers: marks per paper of that component
         round(case when u.kind = 't' then u.marks / tot.papers else u.marks / u.papers end, 2), now()
  from u join tot using (subject_code) where tot.papers > 0
  on conflict (seg) do update set papers = excluded.papers, share = excluded.share, avg_marks = excluded.avg_marks, refreshed_at = now();
  get diagnostics n = row_count;
  delete from pp_seg_freq where refreshed_at < now();
  return n;
end $$;

select public.pp__refresh_seg_freq();

-- ---------- topic colours from verified marks (C3, C4) ----------
-- Colour comes from the latest checked (multiple choice or AI) answer to each part on the topic:
-- under 3 checked parts = started, under 50% red, 50 to 79% amber, 80%+ green, 85%+ over 10 parts mastered.
create or replace function public.pp__topic_status(p_uid uuid, p_subject text default null)
returns table(subject_code text, topic_id int, attempts int, verified int, acc int, status text, last_at timestamptz, open_mistakes int)
language sql stable security definer set search_path = public as $$
  with a as (
    select * from pp_attempts x where x.user_id = p_uid and x.topic_id is not null and (p_subject is null or x.subject_code = p_subject)
  ), latest as (
    select distinct on (past_question_id) * from a order by past_question_id, created_at desc
  ), latest_v as (
    select distinct on (past_question_id) * from a
    where not skipped and marking_method in ('auto', 'ai') order by past_question_id, created_at desc
  ), agg as (
    select a.subject_code, a.topic_id, count(*)::int n, max(a.created_at) last_at from a group by 1, 2
  ), v as (
    select l.topic_id, count(*)::int n, sum(l.marks_awarded) m, sum(l.marks_max) x from latest_v l group by 1
  ), mi as (
    select l.topic_id, count(*) filter (where not l.correct)::int om from latest l group by 1
  )
  select agg.subject_code, agg.topic_id, agg.n, coalesce(v.n, 0),
         case when v.x > 0 then round(100 * v.m / v.x)::int end,
         case when coalesce(v.n, 0) < 3 or v.x = 0 then 'started'
              when 100 * v.m / v.x >= 85 and v.n >= 10 then 'mastered'
              when 100 * v.m / v.x >= 80 then 'green'
              when 100 * v.m / v.x >= 50 then 'amber'
              else 'red' end,
         agg.last_at, coalesce(mi.om, 0)
  from agg left join v on v.topic_id = agg.topic_id left join mi on mi.topic_id = agg.topic_id
$$;

-- Subject grid = syllabus checklist: every unit and topic with its colour, plus each paper (component).
create or replace function public.app_subject_grid(p_subject text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_open boolean; res jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_subject is null or p_subject !~ '^[0-9]{4}$' then raise exception 'Pick a subject'; end if;
  v_open := pp__subject_open(p_subject, uid);
  with st as (select * from pp__topic_status(uid, p_subject)),
  topic_json as (
    select t.parent_id, jsonb_agg(jsonb_build_object(
             'id', t.id, 'code', t.code, 'title', t.title, 'status', coalesce(st.status, 'untouched'),
             'acc', st.acc, 'attempts', coalesce(st.attempts, 0), 'verified', coalesce(st.verified, 0),
             'open_mistakes', coalesce(st.open_mistakes, 0), 'last_at', st.last_at,
             'freq_label', case when v_open then pp__freq_label(f.share) end) order by t.sort, t.id) j
    from qb_topics t left join st on st.topic_id = t.id left join pp_seg_freq f on f.seg = 't:' || t.id
    where t.subject_code = p_subject and t.parent_id is not null group by t.parent_id
  ), comp as (
    select pq.component, count(*)::int n, sum(l.marks_awarded) m, sum(l.marks_max) x
    from (select distinct on (a.past_question_id) a.* from pp_attempts a
          where a.user_id = uid and a.subject_code = p_subject and not a.skipped and a.marking_method in ('auto', 'ai')
          order by a.past_question_id, a.created_at desc) l
    join qb_past_questions pq on pq.id = l.past_question_id where pq.component is not null group by pq.component
  )
  select jsonb_build_object(
    'subject', p_subject,
    'units', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'code', u.code, 'title', u.title,
        'status', coalesce((select st.status from st where st.topic_id = u.id), 'untouched'),
        'topics', coalesce(tj.j, '[]'::jsonb)) order by u.sort, u.id)
      from qb_topics u left join topic_json tj on tj.parent_id = u.id
      where u.subject_code = p_subject and u.parent_id is null), '[]'::jsonb),
    'components', coalesce((select jsonb_agg(jsonb_build_object(
        'component', c.component, 'verified', c.n, 'acc', case when c.x > 0 then round(100 * c.m / c.x)::int end,
        'status', case when c.n < 3 or c.x = 0 then 'started' when 100 * c.m / c.x >= 80 then 'green'
                       when 100 * c.m / c.x >= 50 then 'amber' else 'red' end) order by c.component) from comp c), '[]'::jsonb))
  into res;
  return res;
end $$;

-- ---------- 5-week progress grid (C2) ----------
create or replace function public.app_progress_grid(p_days int default 35)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); today date; goal int; n int := least(greatest(coalesce(p_days, 35), 7), 120);
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  today := pp__today(uid);
  select coalesce(daily_goal_min, 15) into goal from pp_profiles where user_id = uid;
  goal := coalesce(goal, 15);
  return jsonb_build_object('goal_min', goal, 'today', today, 'days', (
    select jsonb_agg(jsonb_build_object('day', g.d::date, 'minutes', coalesce((s.ms / 60000)::int, 0), 'parts', coalesce(s.parts, 0),
             'level', case when coalesce(s.ms, 0) = 0 and coalesce(s.parts, 0) = 0 then 0
                           when s.ms < goal * 60000 * 0.25 then 1 when s.ms < goal * 60000 * 0.6 then 2
                           when s.ms < goal * 60000 then 3 else 4 end) order by g.d)
    from generate_series(today - (n - 1), today, interval '1 day') g(d)
    left join pp__study_days(uid, today - (n - 1), today) s on s.day = g.d::date));
end $$;

-- ---------- segments and personal bests (C9) ----------
create or replace function public.pp__seg_label(p_seg text) returns text
language sql stable security definer set search_path = public as $$
  select case split_part(p_seg, ':', 1)
    when 't' then (select title from qb_topics where id = nullif(split_part(p_seg, ':', 2), '')::int)
    when 'c' then 'Paper ' || split_part(p_seg, ':', 3)
    when 'p' then coalesce((select cie_code from qb_papers where paper_code = substr(p_seg, 3) limit 1), substr(p_seg, 3))
  end
$$;

-- Records one finished session's checked marks against each of its segments and returns what changed.
-- Only checked marks (multiple choice and AI) count, and only segments with at least 3 checked marks.
create or replace function public.pp__update_segments(p_uid uuid, p_sid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s pp_sessions; r record; prev pp_segment_best; pct numeric; out jsonb := '[]'::jsonb;
begin
  select * into s from pp_sessions where id = p_sid and user_id = p_uid;
  if s.id is null then return out; end if;
  for r in
    with a as (
      select a.marks_awarded, a.marks_max, a.topic_id, a.subject_code, pq.component
      from pp_attempts a left join qb_past_questions pq on pq.id = a.past_question_id
      where a.session_id = p_sid and a.user_id = p_uid and not a.skipped and a.marking_method in ('auto', 'ai'))
    select z.seg, sum(z.m) m, sum(z.x) x from (
      select 't:' || topic_id seg, marks_awarded m, marks_max x from a where topic_id is not null
      union all select 'c:' || subject_code || ':' || component, marks_awarded, marks_max from a where component is not null
      union all select 'p:' || s.paper_code, marks_awarded, marks_max from a where s.mode = 'paper' and s.paper_code is not null
    ) z group by z.seg having sum(z.x) >= 3
  loop
    select * into prev from pp_segment_best where user_id = p_uid and seg = r.seg;
    pct := round(100 * r.m / r.x, 1);
    insert into pp_segment_best(user_id, seg, best_pct, best_marks, best_max, best_at, last_pct, last_marks, last_max, last_at, n)
    values (p_uid, r.seg, pct, r.m, r.x, now(), pct, r.m, r.x, now(), 1)
    on conflict (user_id, seg) do update set
      best_pct = case when excluded.best_pct > pp_segment_best.best_pct then excluded.best_pct else pp_segment_best.best_pct end,
      best_marks = case when excluded.best_pct > pp_segment_best.best_pct then excluded.best_marks else pp_segment_best.best_marks end,
      best_max = case when excluded.best_pct > pp_segment_best.best_pct then excluded.best_max else pp_segment_best.best_max end,
      best_at = case when excluded.best_pct > pp_segment_best.best_pct then now() else pp_segment_best.best_at end,
      last_pct = excluded.last_pct, last_marks = excluded.last_marks, last_max = excluded.last_max, last_at = now(),
      n = pp_segment_best.n + 1;
    out := out || jsonb_build_object('seg', r.seg, 'marks', r.m, 'max', r.x, 'pct', pct, 'first', prev.user_id is null,
      'pb', prev.user_id is not null and pct > prev.best_pct,
      'prev_best_pct', prev.best_pct, 'prev_best_marks', prev.best_marks, 'prev_best_max', prev.best_max, 'prev_best_at', prev.best_at,
      'prev_last_pct', prev.last_pct, 'prev_last_marks', prev.last_marks, 'prev_last_max', prev.last_max);
  end loop;
  return out;
end $$;

-- Nightly: a 21-bucket histogram (5% wide) of each real student's best on each segment. Bots never count.
create or replace function public.pp__refresh_segment_stats() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with b as (
    select sb.seg, least(20, floor(sb.best_pct / 5))::int bk
    from pp_segment_best sb join pp_profiles p on p.user_id = sb.user_id where not coalesce(p.is_bot, false)
  ), h as (select seg, bk, count(*)::int n from b group by 1, 2),
  segs as (select distinct seg from b)
  insert into pp_segment_stats(seg, students, hist, refreshed_at)
  select x.seg, sum(x.n)::int, array_agg(x.n order by x.i), now() from (
    select segs.seg, i, coalesce(h.n, 0) n from segs cross join generate_series(0, 20) i left join h on h.seg = segs.seg and h.bk = i
  ) x group by x.seg
  on conflict (seg) do update set students = excluded.students, hist = excluded.hist, refreshed_at = now();
  get diagnostics n = row_count;
  delete from pp_segment_stats where refreshed_at < now();
  return n;
end $$;

-- Share of OTHER real students whose best on this segment is below this score, or null under 20 of them.
create or replace function public.pp__peer_percentile(p_uid uuid, p_seg text, p_pct numeric, p_prev_best_pct numeric, p_prev_best_at timestamptz)
returns int language plpgsql stable security definer set search_path = public as $$
declare st pp_segment_stats; bk int := least(20, floor(p_pct / 5))::int; own int; n int; below int := 0; same int;
begin
  select * into st from pp_segment_stats where seg = p_seg;
  if st.seg is null then return null; end if;
  n := st.students;
  if p_prev_best_at is not null and p_prev_best_at <= st.refreshed_at
     and not coalesce((select is_bot from pp_profiles where user_id = p_uid), false) then
    own := least(20, floor(p_prev_best_pct / 5))::int; n := n - 1;
  end if;
  if n < 20 then return null; end if;
  if bk > 0 then select coalesce(sum(v), 0) into below from unnest(st.hist[1:bk]) v; end if;
  same := st.hist[bk + 1];
  if own is not null then if own < bk then below := below - 1; elsif own = bk then same := same - 1; end if; end if;
  return greatest(0, least(100, round(100.0 * (below + same / 2.0) / n)))::int;
end $$;

-- ---------- grade thresholds and predicted grade (C5) ----------
-- One finished timed paper mapped to that paper's own thresholds. Null if it was not a timed paper.
create or replace function public.pp__session_grade(p_sid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s pp_sessions; p record; ts jsonb; mx numeric; score numeric; g text; nx record; checked numeric;
begin
  select * into s from pp_sessions where id = p_sid;
  if s.id is null or s.mode <> 'paper' or s.paper_code is null then return null; end if;
  select * into p from qb_papers where paper_code = s.paper_code or cie_code = s.paper_code order by (paper_code = s.paper_code) desc limit 1;
  if p.id is null then return null; end if;
  -- share of the paper's marks that were checked by the app (multiple choice or AI), so the screen can say so
  select sum(marks_max) filter (where marking_method in ('auto', 'ai')) / nullif(sum(marks_max), 0) into checked
  from pp_attempts where session_id = p_sid;
  -- this paper's thresholds; a row for the exact variant wins over a row for all variants
  select jsonb_agg(jsonb_build_object('grade', grade, 'raw_mark', raw_mark, 'max_mark', max_mark)) into ts from (
    select distinct on (t.grade) t.grade, t.raw_mark, t.max_mark from pp_grade_thresholds t
    where t.subject_code = p.subject_code and t.year = p.year and t.series = p.session and t.component = p.component
      and (t.variant is null or t.variant = p.variant)
    order by t.grade, (t.variant is null)) x;
  if ts is null then
    return jsonb_build_object('status', 'no_thresholds', 'paper', coalesce(p.cie_code, p.paper_code), 'subject', p.subject_code,
                              'score', s.marks_awarded, 'max', s.marks_max, 'at', s.finished_at);
  end if;
  mx := coalesce((select max(x.max_mark) from jsonb_to_recordset(ts) x(grade text, raw_mark int, max_mark int)), p.total_marks, s.marks_max);
  score := case when s.marks_max > 0 and mx is not null and s.marks_max <> mx then round(s.marks_awarded * mx / s.marks_max) else s.marks_awarded end;
  select x.grade into g from jsonb_to_recordset(ts) x(grade text, raw_mark int, max_mark int)
  where x.raw_mark <= score order by pp__grade_rank(x.grade) desc limit 1;
  g := coalesce(g, 'U');
  select x.grade, x.raw_mark into nx from jsonb_to_recordset(ts) x(grade text, raw_mark int, max_mark int)
  where pp__grade_rank(x.grade) > pp__grade_rank(g) order by pp__grade_rank(x.grade) limit 1;
  return jsonb_build_object('status', 'ok', 'paper', coalesce(p.cie_code, p.paper_code), 'subject', p.subject_code,
    'score', score, 'max', mx, 'grade', g, 'next_grade', nx.grade, 'next_mark', nx.raw_mark,
    'checked_share', round(coalesce(checked, 0), 2), 'at', s.finished_at);
end $$;

-- Rolling grade per subject: average of the last 3 graded timed papers (skipping the newest p_skip).
create or replace function public.pp__subject_grade(p_uid uuid, p_subject text, p_skip int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  with g as (
    select pp__session_grade(s.id) j, s.finished_at from pp_sessions s
    where s.user_id = p_uid and s.subject_code = p_subject and s.mode = 'paper' and s.finished_at is not null
    order by s.finished_at desc limit 30
  ), ok as (select j, finished_at from g where j->>'status' = 'ok' order by finished_at desc offset greatest(p_skip, 0) limit 3)
  select case when count(*) = 0 then null else jsonb_build_object(
    'grade', pp__rank_grade(round(avg(pp__grade_rank(j->>'grade')))::int), 'papers', count(*)) end from ok
$$;

create or replace function public.app_predicted_grades()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x->>'subject') from (
    select jsonb_build_object('subject', c,
      'timed_papers', (select count(*) from pp_sessions s where s.user_id = uid and s.subject_code = c and s.mode = 'paper'),
      'current', pp__subject_grade(uid, c, 0), 'previous', pp__subject_grade(uid, c, 1),
      'target', (select target_grades->>c from pp_profiles where user_id = uid),
      -- honest states: no timed paper yet, or papers done but no thresholds entered for them
      'status', case when not exists (select 1 from pp_sessions s where s.user_id = uid and s.subject_code = c and s.mode = 'paper') then 'no_papers'
                     when pp__subject_grade(uid, c, 0) is null then 'no_thresholds' else 'ok' end) x
    from unnest(pp__my_subjects(uid)) c) q), '[]'::jsonb);
end $$;

-- Admin: thresholds editor and CSV import.
create or replace function public.admin_thresholds(p_subject text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(to_jsonb(t) - 'updated_by' order by t.subject_code, t.year desc, t.series, t.component, t.variant nulls first, pp__grade_rank(t.grade) desc)
                   from pp_grade_thresholds t where p_subject is null or t.subject_code = p_subject), '[]'::jsonb);
end $$;

create or replace function public.pp__save_threshold(p_uid uuid, p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_series text := pp__parse_series(p->>'series'); v_grade text := upper(btrim(p->>'grade'));
begin
  if v_series is null then raise exception 'series must be Feb/March, May/June or Oct/Nov'; end if;
  if v_grade not in ('A*','A','B','C','D','E','F','G') then raise exception 'grade must be A* to G'; end if;
  insert into pp_grade_thresholds(subject_code, year, series, component, variant, grade, raw_mark, max_mark, updated_at, updated_by)
  values (btrim(p->>'subject_code'), (p->>'year')::smallint, v_series, (p->>'component')::smallint,
          nullif(btrim(coalesce(p->>'variant', '')), '')::smallint, v_grade, (p->>'raw_mark')::int,
          nullif(btrim(coalesce(p->>'max_mark', '')), '')::int, now(), p_uid)
  on conflict (subject_code, year, series, component, coalesce(variant, 0), grade)
  do update set raw_mark = excluded.raw_mark, max_mark = excluded.max_mark, updated_at = now(), updated_by = p_uid
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_save_threshold(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin();
begin
  return jsonb_build_object('id', pp__save_threshold(uid, p));
end $$;

create or replace function public.admin_delete_threshold(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_grade_thresholds where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- CSV with a header row: subject,year,series,component,variant,grade,raw_mark,max_mark (variant and max_mark may be blank).
create or replace function public.admin_import_thresholds(p_csv text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := pp__require_admin(); lines text[]; hdr text[]; f text[]; i int; ok int := 0; errs jsonb := '[]'::jsonb; rec jsonb; k int;
begin
  if length(coalesce(p_csv, '')) > 500000 then raise exception 'The file is too big (500 KB at most)'; end if;
  lines := regexp_split_to_array(replace(btrim(p_csv), E'\r', ''), E'\n');
  if cardinality(lines) > 5001 then raise exception 'At most 5000 rows at a time'; end if;
  hdr := array(select lower(btrim(x)) from unnest(string_to_array(lines[1], ',')) x);
  if not (hdr @> array['subject','year','series','component','grade','raw_mark']) then
    raise exception 'The first row must name the columns: subject,year,series,component,variant,grade,raw_mark,max_mark';
  end if;
  for i in 2 .. cardinality(lines) loop
    continue when btrim(lines[i]) = '';
    f := string_to_array(lines[i], ',');
    rec := '{}'::jsonb;
    for k in 1 .. least(cardinality(hdr), cardinality(f)) loop
      rec := rec || jsonb_build_object(case hdr[k] when 'subject' then 'subject_code' else hdr[k] end, btrim(f[k]));
    end loop;
    begin
      perform pp__save_threshold(uid, rec);
      ok := ok + 1;
    exception when others then
      errs := errs || jsonb_build_object('line', i, 'error', left(sqlerrm, 200));
    end;
  end loop;
  return jsonb_build_object('imported', ok, 'errors', errs);
end $$;

-- ---------- exam dates, countdown, crash mode, study plan (C7, C8) ----------
create or replace function public.admin_exam_dates()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(to_jsonb(e) order by e.exam_date) from pp_exam_dates e), '[]'::jsonb);
end $$;

create or replace function public.admin_save_exam_date(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_series text := pp__parse_series(p->>'series');
begin
  perform pp__require_admin();
  if v_series is null then raise exception 'series must be Feb/March, May/June or Oct/Nov'; end if;
  insert into pp_exam_dates(series, year, subject_code, component, exam_date)
  values (v_series, (p->>'year')::smallint, nullif(btrim(coalesce(p->>'subject_code', '')), ''),
          nullif(btrim(coalesce(p->>'component', '')), '')::smallint, (p->>'exam_date')::date)
  on conflict (series, year, coalesce(subject_code, ''), coalesce(component, 0)) do update set exam_date = excluded.exam_date, updated_at = now()
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.admin_delete_exam_date(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pp__require_admin();
  delete from pp_exam_dates where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- The student's next exam. Exact dates come from Admin > Exam dates; without them, the series start is shown
-- as an approximate date (1 March, 1 May or 1 October) and marked approx.
create or replace function public.pp__countdown(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pr pp_profiles; today date := pp__today(p_uid); d record; gd date; subs text[];
begin
  select * into pr from pp_profiles where user_id = p_uid;
  if pr.exam_series is null or pr.exam_year is null then return jsonb_build_object('status', 'unset'); end if;
  subs := pp__my_subjects(p_uid);
  select * into d from pp_exam_dates e
  where e.series = pr.exam_series and e.year = pr.exam_year and (e.subject_code is null or e.subject_code = any(subs))
    and e.exam_date >= today
  order by e.exam_date, (e.subject_code is null), (e.component is null) limit 1;
  if found then
    return jsonb_build_object('status', 'ok', 'date', d.exam_date, 'days', d.exam_date - today, 'subject', d.subject_code,
      'component', d.component, 'approx', false, 'series', pr.exam_series, 'series_label', pp__series_label(pr.exam_series), 'year', pr.exam_year);
  end if;
  if exists (select 1 from pp_exam_dates e where e.series = pr.exam_series and e.year = pr.exam_year
             and (e.subject_code is null or e.subject_code = any(subs))) then
    return jsonb_build_object('status', 'done', 'series_label', pp__series_label(pr.exam_series), 'year', pr.exam_year);
  end if;
  gd := make_date(pr.exam_year, case pr.exam_series when 'm' then 3 when 's' then 5 else 10 end, 1);
  if today > gd + 45 then return jsonb_build_object('status', 'done', 'series_label', pp__series_label(pr.exam_series), 'year', pr.exam_year); end if;
  return jsonb_build_object('status', 'ok', 'date', gd, 'days', greatest(gd - today, 0), 'subject', null, 'component', null,
    'approx', true, 'series', pr.exam_series, 'series_label', pp__series_label(pr.exam_series), 'year', pr.exam_year);
end $$;

-- Crash mode is on by itself in the last 14 days before a paper. No switch.
create or replace function public.pp__crash(p_uid uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select c || jsonb_build_object('on', c->>'status' = 'ok' and (c->>'days')::int between 0 and 14)
  from (select pp__countdown(p_uid) c) x
$$;

-- ---------- marks-left ranker (C6) ----------
-- For each topic (or paper, in subjects without topic tags): miss rate on the latest try of each part,
-- smoothed towards 50% so one answer doesn't decide it, times the marks it is worth per paper.
create or replace function public.pp__focus(p_uid uuid, p_n int default 3, p_subject text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with subs as (select unnest(pp__my_subjects(p_uid)) code),
  l as (
    select distinct on (a.past_question_id) a.past_question_id, a.topic_id, a.subject_code, a.marks_awarded, a.marks_max,
           a.correct, a.skipped, a.created_at, pq.component
    from pp_attempts a left join qb_past_questions pq on pq.id = a.past_question_id
    where a.user_id = p_uid order by a.past_question_id, a.created_at desc
  ), per as (
    select 't:' || topic_id seg, sum(marks_max - marks_awarded) missed, sum(marks_max) mx,
           count(*) filter (where not correct) om, count(*) n, max(created_at) last_at from l where topic_id is not null group by 1
    union all
    select 'c:' || subject_code || ':' || component, sum(marks_max - marks_awarded), sum(marks_max),
           count(*) filter (where not correct), count(*), max(created_at) from l where component is not null group by 1
  ), tagged as (select distinct subject_code from pp_seg_freq where kind = 't'),
  cand as (
    select f.seg, f.subject_code, f.kind, f.ref, f.share, f.avg_marks,
           coalesce(per.missed, 0) missed, coalesce(per.mx, 0) mx, coalesce(per.om, 0) om, coalesce(per.n, 0) n, per.last_at,
           (coalesce(per.missed, 0) + 1) / (coalesce(per.mx, 0) + 2) * f.avg_marks score
    from pp_seg_freq f join subs on subs.code = f.subject_code left join per on per.seg = f.seg
    where (p_subject is null or f.subject_code = p_subject)
      and (f.kind = 't' or f.subject_code not in (select subject_code from tagged))
  ), top as (select * from cand order by score desc, share desc limit least(greatest(coalesce(p_n, 3), 1), 60))
  select coalesce(jsonb_agg(jsonb_build_object(
    'seg', c.seg, 'kind', c.kind, 'subject_code', c.subject_code,
    'topic_id', case when c.kind = 't' then c.ref end, 'unit_id', case when c.kind = 't' then t.parent_id end,
    'component', case when c.kind = 'c' then c.ref end,
    'title', case when c.kind = 't' then t.title else 'Paper ' || c.ref end, 'unit_title', u.title,
    'marks_left', greatest(1, round(c.score))::int, 'freq_label', pp__freq_label(c.share),
    'accuracy', case when c.mx > 0 then round(100 * (c.mx - c.missed) / c.mx)::int end,
    'attempts', c.n, 'open_mistakes', c.om, 'last_at', c.last_at,
    'reason', case when c.om > 0 then 'mistakes' when c.n = 0 then 'untouched' else 'weak' end) order by c.score desc, c.share desc), '[]'::jsonb)
  from top c left join qb_topics t on c.kind = 't' and t.id = c.ref left join qb_topics u on u.id = t.parent_id
$$;

create or replace function public.app_focus_next(p_limit int default 3, p_subject text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return pp__focus(uid, least(greatest(coalesce(p_limit, 3), 1), 10), p_subject);
end $$;

-- Auto study plan from the exam date: the heaviest unfinished topics spread over the weeks left,
-- with the last two weeks for timed papers and fixing mistakes.
create or replace function public.app_study_plan()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); cd jsonb; days int; weeks int; topics jsonb; per int; plan jsonb := '[]'::jsonb; w int; today date; n int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  cd := pp__countdown(uid);
  if cd->>'status' <> 'ok' then return jsonb_build_object('countdown', cd, 'weeks', '[]'::jsonb); end if;
  today := pp__today(uid);
  days := (cd->>'days')::int;
  weeks := least(greatest(ceil(days / 7.0)::int, 1), 30);
  select coalesce(jsonb_agg(x), '[]'::jsonb) into topics from jsonb_array_elements(pp__focus(uid, 60)) x
  where coalesce((x->>'accuracy')::int, 0) < 80 or (x->>'open_mistakes')::int > 0;
  n := jsonb_array_length(topics);
  per := greatest(1, ceil(n::numeric / greatest(weeks - 2, 1))::int);
  for w in 1 .. least(weeks, 12) loop
    if weeks - w < 2 then
      plan := plan || jsonb_build_object('week', w, 'starts', today + (w - 1) * 7, 'crash', true, 'focus', '[]'::jsonb);
    else
      plan := plan || jsonb_build_object('week', w, 'starts', today + (w - 1) * 7, 'crash', false, 'focus',
        coalesce((select jsonb_agg(jsonb_build_object('subject_code', x->>'subject_code', 'topic_id', x->'topic_id', 'component', x->'component', 'title', x->>'title'))
                  from jsonb_array_elements(topics) with ordinality e(x, i) where i > (w - 1) * per and i <= w * per), '[]'::jsonb));
    end if;
  end loop;
  return jsonb_build_object('countdown', cd, 'daily_goal_min', (select daily_goal_min from pp_profiles where user_id = uid),
                            'weeks_left', weeks, 'topics_to_cover', n, 'weeks', plan);
end $$;

-- ---------- grants ----------
do $$ declare f text; begin
  foreach f in array array['pp__my_subjects(uuid)','pp__refresh_seg_freq()','pp__topic_status(uuid, text)','pp__seg_label(text)',
      'pp__update_segments(uuid, uuid)','pp__refresh_segment_stats()','pp__peer_percentile(uuid, text, numeric, numeric, timestamp with time zone)',
      'pp__session_grade(uuid)','pp__subject_grade(uuid, text, integer)','pp__save_threshold(uuid, jsonb)','pp__countdown(uuid)',
      'pp__crash(uuid)','pp__focus(uuid, integer, text)','pp__freq_label(numeric)','pp__series_label(text)','pp__parse_series(text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_subject_grid(text)','app_progress_grid(integer)','app_predicted_grades()','app_focus_next(integer, text)',
      'app_study_plan()','admin_thresholds(text)','admin_save_threshold(jsonb)','admin_delete_threshold(bigint)',
      'admin_import_thresholds(text)','admin_exam_dates()','admin_save_exam_date(jsonb)','admin_delete_exam_date(bigint)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
