// Friends tab (spec 04, redesign spec 11): icon sub-tabs Feed, People, School and Classes. Boards, duels and the
// arena are under Compete. Plain reads on open, no live connection.
import { useEffect, useState } from 'preact/hooks';
import { inviteLink, loadMyInvite } from '../../api.js';
import { dismissSuggestion, dismissedSuggestions, feed as loadFeed, friendRequest, friendRespond, friends as loadFriends,
  kudos, peek, socialMe, suggestions as loadSugg, userSearch } from '../../api/social.js';
import { Btn, ErrorBox, Nib, Sheet } from '../../ui.jsx';
import { Icon } from '../../icons-more.jsx';
import { SubTabs, lastSub } from '../../shell/SubTabs.jsx';
import { useLayout } from '../../shell/useLayout.js';
import { AvatarArt } from '../../avatars.jsx';
import { burst, haptic } from '../../motion.js';
import { featureUsed } from '../../nudges.js';
import { Avatar, Grid35, Name, PersonMenu, Skeleton, minutesLabel, shareLink, timeAgo } from './common.jsx';
import { Medal } from './ProfileParts.jsx';
import { badgeName, feedLine, paperLabel } from './feedline.js';

const SUBS = ['feed', 'people', 'school', 'classes'];
// Fixed kudos only (spec 11 section 5): each is one of the server's reaction numbers 0 to 2.
export const KUDOS = [['Nice one', 'tick'], ['On fire', 'flame'], ['Keep going', 'zap']];

export function Friends({ go, initial = null }) {
  const [fr, setFr] = useState(peek('friends'));
  const [seg, setSeg] = useState(() => (SUBS.includes(initial) ? initial : lastSub('friends', SUBS, null)));
  useEffect(() => { loadFriends().then(setFr).catch(() => setFr({ friends: [], incoming: [], outgoing: [] })); }, []);
  // No friends yet: People opens by default.
  const wide = useLayout() === 'laptop';
  let shown = seg || (fr && !fr.friends.length ? 'people' : 'feed');
  if (wide && shown === 'people') shown = 'feed';
  const pick = (id) => { setSeg(id); featureUsed(`friends.${id}`); };
  const items = [
    { id: 'feed', label: 'Feed', icon: 'chat' },
    { id: 'people', label: 'People', icon: 'userPlus', count: fr?.incoming?.length || 0 },
    { id: 'school', label: 'School', icon: 'school' },
    { id: 'classes', label: 'Classes', icon: 'paper' },
  ];
  return (
    <div class={`screen soc friends-tab ${wide ? 'two-pane' : ''}`}>
      <div class="pane-main">
        <SubTabs tab="friends" label="Friends" value={shown} onChange={pick} items={wide ? items.filter((i) => i.id !== 'people') : items} />
        {shown === 'feed' && <><Stories fr={fr} go={go} /><Feed onFindFriends={() => pick('people')} go={go} /></>}
        {shown === 'people' && <People fr={fr} setFr={setFr} go={go} />}
        {shown === 'school' && <MySchool go={go} />}
        {shown === 'classes' && <ClassesPane go={go} />}
      </div>
      {wide && <aside class="pane-side"><h3 class="pane-title">People</h3><People fr={fr} setFr={setFr} go={go} /></aside>}
    </div>
  );
}

function MySchool({ go }) {
  const [me, setMe] = useState(null);
  const [Page, setPage] = useState(null);
  useEffect(() => { socialMe().then(setMe).catch(() => setMe({})); import('./SchoolPage.jsx').then((m) => setPage(() => m.SchoolPage)).catch(() => {}); }, []);
  if (!me || !Page) return <Skeleton rows={3} />;
  if (!me.school) return <div class="s-card center"><Icon name="school" size={36} /><p>Add your school to see its page and this week's school board.</p><Btn onClick={() => go('me/settings')}>Add my school</Btn></div>;
  return <Page id={me.school.id} go={go} embedded />;
}

function ClassesPane({ go }) {
  const [C, setC] = useState(null);
  useEffect(() => { import('../Classes.jsx').then((m) => setC(() => m.Classes)).catch(() => {}); }, []);
  return C ? <C go={go} /> : <Skeleton rows={3} />;
}

// Stories strip: Invite first, then friends; those who practised today get the bright ring and their streak.
// Friends only: never bots, never anyone whose study time is hidden.
function Stories({ fr, go }) {
  const [link, setLink] = useState(null);
  useEffect(() => { loadMyInvite().then((i) => setLink(i?.code ? inviteLink(i.code) : null)).catch(() => {}); }, []);
  const list = (fr?.friends || []).filter((f) => !f.bot && Array.isArray(f.grid));
  const today = (f) => (f.grid[f.grid.length - 1] || 0) > 0;
  const sorted = [...list].sort((a, b) => Number(today(b)) - Number(today(a)));
  return (
    <div class="stories" role="list" aria-label="Friends today">
      <button type="button" class="story invite" role="listitem" onClick={() => (link ? shareLink(link, 'Practise past papers with me on CAIE Cracker') : go('friends/people'))}>
        <span class="story-ring"><Icon name="userPlus" size={22} /></span><small>Invite</small>
      </button>
      {sorted.map((f) => (
        <a class={`story ${today(f) ? 'lit' : ''}`} role="listitem" href={`#/u/${encodeURIComponent(f.username)}`} aria-label={`${f.username}${today(f) ? `, practised today, ${f.streak || 0} day streak` : ''}`}>
          <span class="story-ring"><AvatarArt k={f.avatar} name={f.name || f.username} size={52} /></span>
          {today(f) && f.streak > 0 && <span class="story-streak" aria-hidden="true"><Icon name="flame" size={12} />{f.streak}</span>}
          <small>{f.username}</small>
        </a>
      ))}
    </div>
  );
}

// The picture in each feed card: a medal, a trophy and score, a flame and days, or a big score.
function FeedArt({ it }) {
  const d = it.data || {};
  if (it.kind === 'badge') return <div class="feed-art t-gold"><Medal badge={{ id: d.badge, category: d.category }} i={0} size={52} /><b>{badgeName(d.badge)}</b></div>;
  if (it.kind === 'duel_win') return <div class="feed-art t-blue"><Icon name="trophy" size={40} /><b>{d.me != null && d.them != null ? `${d.me}–${d.them}` : 'Won'}</b></div>;
  if (it.kind === 'streak') return <div class="feed-art t-red"><Icon name="flame" size={40} /><b>{d.days} days</b></div>;
  if (it.kind === 'paper_done') return <div class="feed-art t-navy"><Icon name="paper" size={36} /><b>{d.marks != null && d.max ? `${d.marks}/${d.max}` : 'Paper done'}</b><small>{paperLabel(d.paper)}</small></div>;
  if (it.kind === 'quiz_great') return <div class="feed-art t-green"><Icon name="target" size={36} /><b>{d.pct}%</b></div>;
  if (it.kind === 'boss_full') return <div class="feed-art t-purple"><Icon name="zap" size={36} /><b>Boss beaten</b></div>;
  return null;
}

// ---------- Feed ----------
function Feed({ onFindFriends, go }) {
  const [items, setItems] = useState(peek('feed'));
  const [err, setErr] = useState(null);
  const [more, setMore] = useState(true);
  const [busy, setBusy] = useState(false);
  const load = () => { setErr(null); loadFeed().then((r) => { setItems(r || []); setMore((r || []).length >= 20); }).catch(setErr); };
  useEffect(load, []);
  async function next() {
    if (busy || !items?.length) return;
    setBusy(true);
    try { const r = await loadFeed(items[items.length - 1].id); setItems([...items, ...r]); setMore(r.length >= 20); } catch (e) { setErr(e); }
    setBusy(false);
  }
  // Optimistic: the kudos shows at once and goes back if the server says no.
  async function react(it, i, el) {
    const before = items;
    const was = it.mine;
    const counts = [...(it.reactions || [0, 0, 0, 0, 0])];
    if (was != null) counts[was] = Math.max(0, (counts[was] || 0) - 1);
    const mine = was === i ? null : i;
    if (mine != null) { counts[i] = (counts[i] || 0) + 1; burst(el); haptic('tap'); featureUsed('friends.kudos'); }
    setItems(items.map((x) => (x.id === it.id ? { ...x, mine, reactions: counts, kudos: Math.max(0, (x.kudos || 0) + (mine == null ? -1 : was == null ? 1 : 0)) } : x)));
    try {
      const r = await kudos(it.id, i);
      setItems((cur) => cur.map((x) => (x.id === it.id ? { ...x, mine: r.mine, kudos: r.kudos, reactions: r.reactions } : x)));
    } catch (e) { setItems(before); setErr(e); }
  }
  if (err && !items) return <ErrorBox error={new Error("Couldn't load your feed. Duels and the arena still work.")} onRetry={load} />;
  if (!items) return <Skeleton rows={3} />;
  if (!items.length) {
    return <div class="s-card center"><Nib mood="happy" size={64} /><p><b>More friends, more cheering</b></p><Btn data-feature="friends.invite" onClick={onFindFriends}><Icon name="userPlus" size={18} /> Invite friends</Btn></div>;
  }
  return (
    <div class="feed">
      {items.map((it) => (
        <div class="s-card feed-item">
          <div class="row" style={{ borderBottom: 0, minHeight: 0 }}>
            {it.who?.username && !it.who?.bot ? <a href={`#/u/${encodeURIComponent(it.who.username)}`} aria-label={`${it.who.username}'s profile`}><Avatar who={it.who} /></a> : <Avatar who={it.who} />}
            <div class="grow"><b><Name who={it.who} /></b><small>{feedLine(it)} · {timeAgo(it.at)}</small></div>
          </div>
          <FeedArt it={it} />
          {!it.who?.me && (
            <div class="kudos-row" aria-label="Kudos">
              {KUDOS.map(([label, ic], i) => (
                <button type="button" class={`kudo ${it.mine === i ? 'on' : ''}`} aria-pressed={it.mine === i ? 'true' : 'false'} onClick={(e) => react(it, i, e.currentTarget)}>
                  <Icon name={ic} size={16} /> {label}{it.reactions?.[i] ? <span class="kudo-n">{it.reactions[i]}</span> : null}
                </button>
              ))}
              {it.kind === 'duel_win' && !it.who?.bot && <button type="button" class="kudo" onClick={() => go && go('arena/duels')}><Icon name="swords" size={16} /> Rematch</button>}
            </div>
          )}
          {it.who?.me && it.kudos > 0 && <p class="small muted">{it.kudos} {it.kudos === 1 ? 'friend sent kudos' : 'friends sent kudos'}</p>}
        </div>
      ))}
      {more ? <Btn kind="secondary" class="block" onClick={next} disabled={busy}>Show more</Btn> : <p class="end">You're up to date</p>}
      {err && <p class="form-err">{err.message}</p>}
    </div>
  );
}

export function Board({ board, onNeedSchool }) {
  if (board.locked) return <p class="muted">This subject isn't open yet.</p>;
  if (board.needs === 'school') return <div><p>Add your school to see your school's board.</p>{onNeedSchool && <Btn kind="secondary" onClick={onNeedSchool}>Add my school</Btn>}</div>;
  const rows = board.rows || [];
  if (!rows.length) return <p class="muted">No checked marks yet this week. Try a multiple choice quiz to get on the board.</p>;
  const meIn = rows.some((r) => r.who?.me);
  const line = (r) => (
    <div class={`row board-row ${r.who?.me ? 'me' : ''}`}>
      <span class="rank">{r.rank}</span><Avatar who={r.who} />
      <div class="grow"><b><Name who={r.who} /></b>{r.accuracy != null && <small>{r.accuracy}% right</small>}</div>
      <span class="num">{Number(r.marks)}</span>
    </div>
  );
  return <div>{rows.map(line)}{!meIn && board.me && line({ ...board.me, who: { ...(board.me.who || {}), me: true } })}</div>;
}

// ---------- People ----------
function People({ fr, setFr, go }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [me, setMe] = useState(peek('me'));
  const [sugg, setSugg] = useState(null);
  const [gone, setGone] = useState(dismissedSuggestions());
  const [reqOpen, setReqOpen] = useState(false);
  const [menu, setMenu] = useState(null);
  const [invite, setInvite] = useState(null);
  const reload = () => loadFriends(true).then(setFr).catch(setErr);
  useEffect(() => {
    socialMe().then(setMe).catch(() => {});
    loadSugg().then(setSugg).catch(() => setSugg({ rows: [] }));
    loadMyInvite().then(setInvite).catch(() => {});
  }, []);
  useEffect(() => {
    const v = q.trim().replace(/^@/, '');
    if (v.length < 3) { setRes(null); return undefined; }
    const t = setTimeout(() => userSearch(v).then(setRes).catch(setErr), 300);
    return () => clearTimeout(t);
  }, [q]);
  async function add(who) {
    try {
      const r = await friendRequest(who.username);
      setRes((res || []).map((x) => (x.username === who.username ? { ...x, relation: r.relation } : x)));
      setSugg(sugg && { ...sugg, rows: sugg.rows.map((x) => (x.username === who.username ? { ...x, relation: r.relation } : x)) });
      reload();
    } catch (e) { setErr(e); }
  }
  async function respond(who, yes) { try { await friendRespond(who.user_id, yes); reload(); } catch (e) { setErr(e); } }
  const addBtn = (who) => (who.relation === 'friend' ? <span class="tag">Friends</span>
    : who.relation === 'requested' ? <span class="tag">Asked</span>
      : who.relation === 'asked_you' ? <Btn kind="secondary" onClick={() => respond(who, true)}>Accept</Btn>
        : <Btn kind="secondary" onClick={() => add(who)}>Add</Btn>);
  const openProfile = (who) => who.username && go && go(`u/${who.username}`);
  const sRows = (sugg?.rows || []).filter((x) => !gone.includes(x.user_id) && x.relation !== 'friend');
  return (
    <div>
      {me && me.ready && !me.username && (
        <div class="s-card"><p>Pick a username so friends can find you.</p><Btn onClick={() => go && go('settings')}>Pick a username</Btn></div>
      )}
      <div class="s-card">
        <input class="s-input" type="search" inputMode="text" autoCapitalize="none" autoComplete="off" placeholder="Search by username" aria-label="Search by username"
          value={q} onInput={(e) => setQ(e.target.value.toLowerCase())} />
        {res && !res.length && <p class="muted">No one with that username. Check the spelling, or invite them.</p>}
        {res && res.map((who) => (
          <div class="row">
            <button class="rowlink" onClick={() => openProfile(who)}><Avatar who={who} /><div class="grow"><b><Name who={who} /></b><small>@{who.username}</small></div></button>
            {addBtn(who)}
          </div>
        ))}
      </div>
      {fr?.incoming?.length > 0 && (
        <button class="s-card row" style={{ width: '100%', font: 'inherit', textAlign: 'left' }} onClick={() => setReqOpen(true)}>
          <div class="grow"><b>{fr.incoming.length} friend {fr.incoming.length === 1 ? 'request' : 'requests'}</b></div><span>›</span>
        </button>
      )}
      {sugg && !sugg.after_first_quiz && sRows.length > 0 && (
        <div class="s-card">
          {['school', 'city'].map((reason) => {
            const list = sRows.filter((x) => x.reason === reason);
            if (!list.length) return null;
            return (
              <div>
                <h3>{reason === 'school' ? 'From your school' : 'Near you'}</h3>
                {list.map((who) => (
                  <div class="row">
                    <button class="rowlink" onClick={() => openProfile(who)}><Avatar who={who} /><div class="grow"><b><Name who={who} /></b><small>@{who.username}</small></div></button>
                    {addBtn(who)}
                    <button class="btn btn-ghost" aria-label="Hide this suggestion" onClick={() => setGone(dismissSuggestion(who.user_id))}>×</button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
      <div class="s-card">
        <h3>Friends</h3>
        {!fr && <Skeleton rows={3} />}
        {fr && !fr.friends.length && (
          <div class="center"><Nib mood="happy" size={56} /><p>Study is better with friends. Search by username or invite one.</p></div>
        )}
        {fr && fr.friends.map((f) => (
          <div class="row">
            <button class="rowlink" onClick={() => openProfile(f)}>
              <Avatar who={f} />
              <div class="grow"><b><Name who={f} /></b><small>{f.study_minutes != null ? `${minutesLabel(f.study_minutes)} this week` : (f.school || '')}</small></div>
              {f.grid && <Grid35 days={f.grid} mini label={`${f.name}'s last 5 weeks`} />}
            </button>
            <button class="btn btn-ghost" aria-label={`More for ${f.name}`} onClick={() => setMenu(f)}>…</button>
          </div>
        ))}
      </div>
      <button class="s-card row" style={{ width: '100%', font: 'inherit', textAlign: 'left' }}
        onClick={() => invite?.code && shareLink(inviteLink(invite.code), 'Practise CAIE past papers with me on CAIE Cracker')}>
        <div class="grow"><b>Invite a friend</b><small>You both get credits when they practise</small></div><span>›</span>
      </button>
      {err && <p class="form-err">{err.message}</p>}
      <Sheet open={reqOpen} onClose={() => setReqOpen(false)} title="Friend requests">
        <div class="soc">
          {(fr?.incoming || []).map((who) => (
            <div class="row"><Avatar who={who} /><div class="grow"><b><Name who={who} /></b><small>@{who.username}</small></div>
              <Btn onClick={() => respond(who, true)}>Accept</Btn><Btn kind="ghost" onClick={() => respond(who, false)}>Decline</Btn></div>
          ))}
          {!fr?.incoming?.length && <p class="muted">No requests right now.</p>}
        </div>
      </Sheet>
      <PersonMenu open={!!menu} who={menu} isFriend context="profile" onClose={() => setMenu(null)} onChanged={reload} />
    </div>
  );
}
