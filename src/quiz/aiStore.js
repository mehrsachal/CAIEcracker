// AI checks that run in the background (B1). The student keeps going while a check runs; results land here
// and every screen that shows marks (marking block, Mark your answers, result screen) reads from this store.
// The server allows one running check per student, so checks queue and run one at a time.
// If the quiz was saved before a check finished, the finished check is attached to the saved attempt.
import { aiCheck, aiRecheck, attachAiCheck } from '../api.js';

let checks = {};          // past_question_id -> { state, id, result, error, code, recheck, refused, message, cost }
let queue = [];
let running = false;
let session = null;       // { id, pids:Set } once the quiz is saved
let creditsCb = null;
const listeners = new Set();

const emit = () => listeners.forEach((fn) => { try { fn(checks); } catch (_) { /* a listener must not break others */ } });
const put = (pid, patch) => { checks = { ...checks, [pid]: { ...(checks[pid] || {}), ...patch } }; emit(); };

export const aiGet = (pid) => checks[pid] || null;
export const aiAll = () => checks;
export function aiSubscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function aiSetCredits(fn) { creditsCb = fn; }
export const aiPending = () => Object.values(checks).filter((c) => c && (c.state === 'queued' || c.state === 'running')).length;

/** New quiz: forget the last quiz's checks. A resumed quiz keeps nothing either (photos are never stored). */
export function aiReset() { checks = {}; queue = []; session = null; emit(); }

/** Queue an AI check. body = { past_question_id, answer_text, photos }. */
export function aiQueue(pid, body) {
  const cur = checks[pid];
  if (cur && (cur.state === 'queued' || cur.state === 'running')) return;
  put(pid, { state: 'queued', error: null, code: null, result: null, id: null, refused: false });
  queue.push({ pid, body, tries: 0 });
  pump();
}

async function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  put(job.pid, { state: 'running' });
  try {
    const r = await aiCheck(job.body);
    if (r.credits != null) creditsCb?.(r.credits);
    if (r.refused) put(job.pid, { state: 'refused', message: r.message, result: r.result || null, refunded: r.refunded });
    else { put(job.pid, { state: 'done', id: r.check_id, result: r.result }); await attach(job.pid); }
  } catch (e) {
    if (e.credits != null) creditsCb?.(e.credits);
    if (e.code === 'ai_busy' && job.tries < 2) {
      job.tries++;
      put(job.pid, { state: 'queued' });
      setTimeout(() => { queue.unshift(job); running = false; pump(); }, 6000);
      return;
    }
    put(job.pid, { state: 'error', error: e.message, code: e.code });
  }
  running = false;
  pump();
}

/** Free re-check (B5): once per check, the server enforces it. */
export async function aiRecheckFor(pid) {
  const cur = checks[pid];
  if (!cur || cur.state !== 'done' || !cur.id || cur.recheck) return;
  const firstId = cur.id;
  put(pid, { recheck: { state: 'running' } });
  try {
    const r = await aiRecheck(firstId);
    if (r.refused) { put(pid, { recheck: { state: 'refused', message: r.message } }); return; }
    put(pid, { id: r.check_id, result: r.result, recheck: { state: 'done', first_marks: r.first_marks, first_id: firstId } });
    await attach(pid);
  } catch (e) {
    // The server keeps the free re-check when an attempt fails, so the button stays.
    put(pid, { recheck: e.code === 'recheck_used' || e.code === 'recheck_expired' ? { state: 'used', message: e.message } : { state: 'error', message: e.message } });
  }
}

/**
 * Called once the quiz is saved, with every written part (they can still take an AI mark or a re-check) and
 * the check ids that were already saved with the quiz. Checks that finished in between are attached now.
 */
export function aiBindSession(sessionId, pids, sent = {}) {
  session = { id: sessionId, pids: new Set(pids) };
  pids.forEach((pid) => { const c = checks[pid]; if (c?.state === 'done' && c.id && sent[pid] !== c.id) attach(pid); });
}

async function attach(pid) {
  if (!session || !session.id || !session.pids.has(pid)) return;
  const c = checks[pid];
  if (!c?.id) return;
  try {
    const r = await attachAiCheck(session.id, pid, c.id);
    put(pid, { attached: r });
  } catch (e) {
    put(pid, { attachError: e.message });
  }
}
