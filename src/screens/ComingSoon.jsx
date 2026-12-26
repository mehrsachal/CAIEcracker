import { LEVEL_NAME, SUBJECT_META } from '../api.js';
import { Btn, Nib, SubjectTile } from '../ui.jsx';

// Shown to accounts that can't see any past papers yet.
export function ComingSoon({ me, profile, go }) {
  const name = (profile?.display_name || '').split(' ')[0];
  const levels = ['O', 'A'].map((l) => ({ l, list: SUBJECT_META.filter((s) => s.level === l) }));
  return (
    <div class="screen soon">
      <section class="card soon-hero">
        <Nib size={96} mood="thinking" />
        <h2>{name ? `Hi ${name}, practice opens soon` : 'Practice opens soon'}</h2>
        <p class="muted">Your account is ready. Past-paper practice isn't open to students yet. Check back soon.</p>
        {me?.is_admin && <Btn kind="secondary" onClick={() => go('admin')}>Open admin</Btn>}
      </section>
      <section class="card">
        <h3>Subjects on the way</h3>
        {levels.map(({ l, list }) => (
          <div class="soon-level">
            <h4 class="label">{LEVEL_NAME[l]}</h4>
            <div class="soon-chips">
              {list.map((s) => <span class="soon-chip" style={{ '--accent': s.color }}><SubjectTile subject={s} size={20} />{s.name}</span>)}
            </div>
          </div>
        ))}
      </section>
      <section class="card soon-foot">
        <p class="muted small">You can still set your name and daily goal in your profile.</p>
        <Btn kind="secondary" onClick={() => go('profile')}>Go to profile</Btn>
      </section>
    </div>
  );
}
