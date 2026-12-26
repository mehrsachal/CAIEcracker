// Settings › Profile and Privacy (spec 05): every privacy switch in one place, plain words under each.
import { useEffect, useState } from 'preact/hooks';
import { blockUser, blockedList, countryName, saveSocial, setAgeRange, setFlag, setSchool, setUsername, socialMe } from '../../api/social.js';
import { AgeChips, youngAge } from './UsernameField.jsx';
import { Btn, ErrorBox, Sheet, Toggle } from '../../ui.jsx';
import { Flag, Skeleton } from './common.jsx';
import { FlagPicker, SchoolPicker } from './pickers.jsx';

export function SocialSettings({ go }) {
  const [me, setMe] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [uname, setUname] = useState('');
  const [unameAsk, setUnameAsk] = useState(false);
  const [discord, setDiscord] = useState('');
  const [city, setCity] = useState('');
  // Text fields save when you leave them (preact/compat turns onChange into onInput, which would save on every key).
  const [flagOpen, setFlagOpen] = useState(false);
  const [schoolOpen, setSchoolOpen] = useState(false);
  const [blocked, setBlocked] = useState(null);
  const load = () => socialMe(true).then((m) => { setMe(m); setUname(m.username || ''); setDiscord(m.discord_username || ''); setCity(m.city || ''); }).catch(setErr);
  useEffect(() => { load(); }, []);
  const run = async (fn, ok = 'Saved') => {
    setErr(null); setMsg(null);
    try { const m = await fn(); if (m && m.ready !== undefined) { setMe(m); setDiscord(m.discord_username || ''); setCity(m.city || ''); } setMsg(ok); } catch (e) { setErr(e); }
  };
  const save = (patch) => run(() => saveSocial(patch));
  if (!me) return <div class="screen soc">{err ? <ErrorBox error={err} onRetry={load} /> : <Skeleton rows={6} />}</div>;
  const vis = me.effective_visibility || (me.profile_visibility === 'auto' ? (me.minor ? 'friends' : 'school') : me.profile_visibility);
  return (
    <div class="screen soc settings-social">
      <h2>Profile and privacy</h2>
      <div class="s-card">
        <h3>Profile</h3>
        <label>Username
          <input class="s-input" value={uname} maxLength={20} autoCapitalize="none" autoComplete="off" onInput={(e) => setUname(e.target.value.toLowerCase())} />
        </label>
        {/* First change free, then a price set in Admin, at most once a day (ledger 63). The price shows before they confirm. */}
        <p class="small muted">3 to 20 letters, numbers, dots or underscores. {me.username_price > 0 ? `A change costs ${me.username_price} credits, once a day at most.` : 'Your next change is free.'} Don't use your real name.</p>
        {!me.username_can_change && me.username_next_change_at && <p class="small muted">You can change it again after {new Date(me.username_next_change_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.</p>}
        {uname !== (me.username || '') && !unameAsk && <Btn class="block" disabled={!me.username_can_change} onClick={() => setUnameAsk(true)}>Save username</Btn>}
        {uname !== (me.username || '') && unameAsk && (
          <div class="confirm">
            <p class="small">{me.username_price > 0 ? `Change to @${uname} for ${me.username_price} credits?` : `Change to @${uname}?${me.username ? " This uses your free change." : ""}`}</p>
            <Btn class="block" onClick={() => { setUnameAsk(false); run(() => setUsername(uname, me.username_price > 0 ? me.username_price : null)); }}>{me.username_price > 0 ? `Change for ${me.username_price} credits` : 'Change it'}</Btn>
            <Btn kind="ghost" class="block" onClick={() => setUnameAsk(false)}>Cancel</Btn>
          </div>
        )}
        {/* Age range (tester U4): younger takes effect at once; older once, then 30 days after the last raise. Only the student sees it. */}
        <p class="label" style={{ marginTop: '12px' }}>Age</p>
        <AgeChips value={me.age_range} onChange={(v) => run(() => setAgeRange(v).then(() => socialMe(true)))} />
        <p class="small muted">Only you see this. {youngAge(me.age_range) && me.age_range ? 'To change to 16 or over, ask us from Help.' : me.age_can_raise === false ? 'You can move to an older range 30 days after your last change.' : 'It sets safer defaults for younger students.'}</p>
        <div class="row">
          <div class="grow"><b>Flag</b><small>{me.flag_country ? <><Flag cc={me.flag_country} /> {countryName(me.flag_country)}{me.flag_hidden ? ' · hidden' : ''}</> : 'Not picked yet'}</small></div>
          {me.flag_can_change && <Btn kind="ghost" onClick={() => setFlagOpen(true)}>{me.flag_country ? 'Change' : 'Pick'}</Btn>}
        </div>
        {me.flag_confirmed && !me.flag_can_change && <p class="small muted">You have used your one flag change. You can still hide it.</p>}
        <div class="row">
          <div class="grow"><b>School</b><small>{me.school ? `${me.school.name}${me.school.city ? `, ${me.school.city}` : ''}` : 'Not set'}</small></div>
          {me.school && <Btn kind="ghost" onClick={() => go && go(`school/${me.school.id}`)}>Open</Btn>}
          {me.school_can_change && <Btn kind="ghost" onClick={() => setSchoolOpen(true)}>{me.school ? 'Change' : 'Add'}</Btn>}
        </div>
        {me.school && !me.school_can_change && <p class="small muted">You can change your school 30 days after the last change.</p>}
        <label>City (only friends see it, and only if you turn it on)
          <input class="s-input" value={city} maxLength={40} onInput={(e) => setCity(e.target.value)} onBlur={() => city !== (me.city || '') && save({ city })} />
        </label>
        <label>Discord name
          <input class="s-input" value={discord} maxLength={32} autoCapitalize="none" onInput={(e) => setDiscord(e.target.value)} onBlur={() => discord !== (me.discord_username || '') && save({ discord_username: discord })} />
        </label>
      </div>

      <div class="s-card">
        <h3>Privacy</h3>
        <p><b>Who can see my profile</b></p>
        {[['public', 'Everyone with the link'], ['school', 'Friends and my school'], ['friends', 'Friends only']]
          .filter(([id]) => !(id === 'public' && me.minor))
          .map(([id, label]) => (
            <label class="row" style={{ cursor: 'pointer' }}><input type="radio" name="vis" checked={vis === id} onChange={() => save({ profile_visibility: id })} /> <span class="grow">{label}</span></label>
          ))}
        {me.minor && <p class="small muted">Students under 16 can show their profile to friends and their school only.</p>}
        <Toggle on={me.is_searchable} label="Let people find me by username" hint={me.minor ? 'Only students under 16 at your school can find you. Anyone else needs your invite link.' : 'Friends can search for your username to add you.'} onChange={(v) => save({ is_searchable: v })} />
        <Toggle on={me.show_city} label="Show my city to friends" hint={me.city ? 'Only your friends see it. Never strangers.' : 'Add your city above first.'} onChange={(v) => me.city && save({ show_city: v })} />
        <Toggle on={!me.flag_hidden} label="Show my flag" hint="On your profile, boards, the arena and the feed." onChange={(v) => save({ flag_hidden: !v })} />
        <Toggle on={me.show_discord} label="Show my Discord name to friends" hint={me.discord_username ? 'Only friends see it.' : 'Add your Discord name above first.'} onChange={(v) => me.discord_username && save({ show_discord: v })} />
        <Toggle on={me.show_grades} label="Show my predicted grades" hint="On your profile for people who can see it." onChange={(v) => save({ show_grades: v })} />
        <Toggle on={me.show_study_time} label="Show my study time to friends" hint="Minutes this week and your 5-week grid." onChange={(v) => save({ show_study_time: v })} />
        <Toggle on={me.share_activity} label="Share my wins in the feed" hint="Finished papers, streaks and badges, for friends and your school." onChange={(v) => save({ share_activity: v })} />
        {!me.minor && <Toggle on={me.near_you} label='Appear in "Near you"' hint="Students 16 and over in your city can see you as a suggestion. Never your distance." onChange={(v) => save({ near_you: v })} />}
        <button class="row" style={{ width: '100%', background: 'none', border: 0, font: 'inherit', textAlign: 'left' }} onClick={() => blockedList().then(setBlocked).catch(setErr)}>
          <div class="grow"><b>Blocked accounts</b></div><span>›</span>
        </button>
      </div>
      {msg && <p class="form-ok">{msg}</p>}
      {err && <p class="form-err">{err.message}</p>}

      <FlagPicker open={flagOpen} current={me.flag_country} onClose={() => setFlagOpen(false)}
        onPick={(c) => { setFlagOpen(false); run(() => setFlag(c)); }} />
      <SchoolPicker open={schoolOpen} country={me.flag_country} city={me.city} onClose={() => setSchoolOpen(false)}
        onPick={(s) => { setSchoolOpen(false); run(() => setSchool(s ? s.id : null)); }} />
      {/* Discord: asked once after it's added; off until they say yes */}
      <Sheet open={!!me.ask_discord} onClose={() => save({ discord_asked: true })} title="Show your Discord name?">
        <p>Your friends would see <b>{me.discord_username}</b> on your profile. Strangers never see it.</p>
        <Btn class="block" onClick={() => save({ show_discord: true })}>Show it to friends</Btn>
        <Btn kind="ghost" class="block" onClick={() => save({ show_discord: false })}>Keep it hidden</Btn>
      </Sheet>
      <Sheet open={!!blocked} onClose={() => setBlocked(null)} title="Blocked accounts">
        <div class="soc">
          {blocked && !blocked.length && <p class="muted">You haven't blocked anyone.</p>}
          {(blocked || []).map((b) => (
            <div class="row"><div class="grow"><b>@{b.username || 'student'}</b></div>
              <Btn kind="secondary" onClick={async () => { await blockUser(b.user_id, false); setBlocked(await blockedList()); }}>Unblock</Btn></div>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
