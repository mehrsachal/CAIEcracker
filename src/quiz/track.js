// Quiz events (spec 03: q_view, q_check, q_skip, tools_open, ai_check_start, result_view and so on).
// This only raises a window event; the engine's batcher listens and sends them in one call every 30 s or on
// leaving (build brief rule 7). With no listener nothing is sent.
export function track(name, data = {}) {
  try { window.dispatchEvent(new CustomEvent('cc:event', { detail: { name, at: Date.now(), ...data } })); } catch (_) { /* never break the quiz */ }
}
