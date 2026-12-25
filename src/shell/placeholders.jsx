// Placeholders the shell shows until the social, arena and engine helpers plug in their screens.
import { Btn, ListRow, Nib } from '../kit.jsx';
import { Icon } from '../icons.jsx';
import { Profile } from '../screens/Profile.jsx';

export function FriendsPlaceholder({ go }) {
  return (
    <div class="screen friends">
      <h1>Friends</h1>
      <section class="card empty-state placeholder-card">
        <Nib size={56} mood="happy" />
        <p><b>Friends, duels and the live arena open here soon.</b></p>
        <p class="muted small">Meanwhile you can invite a friend from the Store and both get credits.</p>
        <Btn kind="secondary" onClick={() => go('store')}>Invite a friend</Btn>
      </section>
    </div>
  );
}

export function MePlaceholder(props) {
  const { go } = props;
  return (
    <div class="me">
      <section class="card list-card list-rows" style={{ marginTop: '4px' }}>
        <ListRow lead={<Icon name="chart" />} title="Progress and history" sub="Weak spots, marks by topic and past quizzes" onClick={() => go('me/progress')} />
      </section>
      <Profile {...props} />
    </div>
  );
}

export function ArenaPlaceholder({ go }) {
  return (
    <div class="screen">
      <section class="card empty-state placeholder-card">
        <Nib size={56} mood="thinking" />
        <p><b>The arena opens here soon.</b></p>
        <Btn kind="secondary" onClick={() => go('friends')}>Back to Friends</Btn>
      </section>
    </div>
  );
}

export function StudyPlanPlaceholder({ onClose, go }) {
  return (
    <div class="empty-state">
      <Nib size={56} mood="thinking" />
      <p>Your study plan builds from your exam date and the topics that need you most. It shows here soon.</p>
      <Btn kind="secondary" onClick={() => { onClose && onClose(); go('practice'); }}>Open Practice</Btn>
    </div>
  );
}
