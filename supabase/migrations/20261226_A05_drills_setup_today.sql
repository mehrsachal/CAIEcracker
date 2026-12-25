-- Engine part 5: the 60-second warm-up drills with original cards (C14), the first quiz picker and the
-- three setup screens' data (first five minutes, spec 08), and Today's practice with crash mode (C8).

-- ---------- warm-up drills (C14): original cards, not Cambridge material, so no paper lock ----------
insert into public.pp_drill_cards(subject_code, deck, prompt, answer, wrong) values
  ('9702', 'units', 'The newton in SI base units', 'kg m s⁻²', array['kg m s⁻¹', 'kg m² s⁻²', 'kg s⁻²']),
  ('9702', 'formulas', 'Kinetic energy of mass m at speed v', '½mv²', array['mv²', '½mv', 'mgv']),
  ('9702', 'formulas', 'The equation linking v, u, a and s', 'v² = u² + 2as', array['v = u + 2as', 'v² = u² + as', 's = ut + as²']),
  ('9702', 'formulas', 'Power is the rate of doing...', 'work', array['change of momentum', 'change of velocity', 'flow of charge']),
  ('9702', 'units', 'The unit of the Young modulus', 'Pa', array['N', 'N m', 'it has no unit']),
  ('9702', 'formulas', 'Resistance of a wire (resistivity ρ, length L, area A)', 'R = ρL/A', array['R = ρA/L', 'R = LA/ρ', 'R = ρ/(LA)']),
  ('9702', 'formulas', 'Momentum is a...', 'vector', array['scalar', 'base quantity']),
  ('9702', 'units', 'The unit of specific heat capacity', 'J kg⁻¹ K⁻¹', array['J kg⁻¹', 'J K⁻¹', 'W kg⁻¹ K⁻¹']),
  ('9702', 'formulas', 'The wave equation', 'v = fλ', array['v = f/λ', 'v = λ/f', 'v = 2fλ']),
  ('9702', 'formulas', 'Charge that flows when current I passes for time t', 'Q = It', array['Q = I/t', 'Q = V/I', 'Q = It²']),
  ('9702', 'formulas', 'Change in gravitational potential energy near the Earth', 'mgΔh', array['½mgΔh', 'mΔh', 'gΔh']),
  ('9702', 'units', 'Which of these is an SI base quantity?', 'temperature', array['force', 'charge', 'voltage']),
  ('9702', 'units', 'The prefix nano means', '10⁻⁹', array['10⁻⁶', '10⁻¹²', '10⁻³']),
  ('9702', 'formulas', 'Pressure at depth h in a liquid of density ρ', 'p = ρgh', array['p = ρh/g', 'p = mgh', 'p = ρg/h']),
  ('9702', 'formulas', 'Power in a resistor R carrying current I', 'I²R', array['IR²', 'I/R', 'IR']),
  ('9702', 'formulas', 'Force to stretch a spring of constant k by x', 'F = kx', array['F = kx²', 'F = ½kx²', 'F = k/x']),
  ('9702', 'formulas', 'Elastic potential energy in a stretched spring', '½kx²', array['kx²', '½kx', 'kx']),
  ('9702', 'formulas', 'Two coherent waves in antiphase have a phase difference of', '180°', array['90°', '360°', '45°']),
  ('9702', 'units', 'The unit of electric field strength', 'N C⁻¹', array['C N⁻¹', 'V m', 'J C⁻¹']),
  ('9702', 'formulas', 'Density', 'ρ = m/V', array['ρ = V/m', 'ρ = mV', 'ρ = m/A']),
  ('9702', 'facts', 'Kirchhoff’s first law comes from conservation of', 'charge', array['energy', 'momentum', 'mass']),
  ('9701', 'tests', 'Test for carbon dioxide', 'turns limewater milky', array['relights a glowing splint', 'squeaky pop with a lighted splint', 'bleaches damp litmus']),
  ('9701', 'tests', 'Test for hydrogen', 'squeaky pop with a lighted splint', array['relights a glowing splint', 'turns limewater milky', 'turns damp red litmus blue']),
  ('9701', 'tests', 'Test for oxygen', 'relights a glowing splint', array['squeaky pop with a lighted splint', 'turns limewater milky', 'turns damp blue litmus red']),
  ('9701', 'tests', 'Test for ammonia gas', 'turns damp red litmus blue', array['turns damp blue litmus red', 'turns limewater milky', 'bleaches damp litmus']),
  ('9701', 'tests', 'Chloride ions with aqueous silver nitrate give a precipitate that is', 'white', array['cream', 'yellow', 'green']),
  ('9701', 'tests', 'Bromide ions with aqueous silver nitrate give a precipitate that is', 'cream', array['white', 'yellow', 'brown']),
  ('9701', 'tests', 'Iodide ions with aqueous silver nitrate give a precipitate that is', 'yellow', array['white', 'cream', 'black']),
  ('9701', 'tests', 'Which reagent is decolourised by an alkene?', 'bromine water', array['limewater', 'Tollens’ reagent', 'Fehling’s solution']),
  ('9701', 'tests', 'Tollens’ reagent gives a silver mirror with', 'aldehydes', array['ketones', 'alcohols', 'alkanes']),
  ('9701', 'tests', '2,4-DNPH gives an orange precipitate with', 'aldehydes and ketones', array['alcohols', 'carboxylic acids', 'esters']),
  ('9701', 'tests', 'Acidified dichromate(VI) oxidising a primary alcohol changes colour from', 'orange to green', array['green to orange', 'purple to colourless', 'colourless to pink']),
  ('9701', 'facts', 'The Avogadro constant', '6.02 × 10²³ mol⁻¹', array['6.02 × 10²² mol⁻¹', '3.00 × 10⁸ mol⁻¹', '9.65 × 10⁴ mol⁻¹']),
  ('9701', 'facts', 'Molar gas volume at room temperature and pressure', '24.0 dm³ mol⁻¹', array['22.4 dm³ mol⁻¹', '2.40 dm³ mol⁻¹', '240 dm³ mol⁻¹']),
  ('9701', 'facts', 'The shape of a methane molecule', 'tetrahedral', array['trigonal planar', 'linear', 'pyramidal']),
  ('9701', 'facts', 'The approximate bond angle in water', '104.5°', array['109.5°', '120°', '180°']),
  ('9701', 'facts', 'The shape of an ammonia molecule', 'trigonal pyramidal', array['tetrahedral', 'trigonal planar', 'linear']),
  ('9701', 'tests', 'Alkaline iodine gives a yellow precipitate with a', 'CH₃CO– or CH₃CH(OH)– group', array['carboxylic acid', 'alkene', 'any aldehyde']),
  ('9701', 'tests', 'A carboxylic acid with sodium carbonate gives', 'fizzing (carbon dioxide)', array['a white precipitate', 'a silver mirror', 'an orange precipitate']),
  ('9701', 'tests', 'Fe²⁺ ions with aqueous sodium hydroxide give a precipitate that is', 'green', array['red-brown', 'white', 'light blue']),
  ('9701', 'tests', 'Cu²⁺ ions with aqueous sodium hydroxide give a precipitate that is', 'light blue', array['green', 'white', 'red-brown']),
  ('9701', 'facts', 'Units of the rate constant for a first order reaction', 's⁻¹', array['mol dm⁻³ s⁻¹', 'dm³ mol⁻¹ s⁻¹', 'no units']),
  ('9709', 'identities', 'sin²x + cos²x =', '1', array['0', 'tan²x', '2']),
  ('9709', 'formulas', 'd/dx (xⁿ)', 'nxⁿ⁻¹', array['xⁿ⁺¹/(n+1)', 'nxⁿ', '(n−1)xⁿ']),
  ('9709', 'formulas', '∫ xⁿ dx, where n ≠ −1', 'xⁿ⁺¹/(n+1) + c', array['nxⁿ⁻¹ + c', 'xⁿ⁺¹ + c', '(n+1)xⁿ + c']),
  ('9709', 'identities', 'sin 2x =', '2 sin x cos x', array['2 sin x', 'cos²x − sin²x', 'sin²x − cos²x']),
  ('9709', 'identities', 'cos 2x written with sin x only', '1 − 2sin²x', array['2sin²x − 1', '1 − sin²x', '2 sin x cos x']),
  ('9709', 'identities', '1 + tan²x =', 'sec²x', array['cosec²x', 'cot²x', 'cos²x']),
  ('9709', 'formulas', 'd/dx (eˣ)', 'eˣ', array['xeˣ', 'eˣ⁺¹', 'ln x']),
  ('9709', 'formulas', 'd/dx (ln x)', '1/x', array['ln x / x', 'x', 'eˣ']),
  ('9709', 'formulas', 'd/dx (sin x)', 'cos x', array['−cos x', 'sin x', '−sin x']),
  ('9709', 'formulas', 'd/dx (cos x)', '−sin x', array['sin x', 'cos x', '−cos x']),
  ('9709', 'identities', 'tan x =', 'sin x / cos x', array['cos x / sin x', '1 / sin x', 'sin x cos x']),
  ('9709', 'formulas', 'Sum of the first n terms of an arithmetic progression', '½n(2a + (n−1)d)', array['a + (n−1)d', '½n(a + d)', 'n(2a + nd)']),
  ('9709', 'formulas', 'nth term of a geometric progression', 'arⁿ⁻¹', array['arⁿ', 'a + (n−1)r', 'a(1 − rⁿ)']),
  ('9709', 'formulas', 'Sum to infinity of a geometric progression, |r| < 1', 'a/(1 − r)', array['a/(1 + r)', 'a(1 − r)', 'ar/(1 − r)']),
  ('9709', 'identities', 'log a + log b =', 'log ab', array['log (a + b)', 'log a × log b', 'log (a/b)']),
  ('9709', 'identities', 'log aⁿ =', 'n log a', array['log na', '(log a)ⁿ', 'a log n']),
  ('9709', 'formulas', 'Gradient of a line perpendicular to a line of gradient m', '−1/m', array['1/m', '−m', 'm']),
  ('9709', 'formulas', 'The discriminant of ax² + bx + c', 'b² − 4ac', array['b² + 4ac', '4ac − b²', '−b/2a']),
  ('9709', 'formulas', 'Arc length of a sector, radius r, angle θ radians', 'rθ', array['½r²θ', '2πrθ', 'r²θ']),
  ('9709', 'formulas', 'Area of a sector, radius r, angle θ radians', '½r²θ', array['rθ', 'r²θ', 'πr²θ']),
  ('9709', 'formulas', 'd/dx f(g(x))', 'f′(g(x)) g′(x)', array['f′(x) g′(x)', 'f′(g′(x))', 'f(g′(x))']),
  ('4024', 'formulas', 'Area of a triangle with base b and height h', '½bh', array['bh', '2bh', '½b + h']),
  ('4024', 'formulas', 'Circumference of a circle of radius r', '2πr', array['πr²', 'πr', '2πr²']),
  ('4024', 'formulas', 'Area of a circle of radius r', 'πr²', array['2πr', 'πd', '2πr²']),
  ('4024', 'facts', 'Interior angles of a hexagon add up to', '720°', array['540°', '360°', '1080°']),
  ('4024', 'formulas', 'Pythagoras, with hypotenuse c', 'a² + b² = c²', array['a + b = c', 'a² − b² = c²', '2ab = c²']),
  ('4024', 'formulas', 'sin θ in a right-angled triangle', 'opposite ÷ hypotenuse', array['adjacent ÷ hypotenuse', 'opposite ÷ adjacent', 'hypotenuse ÷ opposite']),
  ('4024', 'formulas', 'tan θ in a right-angled triangle', 'opposite ÷ adjacent', array['adjacent ÷ opposite', 'opposite ÷ hypotenuse', 'adjacent ÷ hypotenuse']),
  ('4024', 'facts', 'The gradient of y = 3x − 5', '3', array['−5', '5', '−3']),
  ('4024', 'formulas', 'Volume of a cylinder, radius r, height h', 'πr²h', array['2πrh', '⅓πr²h', 'πrh']),
  ('4024', 'formulas', 'Volume of a cone, radius r, height h', '⅓πr²h', array['πr²h', '½πr²h', '⁴⁄₃πr³']),
  ('4024', 'facts', 'Exterior angles of any polygon add up to', '360°', array['180°', '540°', 'it depends on the sides']),
  ('4024', 'facts', '5⁰ =', '1', array['0', '5', 'it has no value']),
  ('4024', 'facts', '2⁻³ =', '1/8', array['−8', '−6', '8']),
  ('4024', 'formulas', 'Simple interest on P at R% a year for T years', 'PRT/100', array['P(1 + R/100)ᵀ', 'PR/(100T)', '100PRT']),
  ('4024', 'formulas', 'Average speed', 'distance ÷ time', array['time ÷ distance', 'distance × time', 'time × speed']),
  ('4024', 'facts', 'The angle in a semicircle', '90°', array['180°', '60°', '45°']),
  ('4024', 'facts', 'The probability of an event that is certain', '1', array['0', '100', '0.5']),
  ('4024', 'formulas', 'Midpoint of (x₁, y₁) and (x₂, y₂)', '((x₁+x₂)/2, (y₁+y₂)/2)', array['((x₂−x₁)/2, (y₂−y₁)/2)', '(x₁+x₂, y₁+y₂)', '(x₁x₂, y₁y₂)']),
  ('4024', 'identities', '(a + b)² =', 'a² + 2ab + b²', array['a² + b²', 'a² + ab + b²', '2a + 2b']),
  ('4024', 'identities', 'x² − 9 factorised', '(x − 3)(x + 3)', array['(x − 3)²', '(x − 9)(x + 1)', '(x + 3)²']),
  ('4024', 'facts', 'Seconds in one hour', '3600', array['360', '60', '6000'])
on conflict (subject_code, prompt) do nothing;

-- Up to 20 random active cards for one subject. Graded on the phone; never used for anything competitive.
create or replace function public.app_drill_deck(p_subject text, p_deck text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'deck', c.deck, 'prompt', c.prompt, 'answer', c.answer, 'wrong', to_jsonb(c.wrong)))
                   from (select * from pp_drill_cards where active and subject_code = p_subject and (p_deck is null or deck = p_deck)
                         order by random() limit 20) c), '[]'::jsonb);
end $$;

-- Which subjects have warm-up cards (for the picker).
create or replace function public.app_drill_subjects()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('subject', subject_code, 'cards', n) order by subject_code), '[]'::jsonb)
  from (select subject_code, count(*)::int n from pp_drill_cards where active group by 1) x
  where auth.uid() is not null
$$;

-- Saves a finished warm-up: counts toward study time (capped at 2 minutes a run) and warm-up badges.
-- At most 30 runs a day count. No credits, no streak, no XP.
create or replace function public.app_drill_finish(p_subject text, p_deck text, p_correct int, p_total int, p_ms int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); today date;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_subject !~ '^[0-9]{4}$' or not exists (select 1 from pp_drill_cards where subject_code = p_subject) then raise exception 'Pick a subject with warm-ups'; end if;
  if p_total is null or p_total < 1 or p_total > 60 or p_correct is null or p_correct < 0 or p_correct > p_total then raise exception 'Bad score'; end if;
  today := pp__today(uid);
  if (select count(*) from pp_drill_runs where user_id = uid and local_date = today) >= 30 then
    return jsonb_build_object('saved', false, 'badges_earned', '[]'::jsonb);
  end if;
  insert into pp_drill_runs(user_id, subject_code, deck, correct, total, ms, local_date)
  values (uid, p_subject, nullif(left(p_deck, 20), ''), p_correct, p_total, least(greatest(coalesce(p_ms, 0), 0), 90000), today);
  return jsonb_build_object('saved', true, 'badges_earned', pp__eval_badges(uid),
    'best', (select max(correct) from pp_drill_runs where user_id = uid and subject_code = p_subject));
end $$;

create or replace function public.admin_drill_cards(p_subject text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform pp__require_admin();
  return coalesce((select jsonb_agg(to_jsonb(c) order by c.subject_code, c.deck, c.id) from pp_drill_cards c
                   where p_subject is null or c.subject_code = p_subject), '[]'::jsonb);
end $$;

create or replace function public.admin_save_drill_card(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; w text[];
begin
  perform pp__require_admin();
  w := array(select btrim(x) from jsonb_array_elements_text(coalesce(p->'wrong', '[]'::jsonb)) x where btrim(x) <> '');
  if (p->>'id') is not null then
    update pp_drill_cards set subject_code = coalesce(p->>'subject_code', subject_code), deck = coalesce(p->>'deck', deck),
      prompt = coalesce(nullif(btrim(p->>'prompt'), ''), prompt), answer = coalesce(nullif(btrim(p->>'answer'), ''), answer),
      wrong = case when cardinality(w) > 0 then w else wrong end, active = coalesce((p->>'active')::boolean, active)
    where id = (p->>'id')::bigint returning id into v_id;
  else
    insert into pp_drill_cards(subject_code, deck, prompt, answer, wrong, active)
    values (p->>'subject_code', p->>'deck', btrim(p->>'prompt'), btrim(p->>'answer'), w, coalesce((p->>'active')::boolean, true))
    returning id into v_id;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

-- ---------- parts a student may be handed (same rules as app_questions) ----------
-- A narrow copy of what the pickers need, so they never scan the wide content table (about 2 MB for 36k parts).
-- Access rules are still checked when reading it: allowed bank owner, open subjects, scan grants on hand-out.
-- Refreshed by this migration and nightly (the paper bank is paused, so content rarely changes).
create table if not exists public.pp_part_index (
  past_question_id int not null, owner_id uuid, subject_code text not null, topic_id int, unit_id int, component smallint,
  difficulty smallint not null, is_mcq boolean not null, marks numeric not null);
create index if not exists pp_part_index_subject_idx on public.pp_part_index (subject_code, past_question_id);
alter table public.pp_part_index enable row level security;
revoke all on public.pp_part_index from anon, authenticated;

create or replace function public.pp__refresh_part_index() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from pp_part_index where true;
  insert into pp_part_index(past_question_id, owner_id, subject_code, topic_id, unit_id, component, difficulty, is_mcq, marks)
  select pq.id, c.owner_id, pq.subject_code, pq.topic_id, coalesce(t.parent_id, t.id), pq.component, coalesce(pq.difficulty, 3),
         c.answer_type = 'mcq' and coalesce(c.correct_answer ? 'option', false), coalesce(nullif(pq.marks, 0), nullif(c.marks, 0))
  from qb_question_content c
  join qb_past_questions pq on pq.id = c.past_question_id
  left join qb_topics t on t.id = pq.topic_id
  where c.stem_blocks is not null and coalesce(nullif(pq.marks, 0), nullif(c.marks, 0)) is not null;
  get diagnostics n = row_count;
  return n;
end $$;
select public.pp__refresh_part_index();

create or replace function public.pp__ready_parts(p_uid uuid, p_subjects text[])
returns table(id int, subject_code text, topic_id int, unit_id int, component smallint, difficulty int, is_mcq boolean, marks numeric,
              tried boolean, last_correct boolean, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  -- the owner check runs once per distinct owner, not once per part (it is not inlined by the planner)
  with owners as materialized (select distinct owner_id o from pp_part_index),
  ok as materialized (select o from owners where public.pp__bank_owner_ok(o)),
  subs as materialized (select array(select unnest(p_subjects) intersect select unnest(pp__open_subjects(p_uid))) a),
  last_try as (
    select distinct on (a.past_question_id) a.past_question_id, a.correct, a.created_at
    from pp_attempts a where a.user_id = p_uid order by a.past_question_id, a.created_at desc),
  parts as (
    select distinct on (i.past_question_id) i.* from pp_part_index i
    where i.subject_code = any((select a from subs)::text[]) and exists (select 1 from ok where ok.o is not distinct from i.owner_id)
    order by i.past_question_id, i.is_mcq desc)
  select p.past_question_id, p.subject_code, p.topic_id, p.unit_id, p.component, p.difficulty::int, p.is_mcq, p.marks,
         lt.past_question_id is not null, lt.correct, lt.created_at
  from parts p left join last_try lt on lt.past_question_id = p.past_question_id
$$;

-- ---------- first quiz (spec 08): 5 parts, easiest first, at least 3 multiple choice, one short written part ----------
-- Subjects without multiple choice (Maths, Computer Science and others) get five short written parts.
-- Counts against the daily question limit and opens scans like any quiz.
create or replace function public.app_first_quiz(p_subject text default null)
returns setof jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); subj text; mcq int[]; wr int[]; ids int[];
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  subj := coalesce(nullif(p_subject, ''), (pp__my_subjects(uid))[1]);
  if subj is null or not pp__subject_open(subj, uid) then return; end if;
  select array_agg(id order by difficulty, rnd) into mcq from (
    select r.id, r.difficulty, random() rnd from pp__ready_parts(uid, array[subj]) r
    where r.is_mcq and not r.tried order by r.difficulty, random() limit 4) x;
  select array_agg(id order by difficulty, marks, rnd) into wr from (
    select r.id, r.difficulty, r.marks, random() rnd from pp__ready_parts(uid, array[subj]) r
    where not r.is_mcq and not r.tried and r.marks between 1 and 2
    order by r.difficulty, r.marks, random() limit 5) x;
  mcq := coalesce(mcq, '{}'); wr := coalesce(wr, '{}');
  if cardinality(mcq) >= 3 then
    -- three multiple choice, the short written part fourth, then one more multiple choice (or written)
    ids := mcq[1:3] || wr[1:1] || coalesce(mcq[4:4], '{}') ;
    if cardinality(ids) < 5 then ids := ids || wr[2:(1 + 5 - cardinality(ids))]; end if;
  else
    ids := mcq || wr[1:(5 - cardinality(mcq))];
  end if;
  ids := ids[1:5];
  if ids is null or cardinality(ids) = 0 then return; end if;
  ids := pp__grant_scans(uid, ids, true, false);
  perform pp__mark_served(uid, ids, 'lesson', null);
  return query select public.app__part_json(x.id) || jsonb_build_object('first_quiz', true)
               from unnest(ids) with ordinality x(id, n) order by x.n;
end $$;

-- ---------- Today's practice (H1/H3) with crash mode (C8) ----------
-- About 2 minutes a part: due mistakes first, then the top Focus next topics, then new easy-to-medium parts
-- from the chosen subjects. In the last 14 days before a paper the set shifts by itself to that paper's questions.
create or replace function public.app_today_set(p_minutes int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); pr pp_profiles; subs text[]; mins int; n int; ids int[] := '{}'; extra int[]; cd jsonb; crash boolean;
  csubj text; ccomp int; f jsonb; reviews int := 0; qs jsonb; marks numeric;
begin
  if uid is null then raise exception 'Sign in to practise' using errcode = '42501'; end if;
  select * into pr from pp_profiles where user_id = uid;
  subs := pp__my_subjects(uid);
  if cardinality(subs) = 0 then return jsonb_build_object('questions', '[]'::jsonb); end if;
  mins := least(greatest(coalesce(p_minutes, greatest(coalesce(pr.daily_goal_min, 15) - pp__today_minutes(uid), 5)), 5), 60);
  n := least(greatest(ceil(mins / 2.0)::int, 4), 12);
  cd := pp__countdown(uid);
  crash := cd->>'status' = 'ok' and (cd->>'days')::int between 0 and 14;
  if crash then
    csubj := coalesce(cd->>'subject', subs[1]);
    ccomp := (cd->>'component')::int;
    if ccomp is null then
      -- the weakest paper of that subject
      select (x->>'component')::int into ccomp from jsonb_array_elements(pp__focus(uid, 60, csubj)) x where x->>'kind' = 'c' limit 1;
    end if;
    select array_agg(id) into ids from (
      select r.id from pp__ready_parts(uid, array[csubj]) r where ccomp is null or r.component = ccomp
      order by (r.last_correct is false) desc, r.tried, random() limit n) x;
  else
    -- mistakes due again (latest try wrong, at least a day ago)
    select array_agg(id) into extra from (
      select r.id from pp__ready_parts(uid, subs) r
      where r.last_correct is false and r.last_at < now() - interval '1 day' order by r.last_at limit greatest(n * 3 / 10, 1)) x;
    ids := coalesce(extra, '{}'); reviews := cardinality(ids);
    -- top Focus next topics, two new parts each
    for f in select x from jsonb_array_elements(pp__focus(uid, 3, null)) x where (select count(*) from pp_attempts where user_id = uid) >= 20 loop
      select array_agg(id) into extra from (
        select r.id from pp__ready_parts(uid, array[f->>'subject_code']) r
        where not r.tried and not (r.id = any(ids))
          and ((f->>'kind' = 't' and r.topic_id = (f->>'topic_id')::int) or (f->>'kind' = 'c' and r.component = (f->>'component')::int))
        order by r.difficulty, random() limit 2) x;
      ids := ids || coalesce(extra, '{}');
    end loop;
    -- fill with new parts, easier first, spread across subjects
    if cardinality(ids) < n then
      select array_agg(id) into extra from (
        select r.id from pp__ready_parts(uid, subs) r
        where not r.tried and not (r.id = any(ids)) and r.difficulty <= 3
        order by row_number() over (partition by r.subject_code order by r.difficulty, random()), random() limit n - cardinality(ids)) x;
      ids := ids || coalesce(extra, '{}');
    end if;
    if cardinality(ids) < n then
      select array_agg(id) into extra from (
        select r.id from pp__ready_parts(uid, subs) r where not (r.id = any(ids)) order by r.tried, random() limit n - cardinality(ids)) x;
      ids := ids || coalesce(extra, '{}');
    end if;
  end if;
  ids := coalesce(ids, '{}');
  ids := ids[1:n];
  if cardinality(ids) = 0 then return jsonb_build_object('questions', '[]'::jsonb); end if;
  ids := pp__grant_scans(uid, ids, true, false);
  perform pp__mark_served(uid, ids, 'lesson', null);
  select coalesce(jsonb_agg(app__part_json(x.id) order by x.n), '[]'::jsonb) into qs from unnest(ids) with ordinality x(id, n);
  select sum(coalesce(nullif(pq.marks, 0), 1)) into marks from qb_past_questions pq where pq.id = any(ids);
  return jsonb_build_object('questions', qs, 'crash', crash, 'subject', case when crash then csubj else subs[1] end,
    'subjects', (select coalesce(jsonb_agg(distinct pq.subject_code), '[]'::jsonb) from qb_past_questions pq where pq.id = any(ids)),
    'component', ccomp, 'minutes', mins, 'review_share', round(reviews::numeric / cardinality(ids), 2),
    -- crash mode is timed: about 1.2 minutes a mark, as in the real papers
    'duration_min', case when crash then greatest(ceil(coalesce(marks, cardinality(ids)) * 1.2)::int, 5) end);
end $$;

-- ---------- grants ----------
do $$ declare f text; begin
  foreach f in array array['pp__ready_parts(uuid, text[])','pp__refresh_part_index()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_drill_deck(text, text)','app_drill_subjects()','app_drill_finish(text, text, integer, integer, integer)',
      'admin_drill_cards(text)','admin_save_drill_card(jsonb)','app_first_quiz(text)','app_today_set(integer)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
