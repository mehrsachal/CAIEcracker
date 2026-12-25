insert into auth.users values ('11111111-1111-1111-1111-111111111111','a@x'),('22222222-2222-2222-2222-222222222222','b@x');
insert into pp_profiles(user_id, display_name, subjects, created_at, onboarded_at, last_active, streak, best_streak) values
 ('11111111-1111-1111-1111-111111111111','Ali Khan','{9702,9709}', now() - interval '10 days', now(), current_date - 1, 6, 6),
 ('22222222-2222-2222-2222-222222222222','Sara','{9702}', now(), null, null, 0, 0);
insert into pp_admins values ('11111111-1111-1111-1111-111111111111');
-- 9702: two units, four topics; 9709 one unit two topics
insert into qb_topics(id, subject_code, code, parent_id, title, sort) values
 (1,'9702','1',null,'Physical quantities',1),(2,'9702','1.1',1,'SI units',1),(3,'9702','1.2',1,'Errors',2),
 (4,'9702','2',null,'Kinematics',2),(5,'9702','2.1',4,'Equations of motion',1),(6,'9702','2.2',4,'Projectiles',2),
 (7,'9709','1',null,'Quadratics',1),(8,'9709','1.1',7,'Completing the square',1),(9,'9709','1.2',7,'Discriminant',2);
insert into qb_papers(id, subject_code, component, variant, session, year, paper_code, cie_code, total_marks) values
 (1,'9702',1,2,'s',2024,'9702_s24_qp_12','9702/12/M/J/24',40),(2,'9702',2,2,'s',2024,'9702_s24_qp_22','9702/22/M/J/24',60),(3,'9709',1,2,'s',2024,'9709_s24_qp_12','9709/12/M/J/24',75);
-- 40 MCQ parts on paper 1, 20 written on paper 2, 20 written on 9709
insert into qb_past_questions(id, paper_id, question_no, marks, topic_id, difficulty, subject_code, session, year, component, variant, code)
select g, 1, g::text, 1, case when g % 4 = 0 then 2 when g % 4 = 1 then 3 when g % 4 = 2 then 5 else 6 end, 1 + g % 5, '9702','s',2024,1,2,'P'||g from generate_series(1,40) g;
insert into qb_past_questions(id, paper_id, question_no, marks, topic_id, difficulty, subject_code, session, year, component, variant, code)
select 100+g, 2, g::text, 1 + g % 3, case when g % 2 = 0 then 5 else 6 end, 1 + g % 5, '9702','s',2024,2,2,'W'||g from generate_series(1,20) g;
insert into qb_past_questions(id, paper_id, question_no, marks, topic_id, difficulty, subject_code, session, year, component, variant, code)
select 200+g, 3, g::text, 1 + g % 4, case when g % 2 = 0 then 8 else 9 end, 1 + g % 5, '9709','s',2024,1,2,'M'||g from generate_series(1,20) g;
insert into qb_question_content(past_question_id, code, answer_type, stem_blocks, correct_answer, marks)
select id, code, case when paper_id = 1 then 'mcq' else 'written' end, '[{"type":"text"}]', case when paper_id = 1 then '{"option":"A"}'::jsonb end, marks from qb_past_questions;
select pp__refresh_part_index(); select pp__refresh_seg_freq();
