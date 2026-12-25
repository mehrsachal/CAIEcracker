import { Q } from './fixtures.js';

Q.push(
  { past_question_id: 6, code: '9701/12/M/J/26 Q2', subject_code: '9701', component: 1, question_no: '2', part: '', marks: 1, difficulty: 3, topic_title: 'Formulas', answer_type: 'mcq', options_layout: 'list', options: [{ id: 'A', blocks: [{ type: 'text', md: 'CHO' }] }, { id: 'B', blocks: [{ type: 'text', md: 'C H O' }] }, { id: 'C', blocks: [{ type: 'text', md: 'C H O' }] }, { id: 'D', blocks: [{ type: 'text', md: 'CH O 2 2' }] }], context_blocks: [], stem_blocks: [{ type: 'image', role: 'scan', bucket: 'qb-question-images', path: 'pipeline/x.webp', w: 600, h: 114, alt: 'garbled' }], correct_answer: { option: 'C' }, mark_scheme_blocks: [{ type: 'ms_point', md: 'Answer: C', mark: '1' }], ai_explanation_blocks: [{ type: 'text', md: 'Moles: $4.00/44$' }], examiner_comment_blocks: [] },
  { past_question_id: 7, code: '9702/22/M/J/25 Q2(b)(i)', subject_code: '9702', component: 2, question_no: '2', part: 'b(i)', marks: 3, difficulty: 3, topic_title: 'Moments', answer_type: 'structured', context_blocks: [{ type: 'image', role: 'scan', path: 'pipeline/c.webp', alt: 'ctx Fig. 2.1' }], ref_blocks: [{ type: 'image', role: 'scan', path: 'pipeline/r.webp', alt: 'fig', ref_fig: '2.2' }], stem_blocks: [{ type: 'image', role: 'scan', path: 'pipeline/s.webp', alt: 'show theta is 25' }], correct_answer: null, mark_scheme_blocks: [{ type: 'image', role: 'ms_scan', path: 'pipeline/ms.webp', alt: 'ms' }, { type: 'ms_text', md: 'garbled B1' }], ai_explanation_blocks: [], examiner_comment_blocks: [] },
);

export { Q };
