// Admin-only marketing calls and the calendar maths (loaded with Admin > Marketing only).
import { sb } from '../api.js';

const DAY = 86400000;
const rpc = async (name, args) => { const { data, error } = await sb.rpc(name, args); if (error) throw new Error(error.message); return data; };
export const adminMk = {
  load: () => rpc('admin_marketing'),
  saveCampaign: (p) => rpc('admin_mk_save_campaign', { p }),
  saveBanner: (p) => rpc('admin_mk_save_banner', { p }),
  remove: (what, id) => rpc('admin_mk_delete', { p_what: what, p_id: id }),
  setSetting: (key, value) => rpc('admin_mk_set_setting', { p_key: key, p_value: value }),
  schedule: (key, value, on, note) => rpc('admin_mk_schedule', { p_key: key, p_value: value, p_on: on, p_note: note || null }),
  analytics: (from, to) => rpc('admin_mk_analytics', { p_from: from || null, p_to: to || null }),
};

// Bars for the campaign calendar: position and width in percent of the window.
export function ganttBars(items, from, to) {
  const a = new Date(from).getTime(); const b = new Date(to).getTime() + DAY; const span = b - a;
  return (items || []).map((it) => {
    const s = Math.max(new Date(it.start).getTime(), a); const e = Math.min(new Date(it.end).getTime() + DAY, b);
    if (e <= a || s >= b) return null;
    return { ...it, left: ((s - a) / span) * 100, width: Math.max(((e - s) / span) * 100, 0.8) };
  }).filter(Boolean);
}
