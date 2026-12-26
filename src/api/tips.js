// Walkthrough and tip engine: thin wrappers over the server's app_* and admin_* calls.
import { sb } from '../api.js';

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(error.message || String(error));
  return data;
}
export const loadTips = (v = 0) => rpc('app_tips', { p_v: v });
export const syncTips = (p) => rpc('app_tip_sync', { p });
export const unhideTips = () => rpc('app_tips_unhide');
export const loadTour = () => rpc('app_tour');
export const tourQuiz = (subjects) => rpc('app_tour_quiz', { p_subjects: subjects });
export const tourRound = () => rpc('app_tour_round');
export const tourRoundDone = (choices) => rpc('app_tour_round_done', { p_choices: choices });
export const tourChest = () => rpc('app_tour_chest');
export const adminTips = { load: (days = 30) => rpc('admin_tips', { p_days: days }), save: (p) => rpc('admin_save_tips', { p }) };
