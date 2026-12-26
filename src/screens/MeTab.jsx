// Me tab (spec 05, redone in spec 11 section 11): icon sub-tabs Stats, Badges, Credits and Settings, each fitting on a
// screen. Sub-pages (privacy, account, study, classes, teacher) open in the tab with a way back to Settings.
import { useState } from 'preact/hooks';
import { Btn } from '../kit.jsx';
import { MeEngine } from '../engine/me.jsx';
import { MeSocial } from './social/Me.jsx';
import { SocialSettings } from './social/Settings.jsx';
import { RenewalNotice } from './Billing.jsx';
import { Classes } from './Classes.jsx';
import { Teacher } from './Teacher.jsx';
import { Profile } from './Profile.jsx';
import { Store } from './Store.jsx';
import { SettingsHub } from './SettingsHub.jsx';
import { SubTabs, lastSub } from '../shell/SubTabs.jsx';

const SUBS = ['stats', 'badges', 'credits', 'prefs'];

function Back({ go }) {
  return <Btn kind="quiet" onClick={() => go('me/prefs')}>Back to Settings</Btn>;
}

export function MeTab(props) {
  const { user, me, go, subpage = '', refreshMe } = props;
  const [first, second] = String(subpage || '').split('/');
  const [view, setView] = useState(() => (SUBS.includes(first) ? first : lastSub('me', SUBS, 'stats')));
  if (first === 'settings') return <><Back go={go} /><SocialSettings go={go} /></>;
  if (first === 'classes') return <><Back go={go} /><Classes go={go} /></>;
  if (first === 'teacher') return <><Back go={go} /><Teacher me={me} go={go} /></>;
  if (first === 'account') return <><Back go={go} /><Profile {...props} /></>;
  if (first === 'study') return <><Back go={go} /><div class="screen"><MeEngine uid={user?.id} user={user} go={go} part="study" /></div></>;
  const v = SUBS.includes(first) ? first : view;
  const pick = (id) => { setView(id); go(`me/${id}`); };
  const tabs = (
    <SubTabs tab="me" label="Me" value={v} onChange={pick} items={[
      { id: 'stats', label: 'Stats', icon: 'chart' },
      { id: 'badges', label: 'Badges', icon: 'badge' },
      { id: 'credits', label: 'Credits', icon: 'coin' },
      { id: 'prefs', label: 'Settings', icon: 'gear' },
    ]} />
  );
  const goMe = (r) => go(r === 'settings' ? 'me/settings' : r);
  if (v === 'credits') return <div class="me-credits"><div class="screen me-tabs-wrap">{tabs}</div><Store me={me} refreshMe={refreshMe} /></div>;
  if (v === 'prefs') return <div class="screen">{tabs}<SettingsHub me={me} go={go} /></div>;
  if (v === 'badges') {
    return (
      <div class="screen">{tabs}
        <MeEngine uid={user?.id} user={user} go={go} part="badges" focusBadge={first === 'badges' ? (second || null) : null} />
        <p class="small muted center">Pin up to 3 badges to your profile: View profile, then Edit.</p>
      </div>
    );
  }
  const extra = (
    <>
      <RenewalNotice me={me} />
      <MeEngine uid={user?.id} user={user} go={go} part="stats" />
    </>
  );
  return <><div class="screen me-tabs-wrap">{tabs}</div><MeSocial go={goMe} extra={extra} /></>;
}
