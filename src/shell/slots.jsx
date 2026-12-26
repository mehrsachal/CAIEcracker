// Slots the feature screens fill. Props and data shapes are described in src/screens/SHELL.md.
// Every screen here is lazy (its own chunk, with a skeleton and an error state).
import { lazyScreen } from './lazy.jsx';
// The engine glue (adapters.js and the engine's RPC module) is its own chunk: Home paints from the boot cache
// and only calls these after paint, so none of it needs to be in the main bundle.
let adapters = null;
export function loadAdapters() { adapters = adapters || import('./adapters.js'); return adapters; }
const homeData = async (ctx) => (await loadAdapters()).homeData(ctx);
const todaySet = async (home, opts) => (await loadAdapters()).todaySet(home, opts);
const nudgeEvent = (kind, n) => { loadAdapters().then((m) => m.nudgeEvent(kind, n)).catch(() => {}); };
const practiceData = async (subject, ctx) => (await loadAdapters()).practiceData(subject, ctx);
const eventSink = (batch) => loadAdapters().then((m) => m.eventSink(batch));
import { setEventSink } from './events.js';

// ---- Tabs: Friends (social, with the arena's Compete inside), Me (social, engine and schools pieces) ----
export const FriendsScreen = lazyScreen(() => import('../screens/FriendsTab.jsx'), 'FriendsTab', 'list');
export const MeScreen = lazyScreen(() => import('../screens/MeTab.jsx'), 'MeTab', 'list');

// ---- Full-screen live arena, route #/arena. Realtime connects only inside this screen. ----
export const ArenaScreen = lazyScreen(() => import('../screens/FriendsTab.jsx'), 'ArenaTab', 'list');
export const ArenaHomeScreen = lazyScreen(() => import('../screens/ArenaHome.jsx'), 'ArenaHome', 'list');
// Duels by link (#/duel/CODE) and a duel in play (#/duelplay/ID), full screen like the arena.
export const DuelScreen = lazyScreen(() => import('../screens/FriendsTab.jsx'), 'DuelTab', 'list');

// ---- Screens the shell already has (lazy, with skeleton and error state) ----
export const ProgressScreen = lazyScreen(() => import('../screens/Progress.jsx'), 'Progress', 'list');
export const PapersView = lazyScreen(() => import('../screens/Papers.jsx'), 'Papers', 'list');
// 60 second warm-up decks (engine), #/warmup.
export const WarmupScreen = lazyScreen(() => import('../engine/warmup.jsx'), 'Warmup', 'list');

// ---- Home (engine) ----
// HOME_DATA: called once after Home paints, on idle, never before; cached on the device.
export const HOME_DATA = homeData;
// TODAY_SET: the engine builds today's set and sends its questions with it.
export const TODAY_SET = todaySet;
// Nudge tap and dismiss counters (server side rest of 7 days per kind).
export const NUDGE_EVENT = nudgeEvent;
// Study plan sheet body, opened from the countdown tile. Props: { home, go, onClose, onStart }.
export const StudyPlanBody = lazyScreen(() => import('../engine/me.jsx'), 'StudyPlanBody', 'list');

// ---- Practice (engine grid data, schools' practical drills plus engine warm-ups) ----
export const PRACTICE_DATA = practiceData;
export const DRILLS = {
  has: () => true,
  View: lazyScreen(() => import('../screens/DrillsTab.jsx'), 'DrillsTab', 'grid'),
};

// ---- Events: the shell's queue sends through the engine's batcher ----
setEventSink(eventSink);
