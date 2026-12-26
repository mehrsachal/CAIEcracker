// Friends tab (spec 04): Feed · Compete · People. The arena and duels belong to the arena screens; they
// plug in at the top of Compete through the competeTop prop. Plain reads on open, no live connection.
import { useEffect, useState } from 'preact/hooks';
import { SUBJECTS, inviteLink, loadMyInvite } from '../../api.js';
import { REACTIONS, dismissSuggestion, dismissedSuggestions, feed as loadFeed, friendRequest, friendRespond, friends as loadFriends,
  kudos, leaderboard, peek, socialMe, suggestions as loadSugg, userSearch } from '../../api/social.js';
import { Btn, ErrorBox, Nib, Sheet } from '../../ui.jsx';
import { Avatar, Grid35, Name, PersonMenu, Skeleton, minutesLabel, shareLink, timeAgo } from './common.jsx';
import { feedLine } from './feedline.js';

const SEGS = [{ id: 'feed', label: 'Feed' }, { id: 'compete', label: 'Compete' }, { id: 'people', label: 'People' }];

export function Friends({ go, competeTop = null }) {
  const [seg, setSeg] = useState(() => localStorage.getItem('cc.friends.seg') || null);
  const [fr, setFr] = useState(peek('friends'));
  useEffect(() => { loadFriends().then(setFr).catch(() => setFr({ friends: [], incoming: [], outgoing: [] })); }, []);
  // No friends yet: People opens by default.
  const shown = seg || (fr && !fr.friends.length ? 'people' : 'feed');
  const pick = (id) => { setSeg(id); try { localStorage.setItem('cc.friends.seg', id); } catch (_) { /* ignore */ } };
  return (
    <div class="screen soc friends-tab">
      <div class="seg" role="tablist">
        {SEGS.map((s) => <button role="tab" aria-selected={shown === s.id} class={shown === s.id ? 'on' : ''} onClick={() => pick(s.id)}>{s.label}</button>)}
      </div>
      {shown === 'feed' && <Feed onFindFriends={() => pick('people')} />}
      {shown === 'compete' && <Compete top={competeTop} go={go} />}
      {shown === 'people' && <People fr={fr} setFr={setFr} go={go} />}
    </div>
  );
}

// ---------- Feed ----------
function Feed({ onFindFriends }) {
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
  async function react(it, i) {
    try {
      const r = await kudos(it.id, i);
      setItems(items.map((x) => (x.id === it.id ? { ...x, mine: r.mine, kudos: r.kudos, reactions: r.reactions } : x)));
    } catch (e) { setErr(e); }
  }
  if (err && !items) return <ErrorBox error={new Error("Couldn't load your feed. Duels and the arena still work.")} onRetry={load} />;
  if (!items) return <Skeleton rows={3} />;
  if (!items.length) {
    return <div class="s-card center"><Nib mood="happy" size={56} /><p>When friends practise, it shows up here.</p><Btn onClick={onFindFriends}>Find friends</Btn></div>;
  }
  return (
    <div class="feed">
      {items.map((it) => (
        <div class="s-card feed-item">
          <div class="row" style={{ borderBottom: 0, minHeight: 0 }}>
            <Avatar who={it.who} />
            <div class="grow"><b><Name who={it.who} /></b><small>{feedLine(it)} · {timeAgo(it.at)}</small></div>
          </div>
          {!it.who?.me && (
            <div class="reacts" aria-label="Reactions">
              {REACTIONS.map((e, i) => (
                <button class={it.mine === i ? 'on' : ''} aria-pressed={it.mine === i} onClick={() => react(it, i)}>
                  {e}{it.reactions?.[i] ? ` ${it.reactions[i]}` : ''}
                </button>
              ))}
            </div>
          )}
          {it.who?.me && it.kudos > 0 && <p class="small muted">{it.kudos} {it.kudos === 1 ? 'reaction' : 'reactions'}</p>}
        </div>
      ))}
      {more ? <Btn kind="secondary" class="block" onClick={next} disabled={busy}>Show more</Btn> : <p class="end">You're up to date</p>}
      {err && <p class="form-err">{err.message}</p>}
    </div>
  );
}

// ---------- Compete: boards (weekly group, friends and school; checked marks only) ----------
// The weekly group (ledger 64) has about 30 places: real students first, then practice bots, always marked, while it fills.
function Compete({ top, go }) {
  const [scope, setScope] = useState('league');
  const [subject, setSubject] = useState(null);
  const [board, setBoard] = useState(null);
  const [err, setErr] = useState(null);
  const load = () => { setErr(null); setBoard(null); leaderboard(scope, subject).then(setBoard).catch(setErr); };
  useEffect(load, [scope, subject]);
  return (
    <div>
      {top}
      <div class="s-card">
        <h3>This week</h3>
        <div class="seg">{[['league', 'My group'], ['friends', 'Friends'], ['school', 'School']].map(([id, l]) => <button class={scope === id ? 'on' : ''} onClick={() => setScope(id)}>{l}</button>)}</div>
        <select class="s-input" aria-label="Subject" value={subject || ''} onChange={(e) => setSubject(e.target.value || null)} style={{ marginBottom: '8px' }}>
          <option value="">All subjects</option>
          {SUBJECTS.map((s) => <option value={s.code}>{s.name}{s.level === 'O' && !/Level/.test(s.name) ? ' (O Level)' : ''}</option>)}
        </select>
        {err && <ErrorBox error={err} onRetry={load} />}
        {!board && !err && <Skeleton rows={5} />}
        {board && <Board board={board} onNeedSchool={() => go && go('settings')} />}
        {board?.note && <p class="small muted">{board.note}</p>}
        <p class="small muted">Counts auto-marked and AI-checked marks only. Resets every Monday.</p>
      </div>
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
