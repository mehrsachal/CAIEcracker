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
  // Every other feature, by where it lives: icons and names only (design review: no lists to read). A name alone doesn't
  // count as introduced, so the tip engine still explains each one when it fits.
  { id: 'where', kind: 'where', title: 'Where things are', line: 'Help is always top right.', places: [
    { tab: 'home', items: [
      { icon: 'flame', name: 'Daily quests', tips: ['daily_goal'] }, { icon: 'calendar', name: 'Study plan', tips: ['exam_date', 'study_plan'] },
      { icon: 'clock', name: 'Focus timer', tips: ['focus_timer'] }, { icon: 'eye', name: 'Topic guide', tips: [] } ] },
    { tab: 'practice', items: [
      { icon: 'practice', name: 'Topics', tips: ['topics'] }, { icon: 'paper', name: 'Papers', tips: ['timed_paper'] }, { icon: 'review', name: 'Mistakes', tips: ['mistakes'] },
      { icon: 'zap', name: 'Drills', tips: ['drills'] }, { icon: 'check', name: 'Answer checks', tips: ['ai_check'] } ] },
    { tab: 'arena', items: [
      { icon: 'swords', name: 'Duels', tips: ['duel_friend'] }, { icon: 'zap', name: 'Live arena', tips: ['arena'], who: '16+' }, { icon: 'target', name: 'Boss', tips: ['boss'] },
      { icon: 'trophy', name: 'Leaderboard', tips: ['leaderboard'] } ] },
    { tab: 'friends', items: [
      { icon: 'heart', name: 'Feed', tips: [] }, { icon: 'userPlus', name: 'People', tips: [] }, { icon: 'school', name: 'School', tips: ['school_page'], who: '16+' }, { icon: 'friends', name: 'Classes', tips: [] } ] },
    { tab: 'me', items: [
      { icon: 'chart', name: 'Grade', tips: ['grade'] }, { icon: 'badge', name: 'Badges', tips: [] }, { icon: 'coin', name: 'Credits', tips: [] },
      { icon: 'share', name: 'Share card', tips: ['share_card'] }, { icon: 'paper', name: 'Parent report', tips: ['parent_report'] } ] },
  ] },
];

// Exams close: where to study comes right after the first win, games move back.
export const EXAM_SOON = ['first_q', 'set_done', 'where', 'classmates', 'invite', 'avatar', 'round', 'chest', 'group'];

// The stops this student gets: Admin's switched-off ones out, then the order.
export function stopsFor({ off = [], examDays = null, soonDays = 45 } = {}) {
  const soon = examDays != null && examDays >= 0 && examDays <= soonDays;
  const list = soon ? EXAM_SOON.map((id) => STOPS.find((s) => s.id === id)) : STOPS;
  return list.filter((s) => !off.includes(s.id) || s.id === 'first_q' || s.id === 'set_done');
}
export const itemsFor = (place, under16) => place.items.filter((x) => !under16 || x.who !== '16+');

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
