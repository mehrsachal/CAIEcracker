// The first walkthrough's stops, in order: a real win first, then people, then everything else in a few seconds each
// (Sachal, 26 Dec: "cover all features in order of max dopamine generation", "push initial engagement towards solving a
// quiz and adding friends/school"). Left out on purpose: anything paid, share and earn, study aids, teacher tools.
// tips = what a stop introduces, so the tip engine starts later with its second wording; used = tried here by hand.
import { hash } from '../nudges.js';
export const STOPS = [
  { id: 'first_q', kind: 'do', title: "Let's get one right", line: 'Pick the answer you think is right.' },
  { id: 'set_done', kind: 'do', title: 'Your first badge', line: 'You finished a set. Your streak starts today.' },
  { id: 'classmates', kind: 'do', title: 'Find your classmates', line: 'Add your school to see who else is here.', tips: ['school_add'] },
  { id: 'invite', kind: 'do', title: 'Study with a friend', line: 'Send your link, or give them your code to type.', tips: ['friend_add'] },
  { id: 'avatar', kind: 'do', title: 'Pick your look', line: 'Choose an avatar. Change it any time.' },
  { id: 'round', kind: 'do', title: 'Beat the practice bot', line: 'Three quick questions. Bots are always marked.', used: ['vs_bot'] },
  { id: 'chest', kind: 'do', title: 'Open your chest', line: 'Three quests done. Here are 2 credits.', used: ['quests'] },
  { id: 'group', kind: 'do', title: 'Your weekly group', line: 'Practice moves you up. Bots are marked.', tips: ['leaderboard'] },
  { id: 'compete', kind: 'cards', where: 'Compete', title: 'Play', rows: [
    { icon: 'swords', name: 'Duels', line: 'Same questions for you and a friend.', tips: ['duel_friend'], who: 'all' },
    { icon: 'zap', name: 'Live arena', line: 'Ten quick questions against another student.', tips: ['arena'], who: '16+' },
    { icon: 'target', name: 'Boss question', line: 'One hard question a week. One try.', tips: ['boss'], who: 'all' },
  ] },
  { id: 'practice', kind: 'cards', where: 'Practice', title: 'Practise', rows: [
    { icon: 'practice', name: 'Topics', line: 'Pick any topic. See how strong you are.', tips: ['topics'], who: 'all' },
    { icon: 'clock', name: 'Timed papers', line: 'A full paper, then the mark scheme.', tips: ['timed_paper'], who: 'all' },
    { icon: 'review', name: 'Mistakes', line: 'Questions you missed, ready to try again.', tips: ['mistakes'], who: 'all' },
    { icon: 'zap', name: 'Drills', line: 'One minute on units, graphs or definitions.', tips: ['drills'], who: 'all' },
    { icon: 'check', name: 'Answer checks', line: 'See which marks a written answer earned.', tips: ['ai_check'], who: 'all' },
    { icon: 'chart', name: 'Predicted grade', line: 'Shows after your first timed paper.', tips: ['grade'], who: 'all' },
  ] },
  { id: 'learn', kind: 'cards', where: 'Learn', title: 'Plan your day', rows: [
    { icon: 'calendar', name: 'Exam date and plan', line: 'Counts down and picks your next topic.', tips: ['exam_date', 'study_plan'], who: 'all' },
    { icon: 'flame', name: 'Quests and goal', line: 'Three small quests and a minutes goal, daily.', tips: ['daily_goal'], who: 'all' },
    { icon: 'clock', name: 'Focus timer', line: 'Study time off the app counts too.', tips: ['focus_timer'], who: 'all' },
    { icon: 'paper', name: 'Topic guide', line: 'Notes and mark schemes for the topic.', tips: [], who: 'all' },
  ] },
  { id: 'me', kind: 'cards', where: 'Me', title: 'Your page', rows: [
    { icon: 'me', name: 'Profile', line: 'Your badges, bio and study grid.', tips: [], who: 'all' },
    { icon: 'share', name: 'Share picture', line: 'Your progress on one card.', tips: ['share_card'], who: 'all' },
    { icon: 'coin', name: 'Credits', line: 'Earned by practising. Used for answer checks.', tips: [], who: 'all' },
    { icon: 'heart', name: 'Parent report', line: 'A private weekly page, if you want one.', tips: ['parent_report'], who: 'all' },
  ] },
  { id: 'friends', kind: 'cards', where: 'Friends', title: 'Friends', rows: [
    { icon: 'userPlus', name: 'People', line: 'Friends, requests, and your link and QR code.', tips: [], who: 'all' },
    { icon: 'heart', name: 'Feed', line: 'Send kudos for badges, wins and streaks.', tips: [], who: 'all' },
    { icon: 'school', name: 'School', line: 'See how your school did this week.', tips: ['school_page'], who: '16+' },
    { icon: 'friends', name: 'Classes', line: 'Join with the code from your teacher.', tips: [], who: 'all' },
  ] },
  { id: 'help', kind: 'cards', title: 'Always there', rows: [
    { icon: 'lifebuoy', name: 'Help', line: 'Ask us, report a problem, or find helplines.', tips: [], who: 'all' },
    { icon: 'plus', name: 'Subjects', line: 'Switch or add one at the top left.', tips: [], who: 'all' },
    { icon: 'gear', name: 'Settings', line: 'Theme, sounds, tips, privacy and your account.', tips: [], who: 'all' },
  ] },
];

// Exams close: study stops come right after the first win, games move back.
export const EXAM_SOON = ['first_q', 'set_done', 'practice', 'learn', 'classmates', 'invite', 'avatar', 'round', 'chest', 'group', 'compete', 'me', 'friends', 'help'];

// The stops this student gets: Admin's switched-off ones out, then the order.
export function stopsFor({ off = [], examDays = null, soonDays = 45 } = {}) {
  const soon = examDays != null && examDays >= 0 && examDays <= soonDays;
  const list = soon ? EXAM_SOON.map((id) => STOPS.find((s) => s.id === id)) : STOPS;
  return list.filter((s) => !off.includes(s.id) || s.id === 'first_q' || s.id === 'set_done');
}
export const rowsFor = (stop, under16) => (stop.rows || []).filter((r) => r.who === 'all' || !under16);

// Where the student is, kept on this phone. Closing the app keeps the place for 30 minutes; after that it counts as
// left, and only Help offers it again.
const KEY = 'cc.tour';
const HALF_HOUR = 30 * 60000;
export function readTour(uid) { try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s && s.uid === hash(String(uid)) ? { ...s, uid } : null; } catch (_) { return null; } }
export function writeTour(s) { try { localStorage.setItem(KEY, JSON.stringify({ ...s, uid: hash(String(s.uid)) })); } catch (_) { /* private mode */ } }
export function shouldResume(uid, now = Date.now()) {
  const s = readTour(uid);
  return !!s && !s.end && !s.left && now - s.at < HALF_HOUR;
}
