// Friends tab (spec 04): the social Friends screen, with the arena's Compete card set at the top of its
// Compete segment; school pages and other students' profiles open inside the tab. Also the full-screen
// arena (#/arena, the only screen with a live connection) and duels by link.
import { lazyScreen } from '../shell/lazy.jsx';
import { Friends } from './social/Friends.jsx';
import { ProfileView } from './social/Me.jsx';
import { FriendCodePage } from './social/MyCode.jsx';
import { SchoolPage } from './social/SchoolPage.jsx';

const Arena = lazyScreen(() => import('./Arena.jsx'), 'Arena', 'list');
const DuelLinkPage = lazyScreen(() => import('./Duel.jsx'), 'DuelLinkPage', 'list');
const DuelPlay = lazyScreen(() => import('./Duel.jsx'), 'DuelPlay', 'list');

const hashParam = (k) => new URLSearchParams((window.location.hash.split('?')[1] || '')).get(k);

export function FriendsTab({ subpage = '', go }) {
  const [first, second] = String(subpage || '').split('/');
  if (first === 'school' && second) return <SchoolPage id={second} go={go} />;
  if (first === 'u' && second) return <ProfileView username={second} go={go} />;
  if (first === 'f' && second) return <FriendCodePage token={second} signedIn go={go} />;
  return <Friends key={first || 'friends'} go={go} initial={first || null} />;
}

export function ArenaTab({ subject, user, go }) {
  const s = hashParam('s');
  return <Arena subject={/^\d{4}$/.test(s || '') ? s : subject} uid={user?.id} onExit={() => go('arena')} />;
}

// kind 'link' (#/duel/CODE) or 'play' (#/duelplay/ID)
export function DuelTab({ kind, id, go }) {
  if (!/^[A-Za-z0-9-]{4,40}$/.test(id || '')) return null;
  return kind === 'play'
    ? <DuelPlay duelId={id} onExit={() => go('arena')} />
    : <DuelLinkPage code={id} onExit={() => go('arena')} />;
}
