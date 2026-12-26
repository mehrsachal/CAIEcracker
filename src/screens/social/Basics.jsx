// Asked once of students who joined before usernames and age ranges were part of set-up (ledger 63, Dec 26).
// Shown before the app until both are answered; a username is required, and "Prefer not to say" answers the age.
import { useState } from 'preact/hooks';
import { setAgeRange, setUsername } from '../../api/social.js';
import { Btn } from '../../kit.jsx';
import { AgeChips, UsernameField } from './UsernameField.jsx';

export default function Basics({ need, onDone }) {
  const [uname, setUname] = useState('');
  const [ok, setOk] = useState(!need.username);
  const [age, setAge] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function save() {
    setBusy(true); setErr(null);
    try {
      if (need.username) await setUsername(uname);
      if (need.age_range) await setAgeRange(age);
      onDone();
    } catch (e) { setErr(e.message || 'That could not be saved.'); setBusy(false); }
  }
  return (
    <div class="onb basics">
      <h2>Two quick things</h2>
      {need.username && <UsernameField value={uname} onChange={(v, good) => { setUname(v); setOk(good); }} />}
      {need.age_range && (
        <>
          <p class="label">Age</p>
          <AgeChips value={age} onChange={setAge} />
          {(age === 'u13' || age === '13_15') && <p class="notice small">Under 16? Check with a parent, and don't share your real name or school.</p>}
          <p class="muted small">Only you see this. It sets safer defaults for younger students.</p>
        </>
      )}
      {err && <p class="small form-err" role="alert">{err}</p>}
      <div class="footer"><Btn class="block" disabled={busy || !ok || (need.age_range && !age)} onClick={save}>{busy ? 'Saving…' : 'Continue'}</Btn></div>
    </div>
  );
}
