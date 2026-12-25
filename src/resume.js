// In-progress sessions are kept on the device so a student can resume within 12 hours.
// Lives outside Player.jsx so Home can show "Continue" without loading the quiz player's code.
export const RESUME_KEY = 'cc.inprogress';
export function loadResume() {
  try {
    const r = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null');
    if (!r || !r.cfg || !Array.isArray(r.questions) || Date.now() - (r.savedAt || 0) > 11.5 * 3600e3) return null;
    return r;
  } catch (_) { return null; }
}
export const clearResume = () => { try { localStorage.removeItem(RESUME_KEY); } catch (_) { /* ignore */ } };
