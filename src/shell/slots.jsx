// Slots other helpers fill. Each one is a single line: point it at your own file and export name.
// Props and data shapes are described in src/screens/SHELL.md. Keep the shell's placeholders working
// until your file exists, so the app never shows a blank tab.
import { lazyScreen } from './lazy.jsx';

// ---- Tabs (social helper: src/screens/Friends*.jsx, Me*.jsx) ----
export const FriendsScreen = lazyScreen(() => import('./placeholders.jsx'), 'FriendsPlaceholder', 'list');
export const MeScreen = lazyScreen(() => import('./placeholders.jsx'), 'MePlaceholder', 'list');

// ---- Full-screen live arena, route #/arena (arena helper). Realtime connects only inside this screen. ----
export const ArenaScreen = lazyScreen(() => import('./placeholders.jsx'), 'ArenaPlaceholder', 'list');

// ---- Screens the shell already has (lazy, with skeleton and error state) ----
export const ProgressScreen = lazyScreen(() => import('../screens/Progress.jsx'), 'Progress', 'list');
export const PapersView = lazyScreen(() => import('../screens/Papers.jsx'), 'Papers', 'list');

// ---- Home (engine helper) ----
// HOME_DATA: null, or (ctx) => Promise<home_v1 payload>. Called once after Home paints, on idle, never before.
// ctx = { user, profile, subject }. The result is cached on the device and shown first next time.
export const HOME_DATA = null;
// TODAY_SET: null, or (home, ctx) => cfg for onStart (see SHELL.md). null uses the shell's simple set.
export const TODAY_SET = null;
// Study plan sheet body, opened from the countdown tile. Props: { home, go, onClose, onStart }.
export const StudyPlanBody = lazyScreen(() => import('./placeholders.jsx'), 'StudyPlanPlaceholder', 'list');

// ---- Practice (engine helper for data, schools helper for drills) ----
// PRACTICE_DATA: null, or (subject, ctx) => Promise<practice_v1 payload>. Called after Practice paints.
export const PRACTICE_DATA = null;
// DRILLS: null hides the Drills segment. Otherwise { has: (subject) => boolean, View: lazy component }.
// View props: { subject, onStartDrill, go }.
export const DRILLS = null;
