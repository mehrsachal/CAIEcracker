// What this student has seen and used, kept on this device between syncs. The key carries a hash of the student's id, because
// many share a computer. Signing out clears it; the server keeps the copy that counts.
import { hash } from '../nudges.js';
const EMPTY = { f: {}, t: {}, h: [], r: {} };
const k = (uid) => `cc.tips.${hash(String(uid))}`;
const read = (uid) => { try { return JSON.parse(localStorage.getItem(k(uid)) || 'null') || {}; } catch (_) { return {}; } };
const write = (uid, v) => { try { localStorage.setItem(k(uid), JSON.stringify(v)); } catch (_) { /* private mode */ } };
export const readTipState = (uid) => ({ ...EMPTY, ...(read(uid).state || {}) });
export const writeTipState = (uid, state) => write(uid, { ...read(uid), state });
export const readTips = read;
export const patchTips = (uid, p) => write(uid, { ...read(uid), ...p });
