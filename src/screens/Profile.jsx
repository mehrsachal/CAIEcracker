import { useState } from 'preact/hooks';
import { signOutClean } from '../shell/device.js';
import { clearStudentData, saveProfile, sb } from '../api.js';
import { Btn, Sheet } from '../ui.jsx';

export function Profile({ user, profile, setProfile, me, go }) {
  const [name, setName] = useState(profile?.display_name || '');
  const [msg, setMsg] = useState(null);
  const [del, setDel] = useState(null);
  const [theme, setTheme] = useState(localStorage.getItem('cc.theme') || 'light');
  const pickTheme = (t) => { setTheme(t); localStorage.setItem('cc.theme', t); document.documentElement.dataset.theme = t; };
  async function save() {
    try {
      const p = await saveProfile(user, { display_name: name });
      setProfile(p); setMsg('Saved');
    } catch (e) { setMsg(e.message); }
  }
  return (
    <div class="screen profile">
      <div class="avatar">{(name || user.email || '?').slice(0, 1).toUpperCase()}</div>
      <h2>{name || 'Learner'}</h2>
      <p class="muted small">{user.email}</p>
      <section class="card">
        <label>Display name<input value={name} onInput={(e) => setName(e.target.value)} /></label>
        <label>Appearance
          <select value={theme} onChange={(e) => pickTheme(e.target.value)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="auto">Match my phone</option>
          </select>
        </label>
        <Btn class="block" onClick={save}>Save</Btn>
        {msg && <p class="form-ok">{msg}</p>}
      </section>
      <p class="legal-links tiny center"><a href="#/terms">Terms</a> · <a href="#/privacy">Privacy</a> · <a href="#/refunds">Refunds</a> · <a href="#/contact">Contact</a></p>
      <Btn kind="ghost" class="block" onClick={() => signOutClean(sb)}>Sign out</Btn>
      <button type="button" class="link center-link small" onClick={() => setDel({ typed: '' })}>Delete my account</button>
      <Sheet open={!!del} onClose={() => setDel(null)} title="Delete your account?">
        <p>Your progress, credits and history will be deleted within 30 days, and you'll be signed out now. Payment records the law asks us to keep stay. This can't be undone.</p>
        <label>Type DELETE to confirm<input value={del?.typed || ''} onInput={(e) => setDel({ ...del, typed: e.target.value })} autocapitalize="characters" /></label>
        {del?.err && <p class="form-error">{del.err}</p>}
        <Btn kind="danger" class="block" disabled={(del?.typed || '').trim().toUpperCase() !== 'DELETE' || del?.busy}
          onClick={async () => { setDel({ ...del, busy: true, err: null }); const { error } = await sb.rpc('app_request_account_deletion'); if (error) { setDel({ ...del, busy: false, err: error.message }); return; } clearStudentData(); sb.auth.signOut(); }}>Delete my account</Btn>
        <Btn kind="secondary" class="block" onClick={() => setDel(null)}>Keep my account</Btn>
      </Sheet>
    </div>
  );
}
