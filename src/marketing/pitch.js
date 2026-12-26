// Tiny shared state for upgrade prompts, kept out of the sheet so the main bundle stays small (the sheet loads on first use).
import { mayShow, shown } from '../nudges.js';

let open = null;
export const getOpen = () => open;
export function closeUpgrade() { open = null; emit(); }
export function subscribe(f) { subs.add(f); return () => subs.delete(f); }
const subs = new Set();
export const emit = () => subs.forEach((f) => f(open));

let blockedHere = false;
/** Timed papers and support screens switch prompts off while they are open. */
export function setPitchBlocked(b) { blockedHere = !!b; if (b && open) { open = null; emit(); } }

/** Inline result-screen cards (design must-fix): true at most once a day, shared with tips and nudges (nudges.js), and claims the slot. */
export function takeMoment() {
  if (blockedHere) return false;
  if (!mayShow('banner')) return false;
  shown('banner');
  return true;
}

/** Opens the prompt for a feature. `moment` prompts (good_result, last_credit) show at most once a day. */
export function showUpgrade(feature, { page = 'practice', moment = false, blocked = false } = {}) {
  if (blocked || blockedHere) return false;   // timed paper, support screen
  if (moment) { if (!mayShow('banner')) return false; shown('banner'); }
  open = { feature, page, moment };
  emit();
  return true;
}

