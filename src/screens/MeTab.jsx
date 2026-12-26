// Me tab (spec 05): the social profile on top, then the engine's pieces (week, predicted grades, grids,
// badges, study settings, parent report), then plan, classes and account rows. Sub-pages open in the tab.
import { Btn, ListRow } from '../kit.jsx';
import { Icon } from '../icons.jsx';
import { MeEngine } from '../engine/me.jsx';
import { MeSocial } from './social/Me.jsx';
import { SocialSettings } from './social/Settings.jsx';
import { PlanRow, RenewalNotice } from './Billing.jsx';
import { AndroidRow } from '../marketing/lazy.jsx';
import { Classes } from './Classes.jsx';
import { Teacher } from './Teacher.jsx';
import { Profile } from './Profile.jsx';

function Back({ go }) {
  return <Btn kind="quiet" onClick={() => go('me')}>Back to Me</Btn>;
}

export function MeTab(props) {
  const { user, me, go, subpage = '' } = props;
  const [first, second] = String(subpage || '').split('/');
  if (first === 'settings') return <><Back go={go} /><SocialSettings go={go} /></>;
  if (first === 'classes') return <><Back go={go} /><Classes go={go} /></>;
  if (first === 'teacher') return <><Back go={go} /><Teacher me={me} go={go} /></>;
  if (first === 'account') return <><Back go={go} /><Profile {...props} /></>;
  const focusBadge = first === 'badges' ? (second || null) : null;
  const extra = (
    <>
      <RenewalNotice me={me} />
      <MeEngine uid={user?.id} user={user} go={go} focusBadge={focusBadge} />
      <section class="card list-card list-rows me-rows">
        <ListRow lead={<Icon name="chart" />} title="Progress and history" sub="Weak spots, marks by topic and past quizzes" onClick={() => go('me/progress')} />
        <ListRow lead={<Icon name="coin" />} title="Credits and plan" trail={<span class="num">{me?.credits ?? 0}</span>} onClick={() => go('store')} />
        <PlanRow me={me} go={go} />
        <AndroidRow page="me" />
        <ListRow lead={<Icon name="friends" />} title="My classes" sub="Join a class with your teacher's code" onClick={() => go('me/classes')} />
        <ListRow lead={<Icon name="paper" />} title="I'm a teacher" onClick={() => go('me/teacher')} />
        <ListRow lead={<Icon name="me" />} title="Profile and privacy" sub="Username, flag, school and who sees what" onClick={() => go('me/settings')} />
        <ListRow lead={<Icon name="review" />} title="Account and appearance" sub="Name, theme and sign out" onClick={() => go('me/account')} />
        {(me?.settings?.support_enabled || me?.is_admin) && <ListRow lead={<Icon name="help" />} title="Help and support" sub="How things work, and asking for help" onClick={() => go('help')} />}
        {me?.is_admin && <ListRow lead={<Icon name="admin" />} title="Admin dashboard" onClick={() => go('admin')} />}
      </section>
    </>
  );
  return <MeSocial go={(r) => go(r === 'settings' ? 'me/settings' : r)} extra={extra} />;
}
