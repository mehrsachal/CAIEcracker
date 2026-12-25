import { useState } from 'preact/hooks';
import { saveProfile, sb } from '../api.js';
import { Btn } from '../ui.jsx';
import { PlanRow, RenewalNotice } from './Billing.jsx';

export function Profile({ user, profile, setProfile, me, go }) {
  const [name, setName] = useState(profile?.display_name || '');
  const [goal, setGoal] = useState(profile?.daily_goal_xp || 30);
  const [msg, setMsg] = useState(null);
  const [theme, setTheme] = useState(localStorage.getItem('cc.theme') || 'light');
  const pickTheme = (t) => { setTheme(t); localStorage.setItem('cc.theme', t); document.documentElement.dataset.theme = t; };
  async function save() {
    try {
      const p = await saveProfile(user, { display_name: name, daily_goal_xp: Number(goal) });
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
        <label>Daily goal
          <select value={goal} onChange={(e) => setGoal(e.target.value)}>
            <option value="10">Casual · 10 XP</option>
            <option value="30">Regular · 30 XP</option>
            <option value="50">Serious · 50 XP</option>
            <option value="100">Intense · 100 XP</option>
          </select>
        </label>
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
      <RenewalNotice me={me} />
      <section class="card menu">
        <button class="menu-row" onClick={() => go('store')}><span>✨ Credits and plan</span><b>{me?.credits ?? 0} ›</b></button>
        <PlanRow me={me} go={go} />
        <button class="menu-row" onClick={() => go('classes')}><span>My classes</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('drills')}><span>Practical drills</span><b>›</b></button>
        <button class="menu-row" onClick={() => go('teacher')}><span>I'm a teacher</span><b>›</b></button>
        {me?.is_admin && <button class="menu-row" onClick={() => go('admin')}><span>🛠 Admin dashboard</span><b>›</b></button>}
      </section>
      <section class="card small muted">
        <p>XP: 2 per mark, plus 5 for each lesson (25 for a full paper) and 5 for a perfect score. Practise every day to keep your streak.</p>
      </section>
      <p class="legal-links tiny center"><a href="#/terms">Terms</a> · <a href="#/privacy">Privacy</a> · <a href="#/refunds">Refunds</a> · <a href="#/contact">Contact</a></p>
      <Btn kind="ghost" class="block" onClick={() => { Object.keys(localStorage).filter((k) => k.startsWith('cc.boot.')).forEach((k) => localStorage.removeItem(k)); sb.auth.signOut(); }}>Sign out</Btn>
    </div>
  );
}
