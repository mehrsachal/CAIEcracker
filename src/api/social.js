// Social core: profile and privacy, flags, schools, friends, boards, feed and kudos.
// Every call is an app_* / admin_* RPC (security definer, checks the signed-in user). Reads happen when a
// screen opens (no realtime); results are cached briefly in memory so switching segments is instant.
import { sb } from '../api.js';

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}
export const rpc = async (name, args) => check(await sb.rpc(name, args));

// ---------- small read cache (memory, per tab session) ----------
const cache = new Map();
export function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.p;
  const p = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), p });
  return p;
}
export function peek(key) {
  const hit = cache.get(key);
  return hit && hit.value !== undefined ? hit.value : null;
}
async function keep(key, ttlMs, fn) {
  const v = await cached(key, ttlMs, fn);
  const hit = cache.get(key);
  if (hit) hit.value = v;
  return v;
}
export function dropCache(prefix = '') { [...cache.keys()].forEach((k) => { if (k.startsWith(prefix)) cache.delete(k); }); }

// ---------- me and privacy ----------
export const socialMe = (fresh = false) => { if (fresh) dropCache('me'); return keep('me', 60000, () => rpc('app_social_me')); };
export async function saveSocial(patch) { const r = await rpc('app_social_save', { p_patch: patch }); dropCache(''); cache.set('me', { at: Date.now(), p: Promise.resolve(r), value: r }); return r; }
// A paid change sends the price the student saw; the server refuses if it changed (ledger 63).
export async function setUsername(username, price = null) { const r = await rpc('app_set_username', { p_username: username, p_price: price }); dropCache(''); return r; }
export const checkUsername = (username) => rpc('app_username_check', { p_username: username });
export async function setAgeRange(range) { const r = await rpc('app_set_age_range', { p_range: range }); dropCache(''); return r; }
export const basicsNeeded = () => rpc('app_basics_needed');
export async function setFlag(country, hidden = null) { const r = await rpc('app_set_flag', { p_country: country, p_hidden: hidden }); dropCache(''); return r; }

// ---------- schools ----------
export const schoolSearch = (q, country = null) => rpc('app_school_search', { p_query: q, p_country: country });
export const schoolAdd = (name, city, country) => rpc('app_school_add', { p_name: name, p_city: city, p_country: country });
export async function setSchool(id) { const r = await rpc('app_set_school', { p_school: id }); dropCache(''); return r; }
export const schoolPage = (id) => keep(`school:${id}`, 3600000, () => rpc('app_school_page', { p_school: Number(id) }));

// ---------- people ----------
export const userSearch = (q) => rpc('app_user_search', { p_query: q });
export async function friendRequest(username) { const r = await rpc('app_friend_request', { p_username: username }); dropCache('friends'); return r; }
export async function friendRespond(userId, accept) { const r = await rpc('app_friend_respond', { p_user: userId, p_accept: !!accept }); dropCache('friends'); dropCache('me'); return r; }
export async function friendRemove(userId) { const r = await rpc('app_friend_remove', { p_user: userId }); dropCache('friends'); return r; }
export async function blockUser(userId, on = true) { const r = await rpc('app_block', { p_user: userId, p_block: !!on }); dropCache(''); return r; }
export const blockedList = () => rpc('app_blocked_list');
export const REPORT_REASONS = [
  { id: 'rude_name', label: 'Rude or unkind name' },
  { id: 'fake_profile', label: 'Fake profile' },
  { id: 'pretending', label: 'Pretending to be someone else' },
  { id: 'unsafe', label: 'Makes me feel unsafe' },
  { id: 'spam', label: 'Spam' },
  { id: 'wrong_school', label: 'Wrong school name' },
  { id: 'other', label: 'Something else' },
];
export const report = ({ user = null, school = null, reason, context = 'profile' }) =>
  rpc('app_report', { p_user: user, p_school: school, p_reason: reason, p_context: context });
export const friends = (fresh = false) => { if (fresh) dropCache('friends'); return keep('friends', 60000, () => rpc('app_friends')); };
export const suggestions = () => keep('friends:sugg', 300000, () => rpc('app_friend_suggestions'));
export async function setLook({ avatar = null, bio = null, phrase = null, pinned = null, colour = null }) {
  const r = await rpc('app_set_look', { p_avatar: avatar, p_bio: bio, p_phrase: phrase, p_pinned: pinned, p_colour: colour }); dropCache(''); return r;
}
// Same rule as the server's check, shown live so Save turns off before sending (spec 11 section 12).
export function bioProblem(text) {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return null;
  if (raw.length > 80) return 'Keep it to 80 characters.';
  const sq = raw.replace(/[\s._\-\u200b-\u200d\u2060\ufeff]+/g, '').replace(/[013457@$]/g, (c) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' }[c]));
  if (/[a-z0-9]\s*(\.|\(dot\)|\[dot\])\s*[a-z]{2,}/.test(raw) || raw.includes('@') || /https?|www/.test(raw) || raw.replace(/\D/g, '').length >= 7
    || /(instagram|insta|snapchat|snap|whatsapp|whtsapp|telegram|tiktok|discord|facebook|fb|twitter|onlyfans|signal|wechat|imo)/.test(sq)) return 'Links, numbers and handles are not allowed.';
  return null;
}
export const profileView = ({ username = null, user = null }) => rpc('app_profile_view', { p_username: username, p_user: user });
export const publicProfile = (username) => rpc('app_public_profile', { p_username: username });

// Suggestions the student dismissed (×) stay hidden on this device.
export function dismissedSuggestions() { try { return JSON.parse(localStorage.getItem('cc.sugg.dismissed') || '[]'); } catch (_) { return []; } }
export function dismissSuggestion(id) {
  const next = [...new Set([...dismissedSuggestions(), id])].slice(-200);
  try { localStorage.setItem('cc.sugg.dismissed', JSON.stringify(next)); } catch (_) { /* private mode */ }
  return next;
}

// ---------- boards and feed ----------
export const leaderboard = (scope, subject = null) => keep(`board:${scope}:${subject || ''}`, 120000, () => rpc('app_leaderboard', { p_scope: scope, p_subject: subject, p_week_offset: 0 }));
export const feed = (before = null) => (before ? rpc('app_feed', { p_before: before }) : keep('feed', 60000, () => rpc('app_feed', { p_before: null })));
export const REACTIONS = ['👏', '🔥', '💪', '🎯', '🧠'];
export async function kudos(feedId, reaction = 0) { const r = await rpc('app_kudos', { p_feed: feedId, p_reaction: reaction }); dropCache('feed'); return r; }

// ---------- admin ----------
export const adminSocial = {
  queue: () => rpc('admin_social_queue'),
  schoolAction: (id, action, target = null, name = null, city = null) =>
    rpc('admin_school_action', { p_school: id, p_action: action, p_target: target, p_name: name, p_city: city }),
  reportAction: (id, action) => rpc('admin_report_action', { p_report: id, p_action: action }),
  importSchools: (rows) => rpc('admin_import_schools', { p_rows: rows }),
};

// CSV from scripts/schools/fetch-osm-schools.mjs: osm_id,name,city,country (quoted cells allowed).
export function parseSchoolCsv(text) {
  const rows = [];
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return rows;
  const split = (line) => {
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const idx = (k) => head.indexOf(k);
  const hasHead = idx('name') >= 0;
  const cols = hasHead ? { osm_id: idx('osm_id'), name: idx('name'), city: idx('city'), country: idx('country') } : { osm_id: 0, name: 1, city: 2, country: 3 };
  for (const line of hasHead ? lines.slice(1) : lines) {
    const c = split(line);
    const r = { osm_id: cols.osm_id >= 0 ? c[cols.osm_id] || '' : '', name: c[cols.name] || '', city: cols.city >= 0 ? c[cols.city] || '' : '', country: (c[cols.country] || '').toUpperCase() };
    if (r.name && /^[A-Z]{2}$/.test(r.country)) rows.push(r);
  }
  return rows;
}

// ---------- flags and countries ----------
// Suggested from the phone's time zone only (no location prompt).
const TZ_COUNTRY = {
  'Asia/Karachi': 'PK', 'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Qatar': 'QA', 'Asia/Muscat': 'OM', 'Asia/Kuwait': 'KW',
  'Asia/Bahrain': 'BH', 'Africa/Cairo': 'EG', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Kuching': 'MY', 'Asia/Colombo': 'LK', 'Asia/Dhaka': 'BD',
  'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE', 'Indian/Mauritius': 'MU', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Europe/London': 'GB',
  'Asia/Singapore': 'SG', 'Asia/Hong_Kong': 'HK', 'Asia/Shanghai': 'CN', 'Asia/Kathmandu': 'NP', 'Asia/Jakarta': 'ID', 'Africa/Johannesburg': 'ZA',
  'Asia/Amman': 'JO', 'Asia/Beirut': 'LB', 'Asia/Baghdad': 'IQ', 'Asia/Kabul': 'AF', 'Africa/Accra': 'GH', 'Africa/Kampala': 'UG',
  'Africa/Dar_es_Salaam': 'TZ', 'Africa/Lusaka': 'ZM', 'Africa/Harare': 'ZW', 'Africa/Gaborone': 'BW', 'Asia/Manila': 'PH', 'Asia/Bangkok': 'TH',
  'Asia/Ho_Chi_Minh': 'VN', 'Asia/Brunei': 'BN', 'Europe/Istanbul': 'TR', 'Asia/Thimphu': 'BT', 'Indian/Maldives': 'MV', 'Africa/Addis_Ababa': 'ET',
};
export function suggestCountry(tz) {
  try { tz = tz || Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (_) { tz = ''; }
  return TZ_COUNTRY[tz] || null;
}
// Main CAIE countries first, then every other ISO 3166 code.
export const MAIN_COUNTRIES = ['PK', 'AE', 'SA', 'QA', 'OM', 'KW', 'BH', 'EG', 'MY', 'LK', 'BD', 'NG', 'KE', 'MU', 'IN', 'GB', 'SG'];
const ALL_CODES = ('AD AE AF AG AI AL AM AO AR AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FR GA GB GD GE GH GM GN GQ GR GT GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PS PT PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SN SO SR SS SV SY SZ TG TH TJ TL TM TN TO TR TT TW TZ UA UG US UY UZ VE VN YE ZA ZM ZW').split(' ');
export const COUNTRIES = [...MAIN_COUNTRIES, ...ALL_CODES.filter((c) => !MAIN_COUNTRIES.includes(c))];
let names = null;
export function countryName(cc) {
  if (!cc) return '';
  try { names = names || new Intl.DisplayNames(['en'], { type: 'region' }); return names.of(cc) || cc; } catch (_) { return cc; }
}

// ---------- share link ----------
export function profileLink(username) { return `${location.origin}${location.pathname}#/u/${encodeURIComponent(username || '')}`; }
export function schoolLink(id) { return `${location.origin}${location.pathname}#/school/${encodeURIComponent(id)}`; }

// Setup screen 3 ("Almost done"): save the flag choice and the optional school in one go.
// flag: {country, hidden} from <FlagRow>, or null to skip; schoolId: number or null to leave empty.
export async function saveSetupSocial({ flag = null, schoolId = null } = {}) {
  let me = null;
  if (flag?.country) me = await setFlag(flag.country, !!flag.hidden);
  if (schoolId) me = await setSchool(schoolId);
  return me;
}
