// Made-up data for looking at the walkthrough, set-up, tip card, Help block, Settings row and Admin tips in a browser.
// Routes: #setup #tour #tour16 (under 13) #tip #help #settings #admin. Built by build-tips.mjs, never shipped.
import { h, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import '../../src/styles.css';
import '../../src/shell.css';
import { Setup } from '../../src/engine/setup.jsx';
import { openTour } from '../../src/tour/open.js';
import { TipSlot } from '../../src/tips/TipSlot.jsx';
import { HelpExtras } from '../../src/tips/HelpExtras.jsx';
import { TipSettings } from '../../src/tips/TipSettings.jsx';
import { AdminTips } from '../../src/tips/AdminTips.jsx';
import { setNudgeUser } from '../../src/nudges.js';
import { rpcMocks } from '../smoke/mock-api.js';

const cfg = JSON.parse(CFG); // eslint-disable-line no-undef
const stems = ['A car speeds up from rest at 2.0 m s⁻² for 6.0 s. What is its final speed?', 'Which quantity is a vector?', 'What is the SI base unit of current?'];
const opts = [['3.0 m s⁻¹', '12 m s⁻¹', '36 m s⁻¹', '72 m s⁻¹'], ['energy', 'momentum', 'power', 'temperature'], ['coulomb', 'ampere', 'volt', 'watt']];
const mcq = (id) => ({ past_question_id: id, answer_type: 'mcq', marks: 1, subject_code: '9702', stem_blocks: [{ type: 'text', md: stems[id % 3] }], options: ['A', 'B', 'C', 'D'].map((x, i) => ({ id: x, blocks: [{ type: 'text', md: opts[id % 3][i] }] })), correct_answer: { option: 'B' } });
let quests = { set: true, avatar: false, round: false, no_round: false, chest: false, credits: 0 };
const young = location.hash === '#tour16';
Object.assign(rpcMocks, {
  app_tour: () => ({ on: true, off: [], reward: 2, contacts: false, exam_soon_days: 45, exam_days: null, school: false, avatar: null, under16: young, age: young ? 'u13' : '16_17', quests }),
  app_tour_quiz: () => ({ kind: 'mcq', subject: '9702', questions: [mcq(0), mcq(1), mcq(2)] }),
  app_tour_round: () => ({ ok: true, subject: '9702', bot: { name: 'Practice bot', avatar: '🤖', is_bot: true }, plan: [{ ok: true, ms: 10 }, { ok: false, ms: 10 }, { ok: false, ms: 9000 }], questions: [mcq(0), mcq(1), mcq(2)] }),
  app_tour_round_done: () => { quests = { ...quests, round: true }; return { mine: 3, theirs: 1, quests }; },
  app_tour_chest: () => { quests = { ...quests, chest: true, credits: 2 }; return { ok: true, credits: 2, balance: 5, quests }; },
  app_set_look: () => { quests = { ...quests, avatar: true }; return { ok: true }; }, app_tip_sync: () => ({ ok: true }), app_log_events: () => ({ saved: 1 }),
  app_username_check: ({ p_username }) => ({ ok: !!p_username, message: null, suggestions: ['steady_orbit', 'quiet_comet'] }),
  app_tips: () => ({ on: true, v: 1, config: { ...cfg, limits: { ...cfg.limits, quiet_from: 24, quiet_to: 0 } }, weights: {}, state: {},
    facts: { uid: 'x', account_days: 5, sets: 5, study_days: 3, away: 0, friends: 0, school_set: false, exam_set: false, exam_days: null, set_done_today: true, last_set_pct: 80, busy: false, tips_off: false, slot_used_today: false, under16: false, exam_today: false, held: false, streak: 0 } }),
  app_tips_unhide: () => ({ ok: true, back: 2, state: {} }),
  admin_tips: () => ({ config: cfg, weights: {}, tour_config: { on: true, off: [], reward: 2, invite_contacts: false, exam_soon_days: 45 }, tips: [{ tip: 'mistakes', shown: 120, opened: 40, closed: 9, used_first: 30, shown_first: 100, used_without: 4, held_back: 25 }],
    back: [{ held: false, students: 200, back7: 90, first_quiz: 160, with_school: 80, with_friend: 60 }, { held: true, students: 22, back7: 8, first_quiz: 18, with_school: 7, with_friend: 5 }], tour: [{ stop: 'end', n: 150, avg_secs: 170 }, { stop: 'invite', n: 50, avg_secs: 60 }], stages: { steady: 40, quiet: 12 }, moves: [] }),
});
const profile = { user_id: 'p1', username: 'sara_k', subjects: ['9702'], under16: young, age_range: young ? 'u13' : '16_17' };
const go = () => {};
function App() {
  const [r] = useState(location.hash.slice(1));
  useEffect(() => { if (r.startsWith('tour')) openTour({ uid: 'p1', profile, subject: '9702' }); }, []);
  if (r === 'setup') return <Setup profile={{ user_id: 'p1' }} onDone={async () => {}} />;
  const wrap = (x) => <main class="page"><div class="screen">{x}</div></main>;
  if (r === 'tip') return wrap(<><section class="card"><h2>Goal done</h2><p>The Start card sits here.</p><button type="button" class="btn">Start another</button></section><TipSlot uid="p1" subject="9702" subjectName="Physics" setDone streak={0} examDays={null} go={go} /></>);
  if (r === 'help') return wrap(<HelpExtras uid="p1" profile={profile} subject="9702" go={go} />);
  if (r === 'settings') return wrap(<TipSettings uid="p1" off={false} onToggle={go} />);
  if (r === 'admin') return wrap(<AdminTips />);
  return null;
}
setNudgeUser('p1', new Date(Date.now() - 5 * 86400e3));
render(h(App), document.getElementById('app'));
