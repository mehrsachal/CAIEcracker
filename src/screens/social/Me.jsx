// Me (spec 05, redone in spec 11 sections 12-14) social parts: the Me head, the profile page and its preview of what
// friends see. Predicted grades, credits and the parent report come from the engine's own cards through `extra`.
// ProfileView shows another student's profile (#/u/username); PublicProfile is the signed-out link.
import { useEffect, useState } from 'preact/hooks';
import { subjectMeta } from '../../api.js';
import { countryName, friendRequest, friendRespond, kudos, profileLink, profileView, publicProfile, socialMe } from '../../api/social.js';
import { Btn, ErrorBox } from '../../ui.jsx';
import { Icon } from '../../icons-more.jsx';
import { Flag, PersonMenu, Skeleton, minutesLabel } from './common.jsx';
import { AvatarArt, PROFILE_COLOURS, bioText } from '../../avatars.jsx';
import { Medal, SubjectTiles, TimeGrid } from './ProfileParts.jsx';
import { lazyShare } from './shareLoader.js';

const levelName = (l) => (l === 'O' ? 'O Level' : l === 'A' ? 'A Level' : '');
const lazyEdit = () => import('./ProfileEdit.jsx');

// The profile page (spec 11 sections 13-14): one page, no sub-tabs, no cover picture. Left-aligned header, the main
// buttons, three headline numbers, pinned medals, the 15-week time grid and subject tiles.
// mode: 'self' (owner), 'friend' (or the owner's preview), 'other', 'public'.
export function ProfileCard({ p, mode = 'public', buttons = null, onCode = null }) {
  const colour = PROFILE_COLOURS[p.colour || 0][0];
  const pinned = (p.badges || []).slice(0, 3);
  const t = p.time;
  const bio = bioText(p);
  return (
    <div class="profile2">
      <div class="p2-head">
        {p.bot ? <span class="avatar-c big bot" aria-hidden="true"><Icon name="bot" size={40} /></span>
          : <AvatarArt k={p.avatar} name={p.name || p.username} size={92} ring={colour} />}
        <div class="p2-id">
          <h2>{p.name || p.username}{onCode && <button type="button" class="qr-mini" aria-label="My code" onClick={onCode}><Icon name="qr" size={18} /></button>}</h2>
          <p class="muted">{p.username && `@${p.username}`}{p.level && ` · ${levelName(p.level)}`}</p>
          <div class="p2-tags">
            {p.bot && <span class="tag bot">Practice bot</span>}
            {p.school && <a class="tag" href={p.school.id ? `#/school/${p.school.id}` : undefined}>{p.school.name}</a>}
            {p.flag && <span class="tag"><Flag cc={p.flag} /> {countryName(p.flag)}</span>}
            {p.city && <span class="tag">{p.city}</span>}
            {p.discord && <span class="tag">Discord: {p.discord}</span>}
          </div>
        </div>
      </div>
      {bio && <p class="p2-bio">{bio}</p>}
      {buttons}
      {mode !== 'public' && <div class="p2-nums">
        <div><b>{t ? minutesLabel(t.week_min || 0) : '–'}</b><small>this week</small></div>
        <div><b>{p.streak || 0}</b><small>day streak</small></div>
        <div><b>{(p.badges || []).length}</b><small>badges</small></div>
      </div>}
      {pinned.length > 0 && <div class="p2-medals">{pinned.map((b, i) => <div class="p2-medal" title={b.description}><Medal badge={b} i={i} size={56} /><small>{b.name}</small></div>)}</div>}
      {mode === 'self' && !pinned.length && <p class="muted small center">Your badges will show here.</p>}
      {t?.grid && <section class="p2-sec"><h3>Time studying</h3><TimeGrid days={t.grid} /></section>}
      {p.subjects?.length > 0 && <section class="p2-sec"><h3>Subjects</h3><SubjectTiles subjects={p.subjects} /></section>}
    </div>
  );
}

// Me › Stats head: avatar, name, @username and level, View profile, and a small Share.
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
      {err && <ErrorBox error={err} onRetry={load} />}
      {!p && !err && <Skeleton rows={2} />}
      {p && p.needsUsername && <div class="s-card"><p>Pick a username so friends can find you and you can share your profile.</p><Btn onClick={() => go && go('settings')}>Pick a username</Btn></div>}
      {p && !p.needsUsername && (
        <div class="me-head2">
          <a href={`#/u/${encodeURIComponent(p.username)}`} aria-label="View profile"><AvatarArt k={p.avatar} name={p.name || p.username} size={72} ring={PROFILE_COLOURS[p.colour || 0][0]} /></a>
          <div class="grow">
            <b class="me-name">{p.name || p.username}</b>
            <small class="muted">@{p.username}{p.level ? ` · ${levelName(p.level)}` : ''}</small>
            <a class="small" href={`#/u/${encodeURIComponent(p.username)}`}>View profile</a>
          </div>
          <Btn kind="primary" class="btn-sm" onClick={share}><Icon name="share" size={16} /> Share</Btn>
        </div>
      )}
      {extra}
    </div>
  );
}

export function ProfileView({ username, go }) {
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  const [menu, setMenu] = useState(false);
  const [preview, setPreview] = useState(false);
  const [edit, setEdit] = useState(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [CodeScreen, setCodeScreen] = useState(null);
  useEffect(() => { if (codeOpen && !CodeScreen) import('./MyCode.jsx').then((m) => setCodeScreen(() => m.MyCode)).catch(setErr); }, [codeOpen]);
  const [kudosBusy, setKudosBusy] = useState(false);
  const [duel, setDuel] = useState(null); // { Sheet, subjects } once "Duel" is pressed
  const [duelBusy, setDuelBusy] = useState(false);
  async function challenge() {
    if (preview) return;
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
  async function sendKudos() {
    if (preview || !p.last_post) return;
    setKudosBusy(true);
    try { const r = await kudos(p.last_post.id, 0); setP({ ...p, last_post: { ...p.last_post, mine: r.mine } }); } catch (e) { setErr(e); } finally { setKudosBusy(false); }
  }
  async function openEdit() { const m = await lazyEdit(); setEdit({ Sheet: m.ProfileEdit, open: true }); }
  const share = async () => { const open = await lazyShare(); open({ template: 'profile', profile: p }); };
  if (err && !p) return <div class="screen soc"><ErrorBox error={err} onRetry={load} /></div>;
  if (!p) return <div class="screen soc"><Skeleton rows={4} /></div>;
  const rel = p.relation;
  const self = rel === 'self';
  const asFriend = preview || rel === 'friend';
  const back = () => (history.length > 1 ? history.back() : go && go(self ? 'me' : 'friends'));
  let buttons = null;
  if (self && !preview) {
    buttons = (
      <>
        <Btn kind="primary" class="block p2-share" onClick={share}><Icon name="share" size={18} /> Share</Btn>
        <div class="icon-row">
          <button type="button" class="icon-tile" data-feature="me.my_code" onClick={() => setCodeOpen(true)}><span><Icon name="qr" size={22} /></span><small>My code</small></button>
          <button type="button" class="icon-tile" data-feature="me.profile_edit" onClick={openEdit}><span><Icon name="pencil" size={22} /></span><small>Edit</small></button>
          <button type="button" class="icon-tile" data-feature="learn.focus" aria-label="Focus timer" onClick={() => go && go('focus')}><span><Icon name="clock" size={22} /></span><small>Focus</small></button>
        </div>
      </>
    );
  } else if (asFriend && !p.bot) {
    const sent = p.last_post?.mine === 0;
    buttons = (
      <div class="p2-btns">
        <Btn kind="primary" loading={duelBusy} onClick={challenge}><Icon name="swords" size={18} /> Duel</Btn>
        <Btn kind="secondary" loading={kudosBusy} disabled={!preview && !p.last_post} aria-pressed={sent ? 'true' : 'false'} onClick={sendKudos}>{sent ? 'Kudos sent' : 'Kudos'}</Btn>
        {!preview && p.user_id && <Btn kind="ghost" aria-label="More" onClick={() => setMenu(true)}>…</Btn>}
      </div>
    );
  } else if (!self) {
    buttons = (
      <div class="p2-btns">
        {rel === 'none' && p.username && <Btn onClick={() => act(() => friendRequest(p.username))}>Add friend</Btn>}
        {rel === 'requested' && <span class="tag">Request sent</span>}
        {rel === 'asked_you' && <Btn onClick={() => act(() => friendRespond(p.user_id, true))}>Accept</Btn>}
        {p.user_id && <Btn kind="ghost" aria-label="More" onClick={() => setMenu(true)}>…</Btn>}
      </div>
    );
  }
  return (
    <div class="screen soc profile-view">
      <div class="p2-top">
        <Btn kind="ghost" onClick={back}>‹ Back</Btn>
        {self && !preview && <button type="button" class="chip eye-chip" onClick={() => setPreview(true)}><Icon name="eye" size={16} /> How others see you</button>}
      </div>
      {preview && <div class="p2-banner" role="status"><span>This is what friends see</span><Btn kind="secondary" class="btn-sm" onClick={() => setPreview(false)}>Done</Btn></div>}
      {err && <ErrorBox error={err} />}
      {!p.visible ? <div class="s-card center"><p>Profile is private.</p>{buttons}</div> : <ProfileCard p={p} mode={self && !preview ? 'self' : asFriend ? 'friend' : 'other'} buttons={buttons} onCode={self && !preview ? () => setCodeOpen(true) : null} />}
      {!self && p.visible && (p.bio || p.bio_phrase == null) && p.bio && <button type="button" class="link small p2-report" onClick={() => setMenu(true)}>Report bio</button>}
      <PersonMenu open={menu} who={{ user_id: p.user_id, username: p.username, name: p.name || p.username }} isFriend={rel === 'friend'} context="profile"
        onClose={() => setMenu(false)} onChanged={load} />
      {duel && <duel.Sheet open={duel.open} subjects={duel.subjects} friend={p.name || p.username} friendId={p.user_id} onClose={() => setDuel({ ...duel, open: false })} />}
      {edit && <edit.Sheet open={edit.open} p={p} onClose={() => setEdit({ ...edit, open: false })} onSaved={load} />}
      {codeOpen && CodeScreen && <CodeScreen p={p} onClose={() => setCodeOpen(false)} />}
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
      {p && p.visible && <ProfileCard p={p} mode="public" />}
      <p class="center"><a href="#/home">Practise CAIE past papers with CAIE Cracker</a></p>
    </div>
  );
}

export { profileLink };
