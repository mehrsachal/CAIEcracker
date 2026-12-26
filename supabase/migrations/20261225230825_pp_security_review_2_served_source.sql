alter table public.pp_served add column if not exists source text not null default 'lesson';
alter table public.pp_served add column if not exists paper_code text;

create or replace function public.pp__mark_served(p_uid uuid, p_ids integer[], p_source text, p_paper text)
returns void language sql security definer set search_path = public as $$
  insert into pp_served(user_id, past_question_id, served_at, source, paper_code)
  select p_uid, x, now(), case when p_source = 'paper' then 'paper' else 'lesson' end, left(p_paper, 40) from unnest(p_ids) x
  on conflict (user_id, past_question_id) do update set served_at = now(), source = excluded.source, paper_code = excluded.paper_code
$$;
revoke execute on function public.pp__mark_served(uuid, integer[], text, text) from public, anon, authenticated;

create or replace function public.pp__paper_parts(p_paper_code text) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from qb_papers p
  join qb_past_questions pq on pq.paper_id = p.id
  join qb_question_content c on c.past_question_id = pq.id and public.pp__bank_owner_ok(c.owner_id) and c.stem_blocks is not null
  where p_paper_code is not null and (p.paper_code = p_paper_code or p.cie_code = p_paper_code)
$$;
revoke execute on function public.pp__paper_parts(text) from public, anon, authenticated;

create or replace function public.pp__paper_seconds(p_paper_code text, p_parts int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select max(k.duration_min) * 60.0 from qb_papers p
                   join qb_components k on k.subject_code = p.subject_code and k.component = p.component
                   where p.paper_code = p_paper_code or p.cie_code = p_paper_code), greatest(coalesce(p_parts, 0), 1) * 60.0)
$$;
revoke execute on function public.pp__paper_seconds(text, int) from public, anon, authenticated;