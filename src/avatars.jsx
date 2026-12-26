// The 30 avatars (design spec 11 sections 12-14): 6 plain monograms on the profile colours, then the cast (Nib in his
// 6 moods, Edge, Rubi, Blot) on 8 colours. The last 6 unlock with badges (key 24 needs 1 badge ... key 29 needs 6).
// All drawn inline, no images. The server stores only the number (avatar_key 0 to 29).
import { Nib } from './kit.jsx';
import { Blot, Edge, Rubi } from './mascots.jsx';

export const PROFILE_COLOURS = [['#2F7CF6', '#8B5CF6'], ['#1B2145', '#2F7CF6'], ['#22B573', '#2F7CF6'], ['#D4213D', '#F08A24'],
  ['#8B5CF6', '#D4213D'], ['#F5B800', '#F08A24'], ['#1B2145', '#3A4170'], ['#5B8DEF', '#22B573']];
const AVC = ['#2F7CF6', '#22B573', '#8B5CF6', '#F08A24', '#D4213D', '#FFC93C', '#1B2145', '#5B8DEF'];
// [who, colour, gold frame]
const CAST = [['happy', 0], ['celebrate', 1], ['thinking', 2], ['keepgoing', 3], ['sleepy', 2], ['focused', 4, 1], ['edge', 5], ['rubi', 6], ['blot', 5],
  ['happy', 4], ['celebrate', 2], ['thinking', 0], ['keepgoing', 1], ['sleepy', 7], ['focused', 3, 1], ['edge', 0], ['rubi', 2], ['blot', 3],
  ['happy', 6], ['celebrate', 7], ['focused', 1, 1], ['edge', 4], ['rubi', 4], ['blot', 0]];
export const AVATAR_COUNT = 30;
export const avatarNeeds = (k) => (k >= 24 ? k - 23 : 0); // badges needed

// Bios for under-16s: a phrase, never free text (stored as its number).
export const PHRASES = ['Practising every day', 'Physics fan', 'Maths is my thing', 'Aiming high in May', 'Here to learn', 'Chemistry in progress',
  'Arena regular', 'Slow and steady', 'Ask me for a duel', 'Mistakes make me better', 'Exam year', 'One topic at a time'];
export const bioText = (p) => (p?.bio || (p?.bio_phrase != null ? PHRASES[p.bio_phrase] : '') || '');

export function AvatarArt({ k, name = '', size = 40, ring = null }) {
  const style = { width: `${size}px`, height: `${size}px` };
  let inner;
  let gold = false;
  if (k == null || k < 0 || k >= AVATAR_COUNT) {
    style.background = 'var(--surface-2)';
    style.color = 'var(--text)';
    style.fontSize = `${Math.round(size * 0.44)}px`;
    inner = (name || '?').trim().slice(0, 1).toUpperCase();
  } else if (k < 6) {
    const c = PROFILE_COLOURS[k];
    style.background = `linear-gradient(135deg,${c[0]},${c[1]})`;
    style.color = '#fff';
    style.fontSize = `${Math.round(size * 0.46)}px`;
    inner = (name || '?').trim().slice(0, 1).toUpperCase();
  } else {
    const [who, col, g] = CAST[k - 6];
    gold = !!g;
    style.background = AVC[col];
    const s = Math.round(size * 0.78);
    inner = who === 'edge' ? <Edge size={s} /> : who === 'rubi' ? <Rubi size={s} /> : who === 'blot' ? <Blot size={s} /> : <Nib mood={who} size={Math.round(size * 0.7)} />;
  }
  if (ring) style.boxShadow = `0 0 0 3px var(--bg), 0 0 0 ${size > 60 ? 6 : 5}px ${ring}`;
  return <span class={`av-art ${gold ? 'gold' : ''}`} style={style} aria-hidden="true">{inner}</span>;
}
