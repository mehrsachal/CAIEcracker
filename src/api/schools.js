// Teachers, classes, class credits, vouchers, honest billing and practical drills (group E).
// Thin wrappers over the app_* / admin_* RPCs plus the pure helpers the screens and tests share.
import { sb } from '../api.js';

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}
const rpc = async (name, args) => check(await sb.rpc(name, args));

async function invoke(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let payload = null;
    try { payload = await error.context?.json?.(); } catch (_) { /* no body */ }
    const err = new Error(payload?.error?.message || 'Something went wrong. Please try again.');
    err.code = payload?.error?.code;
    throw err;
  }
  return data;
}

export const newRequestId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

// ---------- schools (search comes from the social helper's app_school_search) ----------
export async function searchSchools(q, country = null) {
  if (!q || q.trim().length < 2) return [];
  try { return (await rpc('app_school_search', { p_query: q.trim(), p_country: country })) || []; } catch (_) { return []; }
}

// ---------- teachers ----------
export const teacherMe = () => rpc('app_teacher_me');
export const teacherApply = ({ fullName, schoolId = null, schoolName = null, schoolEmail = null, subjects = [] }) =>
  rpc('app_teacher_apply', { p_full_name: fullName, p_school_id: schoolId, p_school_name: schoolName, p_school_email: schoolEmail, p_subjects: subjects });

export const PROOF_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;
export function proofProblem(file) {
  if (!file) return 'Pick a file.';
  if (!PROOF_TYPES[file.type]) return 'Use a photo (JPG, PNG or WebP) or a PDF.';
  if (file.size > PROOF_MAX_BYTES) return 'That file is bigger than 5 MB. Try a smaller photo.';
  return null;
}
// Uploads into teacher-proof/<your id>/<kind>-<random>.<ext> (only admins can read it), then records it.
export async function uploadProof(kind, file) {
  const problem = proofProblem(file);
  if (problem) throw new Error(problem);
  const { data } = await sb.auth.getSession();
  const uid = data?.session?.user?.id;
  if (!uid) throw new Error('Sign in first.');
  const path = `${uid}/${kind}-${newRequestId().replace(/-/g, '').slice(0, 20)}.${PROOF_TYPES[file.type]}`;
  const up = await sb.storage.from('teacher-proof').upload(path, file, { contentType: file.type, upsert: false });
  if (up.error) throw new Error('The upload did not work. Please try again.');
  return rpc('app_teacher_add_doc', { p_kind: kind, p_path: path });
}
export const requestModeration = () => rpc('app_teacher_request_moderation');

// ---------- classes (teacher) ----------
export const teacherClasses = () => rpc('app_teacher_classes');
export const createClass = (name, subject = null) => rpc('app_class_create', { p_name: name, p_subject: subject || null });
export const updateClass = (id, { name = null, archived = null } = {}) => rpc('app_class_update', { p_class: id, p_name: name, p_archived: archived });
export const makeClassCode = (id, kind, hours = 72, uses = null) => rpc('app_class_code', { p_class: id, p_kind: kind, p_hours: hours, p_uses: uses });
export const makeClassCodes = (id, count) => rpc('app_class_codes_bulk', { p_class: id, p_count: count });
export const revokeClassCode = (code) => rpc('app_class_revoke_code', { p_code: code });
export const classMembers = (id) => rpc('app_class_members', { p_class: id });
export const removeFromClass = (id, users) => rpc('app_class_remove', { p_class: id, p_users: users });
export const fundPool = (amount, requestId = newRequestId()) => rpc('app_teacher_fund_pool', { p_amount: amount, p_request: requestId });
export const allocateCredits = (classId, users, each, note, requestId = newRequestId()) =>
  rpc('app_teacher_allocate', { p_class: classId, p_users: users && users.length ? users : null, p_each: each, p_note: note || null, p_request: requestId });
export const poolHistory = () => rpc('app_teacher_pool_history', { p_limit: 30 });
export function classJoinLink(code) { return `${location.origin}${location.pathname}#/classes?code=${encodeURIComponent(code)}`; }

// ---------- classes (student) ----------
export const joinClass = (code) => rpc('app_class_join', { p_code: code });
export const myClasses = () => rpc('app_my_classes');
export const leaveClass = (id) => rpc('app_class_leave', { p_class: id });
export const JOIN_REASON = {
  unknown: "We couldn't find that code. Check the letters and try again.",
  expired: 'That code has run out. Ask your teacher for a new one.',
  closed: 'That class is closed now.',
  full: 'That class is full. Ask your teacher.',
  own_class: 'This is your own class.',
};
export const normaliseCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- vouchers ----------
export const redeemVoucher = (code) => rpc('app_redeem_voucher', { p_code: code });
export const myDiscount = () => rpc('app_my_discount');
export const VOUCHER_REASON = {
  unknown: "That code doesn't work. Check the letters and try again.",
  confirm_email: 'Confirm your email address first, then try the code again.',
  not_yet: "This code can't be used yet.",
  expired: 'This code has ended.',
  used_up: 'This code has been used up.',
  already: "You've already used this code.",
  new_only: 'This code is for new accounts only.',
};

// ---------- honest billing ----------
export const cancelPlan = () => invoke('billing', { action: 'cancel' });
const DAY = 86400000;
// When to show the renewal reminder: an active plan, not already ending, renewing within the reminder window.
export function renewalInfo(me, now = Date.now()) {
  const sub = me?.subscription;
  const days = Number(me?.settings?.renewal_reminder_days ?? 3);
  if (!sub || !['active', 'trialing', 'past_due'].includes(sub.status) || !sub.current_period_end) return null;
  const end = new Date(sub.current_period_end).getTime();
  if (!Number.isFinite(end) || end < now) return null;
  const left = Math.ceil((end - now) / DAY);
  return { end, left, ending: !!sub.cancel_at_period_end, due: !sub.cancel_at_period_end && days > 0 && left <= days, planId: sub.plan_id };
}
export function rupeeHint(cents, currency, rate) {
  const r = Number(rate);
  if (String(currency).toLowerCase() !== 'usd' || !(r > 0) || !(cents > 0)) return null;
  const rs = Math.round((cents / 100) * r / 10) * 10;
  return `about Rs ${rs.toLocaleString('en-PK')}`;
}

// ---------- practical drills ----------
export const DRILL_SUBJECTS = ['9702', '9701', '9700', '5054', '5070', '5090'];
export const DRILL_FORMATS = {
  label: { name: 'Name the parts', how: 'Tap each number and pick its name.' },
  mistake: { name: 'Spot the mistakes', how: 'Tap every mistake in the picture.' },
  audit: { name: 'Graph and table check', how: 'Tap each number and pick what is wrong there.' },
  order: { name: 'Put in order', how: 'Move the steps into the right order.' },
};
export const loadDrills = (subject = null) => rpc('app_drills', { p_subject: subject });
export const loadDrill = (id) => rpc('app_drill', { p_id: id });
export const sendDrillAttempt = (id, missed, timeMs) => rpc('app_drill_attempt', { p_drill: id, p_missed: missed, p_time_ms: timeMs });
export const drillFocus = (limit = 5, subject = null) => rpc('app_drill_focus', { p_limit: limit, p_subject: subject });

export function drillItems(format, spec) {
  const list = format === 'label' ? spec?.pins : format === 'order' ? spec?.steps : spec?.spots;
  return Array.isArray(list) ? list : [];
}
// label and audit: answers = { itemId: chosenText }
export function gradeChoices(format, spec, answers) {
  return drillItems(format, spec).filter((p) => (answers || {})[p.id] !== p.answer).map((p) => p.id);
}
// mistake: taps = [{x, y}] in 0..1; a spot counts as found if any tap lands inside its radius.
export function spotsFound(spec, taps) {
  return drillItems('mistake', spec).filter((s) => (taps || []).some((t) => Math.hypot(t.x - s.x, t.y - s.y) <= (s.r || 0.08))).map((s) => s.id);
}
export function gradeMistakes(spec, taps) {
  const found = new Set(spotsFound(spec, taps));
  return drillItems('mistake', spec).filter((s) => !found.has(s.id)).map((s) => s.id);
}
// order: a step is right when it sits in its own place.
export function gradeOrder(spec, orderIds) {
  return drillItems('order', spec).filter((s, i) => orderIds[i] !== s.id).map((s) => s.id);
}
export function shuffle(list, rand = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export function choiceOptions(format, spec) {
  if (format === 'audit') return Array.isArray(spec?.options) ? spec.options.slice() : [];
  const answers = drillItems('label', spec).map((p) => p.answer);
  return [...new Set([...answers, ...(Array.isArray(spec?.extra) ? spec.extra : [])])].sort((a, b) => a.localeCompare(b));
}
// Same rule as the database check: a plain SVG with no scripts, embedded pages or web links.
const SVG_BAD = /(<script|<foreignobject|<iframe|<embed|<object|<use[^>]+href\s*=\s*["']?(https?:|\/\/|data:)|\son[a-z]+\s*=|javascript:|(xlink:)?href\s*=\s*["']?(https?:|\/\/))/i;
export function svgProblem(svg) {
  if (!svg) return 'Pick an SVG file.';
  if (new Blob([svg]).size > 150000) return 'The picture is over 150 KB. Simplify it first.';
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg)) return 'That is not an SVG picture.';
  if (SVG_BAD.test(svg)) return 'The picture has scripts or web links. Remove them first.';
  return null;
}
export { BADGE, SPOT_R, spotGeom, svgTextBoxes } from './drillGeom.js';

// Shown through <img>, which never runs scripts or loads anything from the web.
export const svgSrc = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg || '')}`;
export function svgRatio(svg) {
  const m = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg || '');
  const w = m ? Number(m[1]) : 4; const h = m ? Number(m[2]) : 3;
  return w > 0 && h > 0 ? h / w : 0.75;
}

// ---------- admin ----------
export const adminSchools = {
  teachers: (status = 'pending') => rpc('admin_teachers', { p_status: status }),
  decide: (user, status, note, letterheadOk, idOk) => rpc('admin_teacher_decide', { p_user: user, p_status: status, p_note: note || null, p_letterhead_ok: !!letterheadOk, p_id_ok: !!idOk }),
  docsDeleted: (paths) => rpc('admin_teacher_docs_deleted', { p_paths: paths }),
  leftoverDocs: () => rpc('admin_teacher_leftover_docs'),
  setClassLimit: (user, limit) => rpc('admin_teacher_set_limit', { p_user: user, p_limit: limit }),
  teacherClasses: (user) => rpc('admin_teacher_classes', { p_user: user }),
  grantPool: (user, amount, note) => rpc('admin_teacher_pool_grant', { p_user: user, p_amount: amount, p_note: note || null }),
  poolHistory: (user) => rpc('admin_teacher_pool_history', { p_user: user }),
  moderators: (status = 'pending') => rpc('admin_moderators', { p_status: status }),
  decideModerator: (school, user, status) => rpc('admin_moderator_decide', { p_school: school, p_user: user, p_status: status }),
  vouchers: () => rpc('admin_vouchers'),
  saveVoucher: (v) => rpc('admin_voucher_save', { p: v }),
  voucherRedemptions: (id) => rpc('admin_voucher_redemptions', { p_voucher: id }),
  drills: (subject = null) => rpc('admin_drills', { p_subject: subject }),
  drill: (id) => rpc('app_drill', { p_id: id }),
  saveDrill: (d) => rpc('admin_drill_save', { p: d }),
  deleteDrill: (id) => rpc('admin_drill_delete', { p_id: id }),
  settings: () => rpc('admin_schools_settings'),
  setSetting: (key, value) => rpc('admin_schools_set_setting', { p_key: key, p_value: value }),
  // Proof files: admins read them through a short signed link, and delete them after deciding.
  proofUrl: async (path) => {
    const { data, error } = await sb.storage.from('teacher-proof').createSignedUrl(path, 300);
    if (error) throw new Error('Could not open the file.');
    return data.signedUrl;
  },
  removeProofs: async (paths) => {
    if (!paths?.length) return { marked: 0, leftover: [] };
    const { error } = await sb.storage.from('teacher-proof').remove(paths);
    if (error) throw new Error('Could not delete the files. They will be deleted next time you open this page.');
    return rpc('admin_teacher_docs_deleted', { p_paths: paths });
  },
};
