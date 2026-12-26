// Student support: help topics, conversations and the unread dot. Loaded only with the Help screen or the dot check.
import { sb } from '../api.js';

const rpc = async (name, args) => {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(FRIENDLY[Object.keys(FRIENDLY).find((k) => String(error.message).includes(k))] || error.message);
  return data;
};
const FRIENDLY = {
  support_off: 'Support is switched off right now.', support_not_found: 'That conversation could not be found.',
  support_open_cases: 'You already have a few questions waiting for our team. Add to one of those instead.',
};

export const loadHelp = () => rpc('app_support_home');
export const loadConversation = (id) => rpc('app_support_get', { p_conv: id });
export const askPerson = (id) => rpc('app_support_person', { p_conv: id });
export const closeConversation = (id) => rpc('app_support_close', { p_conv: id });

// client_id makes a repeated tap or a retry after a dropped connection one message, not two.
export async function sendSupport({ text, conversationId, clientId }) {
  const { data, error } = await sb.functions.invoke('support', { body: { text, conversation_id: conversationId || null, client_id: clientId } });
  if (error) {
    let p = null; try { p = await error.context?.json?.(); } catch (_) { /* no body */ }
    const e = new Error(p?.error?.message || 'Your message could not be sent. Check your connection and try again.');
    e.code = p?.error?.code; throw e;
  }
  try { localStorage.setItem('cc.support', '1'); } catch (_) { /* private mode */ }
  return data;
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// The dot on Me. Students who never wrote to support cost no request at all.
export async function supportDot(isAdmin) {
  let wrote = false; try { wrote = localStorage.getItem('cc.support') === '1'; } catch (_) { /* private mode */ }
  const [me, admin] = await Promise.all([
    wrote ? rpc('app_support_unread').catch(() => 0) : 0,
    isAdmin ? rpc('admin_support_counts').then((c) => (c.safety_unseen || 0) + (c.urgent_unseen || 0)).catch(() => 0) : 0,
  ]);
  return { me: Number(me) || 0, admin: Number(admin) || 0 };
}
