import { useState } from 'preact/hooks';
import { saveProfile, sb } from '../api.js';
import { Btn } from '../ui.jsx';
import { MeEngine } from '../engine/lazy.jsx';
import { PlanRow, RenewalNotice } from './Billing.jsx';

export function Profile({ user, profile, setProfile, me, go }) {
  const [name, setName] = useState(profile?.display_name || '');
  const [msg, setMsg] = useState(null);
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
      <MeEngine uid={user.id} user={user} go={go} />
      <RenewalNotice me={me} />
      <section class="card menu">
        <button class="menu-row" onClick={() => go('warmup')}><span>⚡ 60-second warm-up</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('friends')}><span>👥 Friends</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('me')}><span>🪪 My profile</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('settings')}><span>🔒 Profile and privacy</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('store')}><span>✨ Credits and plan</span><b>{me?.credits ?? 0} ›</b></button>
        <PlanRow me={me} go={go} />
        <button class="menu-row" onClick={() => go('classes')}><span>My classes</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('drills')}><span>Practical drills</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('teacher')}><span>I'm a teacher</span><b>›</b></button>
        {me?.is_admin && <button class="menu-row" onClick={() => go('admin')}><span>🛠 Admin dashboard</span><b>›</b></button>}
      </section>
      <p class="legal-links tiny center"><a href="#/terms">Terms</a> · <a href="#/privacy">Privacy</a> · <a href="#/refunds">Refunds</a> · <a href="#/contact">Contact</a></p>
      <Btn kind="ghost" class="block" onClick={() => { Object.keys(localStorage).filter((k) => k.startsWith('cc.boot.')).forEach((k) => localStorage.removeItem(k)); sb.auth.signOut(); }}>Sign out</Btn>
    </div>
  );
}
