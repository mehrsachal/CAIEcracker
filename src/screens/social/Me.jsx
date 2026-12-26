// Me (spec 05) social parts: profile header, this week, 5-week grid, earned badges, share. Predicted grades,
// subject grids, credits and the parent report come from the engine's own cards through the `extra` prop.
// ProfileView shows another student's profile (#/u/username); PublicProfile is the signed-out link.
import { useEffect, useState } from 'preact/hooks';
import { subjectMeta } from '../../api.js';
import { countryName, friendRequest, friendRespond, profileLink, profileView, publicProfile, socialMe } from '../../api/social.js';
import { Btn, ErrorBox } from '../../ui.jsx';
import { Avatar, Flag, Grid35, PersonMenu, Skeleton, minutesLabel } from './common.jsx';
import { BadgeIcon } from '../../icons-more.jsx';
import { lazyShare } from './shareLoader.js';

// headOnly: in your own Me tab the week, grid and badges come from the study cards below, so they show once (tester U5).
export function ProfileCard({ p, onShare, actions, headOnly = false }) {
  return (
    <div>
      <div class="profile-head" style={{ textAlign: 'center', padding: '8px 0 16px' }}>
        <Avatar who={p} big />
        <h2 style={{ margin: '8px 0 0' }}>{p.name}</h2>
        {p.username && <p class="muted" style={{ margin: 0 }}>@{p.username}</p>}
        <div style={{ marginTop: '8px' }}>
          {p.bot && <span class="tag bot">Practice bot</span>}
          {p.flag && <span class="tag"><Flag cc={p.flag} /> {countryName(p.flag)}</span>}
          {p.school && <a class="tag" href={p.school.id ? `#/school/${p.school.id}` : undefined}>{p.school.name}</a>}
          {p.level && <span class="tag">{p.level === 'O' ? 'O Level' : 'A Level'}</span>}
          {p.city && <span class="tag">{p.city}</span>}
          {p.discord && <span class="tag">Discord: {p.discord}</span>}
        </div>
        {onShare && <Btn kind="secondary" onClick={onShare}>Share profile</Btn>}
        {actions}
      </div>
      {!headOnly && <>
      <div class="s-card stats">
        <div class="stat"><b>{p.week?.study_minutes != null ? minutesLabel(p.week.study_minutes) : '–'}</b><small>studied this week</small></div>
        <div class="stat"><b>{p.streak || 0}-day</b><small>streak</small></div>
        <div class="stat"><b>{Number(p.week?.marks || 0)}</b><small>checked marks</small></div>
      </div>
      {p.grades && p.grades.length > 0 && (
        <div class="s-card"><h3>Predicted grades</h3>
          {p.grades.map((g) => <div class="row"><div class="grow"><b>{subjectMeta(g.subject).name}</b><small>from {g.grade?.papers} papers</small></div><span class="tag">{g.grade?.grade}</span></div>)}
        </div>
      )}
      {p.grid && (
        <div class="s-card"><h3>Last 5 weeks</h3><Grid35 days={p.grid} />
          {!p.grid.some((m) => m > 0) && <p class="small muted">The grid fills in as you practise.</p>}</div>
      )}
      <div class="s-card">
        <h3>Badges{p.badges?.length ? ` · ${p.badges.length} earned` : ''}</h3>
        {p.badges?.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
          {p.badges.map((b) => <div class="center" title={b.description}><div aria-hidden="true"><BadgeIcon badge={b} size={32} /></div><small>{b.name}</small></div>)}
        </div> : <p class="muted small">No badges yet.</p>}
      </div>
      </>}
    </div>
  );
}

export function MeSocial({ go, extra = null }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  const load = () => {
    setErr(null);
    socialMe().then((m) => {
      if (!m.username) { setP({ visible: true, me: true, name: m.display_name || 'You', week: {}, needsUsername: true }); return null; }
      return profileView({ username: m.username }).then(setP);
    }).catch(setErr);
  };
  useEffect(load, []);
  const share = async () => { const open = await lazyShare(); open({ template: 'profile', profile: p }); };
  return (
    <div class="screen soc me-social">
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Btn kind="ghost" aria-label="Settings" onClick={() => go && go('settings')}>Settings</Btn></div>
      {err && <ErrorBox error={err} onRetry={load} />}
      {!p && !err && <Skeleton rows={4} />}
      {p && p.needsUsername && <div class="s-card"><p>Pick a username so friends can find you and you can share your profile.</p><Btn onClick={() => go && go('settings')}>Pick a username</Btn></div>}
      {p && !p.needsUsername && <ProfileCard p={p} onShare={share} headOnly />}
      {extra}
    </div>
  );
}

export function ProfileView({ username, go }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  const [menu, setMenu] = useState(false);
  const [duel, setDuel] = useState(null); // { Sheet, subjects } once "Challenge" is pressed
  const [duelBusy, setDuelBusy] = useState(false);
  // "Challenge": the arena's duel link sheet, loaded only when pressed, offering the subjects you both study.
  async function challenge() {
    setDuelBusy(true);
    try {
      const [m, api] = await Promise.all([import('../Duel.jsx'), import('../../api/arena.js')]);
      let subjects = [];
      try { subjects = await api.duelSharedSubjects(p.user_id); } catch (_) { subjects = []; }
      setDuel({ Sheet: m.DuelCreateSheet, subjects, open: true });
    } catch (e) { setErr(e); } finally { setDuelBusy(false); }
  }
  const load = () => { setErr(null); profileView({ username }).then(setP).catch(setErr); };
  useEffect(load, [username]);
  const act = async (fn) => { try { await fn(); load(); } catch (e) { setErr(e); } };
  if (err) return <div class="screen soc"><ErrorBox error={err} onRetry={load} /></div>;
  if (!p) return <div class="screen soc"><Skeleton rows={4} /></div>;
  const rel = p.relation;
  const actions = rel === 'self' ? null : (
    <div style={{ marginTop: '8px', display: 'flex', gap: '8px', justifyContent: 'center' }}>
      {rel === 'none' && p.username && <Btn onClick={() => act(() => friendRequest(p.username))}>Add friend</Btn>}
      {rel === 'requested' && <span class="tag">Request sent</span>}
      {rel === 'asked_you' && <Btn onClick={() => act(() => friendRespond(p.user_id, true))}>Accept</Btn>}
      {rel === 'friend' && <span class="tag">Friends</span>}
      {rel === 'friend' && !p.bot && p.user_id && <Btn kind="secondary" loading={duelBusy} onClick={challenge}>Challenge</Btn>}
      {p.user_id && <Btn kind="ghost" aria-label="More" onClick={() => setMenu(true)}>…</Btn>}
    </div>
  );
  return (
    <div class="screen soc profile-view">
      <Btn kind="ghost" onClick={() => (history.length > 1 ? history.back() : go && go('friends'))}>‹ Back</Btn>
      {!p.visible ? <div class="s-card center"><p>This profile is private.</p>{actions}</div> : <ProfileCard p={p} actions={actions} />}
      <PersonMenu open={menu} who={{ user_id: p.user_id, username: p.username, name: p.name || p.username }} isFriend={rel === 'friend'} context="profile"
        onClose={() => setMenu(false)} onChanged={load} />
      {duel && <duel.Sheet open={duel.open} subjects={duel.subjects} friend={p.name || p.username} friendId={p.user_id} onClose={() => setDuel({ ...duel, open: false })} />}
    </div>
  );
}

// Signed-out public link (#/u/username): only 16+ students whose profile is set to everyone.
export function PublicProfile({ username }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { publicProfile(username).then(setP).catch(setErr); }, [username]);
  return (
    <div class="screen soc public-profile">
      {err && <ErrorBox error={err} />}
      {!p && !err && <Skeleton rows={3} />}
      {p && !p.visible && <div class="s-card center"><p>This profile is private.</p></div>}
      {p && p.visible && <ProfileCard p={p} />}
      <p class="center"><a href="#/home">Practise CAIE past papers with CAIE Cracker</a></p>
    </div>
  );
}

export { profileLink };
