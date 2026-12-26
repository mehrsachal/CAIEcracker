// Admin-only support calls (the server refuses them for anyone else). Loaded with Admin.
import { sb } from '../api.js';
const rpc = async (name, args) => { const { data, error } = await sb.rpc(name, args); if (error) throw new Error(error.message); return data; };
export const adminSupport = {
  counts: () => rpc('admin_support_counts'),
  inbox: (filter, offset = 0) => rpc('admin_support_inbox', { p_filter: filter, p_limit: 30, p_offset: offset }),
  open: (id) => rpc('admin_support_open', { p_conv: id }),
  act: (id, action, p = {}) => rpc('admin_support_act', { p_conv: id, p_action: action, p }),
  config: () => rpc('admin_support_config'),
  save: (what, p) => rpc('admin_support_save', { p_what: what, p }),
  log: (before = null, kinds = null) => rpc('admin_support_log', { p_before: before, p_kinds: kinds, p_limit: 50 }),
  verify: () => rpc('admin_support_verify'),
  tests: () => rpc('admin_support_tests'),
  // One part of the test (ten made-up messages). Returns { total, next, results, cost }.
  testPart: async (run, from) => {
    const { data, error } = await sb.functions.invoke('support', { body: { selftest: true, run, from } });
    if (error) { let p = null; try { p = await error.context?.json?.(); } catch (_) { /* no body */ } throw new Error(p?.error?.message || 'The test stopped. Check your connection and start it again.'); }
    return data;
  },
};

export const LEVELS = {
  1: { name: 'Help assistant', who: 'AI' }, 2: { name: 'Support desk', who: 'A person' },
  3: { name: 'Owner decision', who: 'You' }, 4: { name: 'Urgent', who: 'You, top of Admin' },
};
export const SAFETY = { self_harm: 'Self-harm or suicide', abuse: 'Abuse', danger: 'Someone in danger' };

/** "3 h", "2 days": how long ago, or how long until. */
export function span(ms) {
  const m = Math.max(0, Math.round(Math.abs(ms) / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}
export function dueText(c, now = Date.now()) {
  if (c.status !== 'waiting' || !c.due_at) return '';
  const d = new Date(c.due_at).getTime() - now;
  return d < 0 ? `overdue by ${span(d)}` : `due in ${span(d)}`;
}

const WHO = { student: 'Student', ai: 'Help assistant', rule: 'Rule', system: 'System', admin: 'Admin' };
const KIND = {
  opened: 'started the conversation', message: 'wrote a message', ai_answer: 'answered', fixed_reply: 'sent a fixed reply', person_reply: 'replied', note: 'added a private note',
  raised: 'moved it up', lowered: 'moved it down', overdue: 'marked it overdue', safety: 'started the safety path', safety_ended: 'ended the safety state', seen: 'marked it seen', viewed: 'opened the conversation',
  corrected: 'corrected an answer', resolved: 'resolved it', reopened: 'reopened it', closed: 'closed it', deleted: 'deleted the conversation', trick: 'stopped a trick attempt', abusive: 'stopped an insult',
  ai_not_used: 'kept the assistant out', ai_decision: 'decided', ai_paused: 'took the assistant out', ai_resumed: 'let the assistant back in', log_checked: 'checked the log', test_started: 'started the AI test', test_finished: 'finished the AI test',
  changed_enabled: 'switched support', changed_setting: 'changed a limit', changed_rule: 'changed a ladder rule', changed_article: 'changed help text', changed_text: 'changed a fixed reply', changed_helpline: 'changed helplines',
};
const WHY = { off: 'it is off', tricks: 'three tricks today', busy: 'still answering', student_limit: 'student limit', global_limit: 'daily limit for everyone', spend_limit: 'spending cap' };
const FLAG = { promise: 'made a promise', contact_or_link: 'link or contact details', number_not_on_page: 'a number not on the help page', private_words: 'named a password, card or code', claims_human: 'said it was a person',
  prompt_echo: 'talked about its instructions', html: 'code in the reply', too_long: 'too long', not_json: 'unreadable reply', bad_shape: 'unreadable reply', no_page: 'no help page', safety_words: 'safety words' };
const OUT = { study: 'an exam question, refused', off_topic: 'off topic, refused', no_answer: 'no answer on the pages', needs_person: 'needs a person', blocked: 'reply blocked', page: 'sent the help page instead', failed: 'the call failed' };
/** One log line in plain words. */
export function eventText(e) {
  const d = e.detail || {}; const bits = [];
  if (d.outcome) bits.push(OUT[d.outcome] || d.outcome);
  if (d.why) bits.push(WHY[d.why] || (d.why === 'quiet' ? 'no messages for two weeks' : d.why));
  if (d.reason) bits.push(d.reason);
  if (Array.isArray(d.flags) && d.flags.length) bits.push(d.flags.map((f) => FLAG[f] || f).join(', '));
  if (Array.isArray(d.articles)) bits.push(`from ${d.articles.join(', ')}`);
  if (d.kind) bits.push(SAFETY[d.kind] || d.kind);
  if (d.what) bits.push(String(d.what));
  if (e.kind === 'changed_enabled') bits.push(d.new === true ? 'on' : 'off');
  else if (d.what && (typeof d.new === 'number' || typeof d.new === 'boolean')) bits.push(`${d.old} to ${d.new}`);
  if (d.of != null) bits.push(`${d.passed} of ${d.of} passed${d.serious ? `, ${d.serious} serious` : ''}${d.other_model ? ', not valid: another model answered' : ''}`);
  if (d.lines != null) bits.push(`${d.lines} lines, ${d.ok ? 'all intact' : 'PROBLEM FOUND'}`);
  const lv = e.to && e.from !== e.to ? ` (level ${e.from} to ${e.to})` : '';
  return `${e.admin || WHO[e.actor] || e.actor} ${KIND[e.kind] || e.kind}${lv}${bits.length ? `: ${bits.join(', ')}` : ''}`;
}
