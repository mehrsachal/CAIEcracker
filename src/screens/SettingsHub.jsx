// Settings (design spec 11 section 7): a search box and grouped icon rows, each a coloured tile, the label, the current
// value and a chevron. Sign out (asks once) and Delete account are always at the bottom. Under-16s see the same screen;
// their locked defaults show as values with a short note, never a switch to loosen them.
import { useState } from 'preact/hooks';
import { signOutClean } from '../shell/device.js';
import { clearStudentData, isMinorNow, sb } from '../api.js';
import { Btn } from '../kit.jsx';
import { Icon } from '../icons-more.jsx';
import { AndroidRow } from '../marketing/lazy.jsx';
import { canVibrate, motionOn, setMotion, setVibration, vibrationOn } from '../motion.js';

const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match my phone']];

function Row({ ic, colour, label, value, note, onClick, danger }) {
  return (
    <button type="button" class={`set-row ${danger ? 'danger' : ''}`} onClick={onClick}>
      <span class="set-ic" style={{ background: colour }} aria-hidden="true"><Icon name={ic} size={18} /></span>
      <span class="set-text"><b>{label}</b>{note && <small class="muted">{note}</small>}</span>
      {value && <span class="set-val">{value}</span>}
      <span class="set-chev" aria-hidden="true">›</span>
    </button>
  );
}

export function SettingsHub({ me, go }) {
  const [q, setQ] = useState('');
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('cc.theme') || 'light'; } catch (_) { return 'light'; } });
  const [askOut, setAskOut] = useState(false);
  const [mo, setMo] = useState(motionOn);
  const [vib, setVib] = useState(vibrationOn);
  const [canInstall, setCanInstall] = useState(() => typeof window !== 'undefined' && !!window.__ccInstall && window.matchMedia?.('(min-width: 700px)').matches);
  async function install() { const e = window.__ccInstall; if (!e) return; e.prompt(); try { await e.userChoice; } catch (_) { /* closed */ } window.__ccInstall = null; setCanInstall(false); }
  const minor = isMinorNow();
  const nextTheme = () => {
    const i = THEMES.findIndex(([k]) => k === theme); const t = THEMES[(i + 1) % THEMES.length][0];
    setTheme(t); try { localStorage.setItem('cc.theme', t); } catch (_) { /* private mode */ } document.documentElement.dataset.theme = t;
  };
  const groups = [
    ['Account', [
      { ic: 'me', colour: '#2F7CF6', label: 'Username', to: 'me/settings' },
      { ic: 'chat', colour: '#5B8DEF', label: 'Email, name and password', to: 'me/account' },
      { ic: 'school', colour: '#22B573', label: 'School and year', to: 'me/settings' },
      { ic: 'calendar', colour: '#8B5CF6', label: 'Age range', to: 'me/settings', note: minor ? 'To change to 16 or over, ask us from Help' : null },
    ]],
    ['App', [
      { ic: 'eye', colour: '#1B2145', label: 'Theme', value: THEMES.find(([k]) => k === theme)?.[1], run: nextTheme },
      { ic: 'flag', colour: '#F08A24', label: 'Tips', to: 'me/study' },
      { ic: 'zap', colour: '#8B5CF6', label: 'Animations', value: mo ? 'On' : 'Off', run: () => { setMotion(!mo); setMo(!mo); } },
      ...(canVibrate() ? [{ ic: 'heart', colour: '#FF7FA3', label: 'Vibration', value: vib ? 'On' : 'Off', run: () => { setVibration(!vib); setVib(!vib); } }] : []),
      ...(canInstall ? [{ ic: 'down', colour: '#22B573', label: 'Install on this computer', run: install }] : []),
      { ic: 'target', colour: '#F08A24', label: 'Daily goal and next exam', to: 'me/study' },
      { ic: 'chart', colour: '#D4213D', label: 'Progress and history', to: 'me/progress' },
    ]],
    ['Privacy and safety', [
      { ic: 'shield', colour: '#22B573', label: 'Who can find me', to: 'me/settings', value: minor ? 'Friends only' : null, note: minor ? 'Friends only for students under 16' : null },
      { ic: 'flag', colour: '#F08A24', label: 'Show my flag', to: 'me/settings' },
      { ic: 'userPlus', colour: '#2F7CF6', label: 'Friend requests', to: 'friends/people' },
      { ic: 'lock', colour: '#6E7499', label: 'Blocked students', to: 'me/settings' },
    ]],
    ['Plan and credits', [
      { ic: 'coin', colour: '#F5B800', label: 'Credits', value: String(me?.credits ?? 0), to: 'me/credits' },
      { ic: 'card', colour: '#2F7CF6', label: minor ? 'Redeem a code' : 'My plan, redeem a code, receipts', to: 'me/credits' },
    ]],
    ['Learning', [
      { ic: 'friends', colour: '#8B5CF6', label: 'My classes', to: 'me/classes' },
      { ic: 'paper', colour: '#5B8DEF', label: "I'm a teacher", to: 'me/teacher' },
      { ic: 'heart', colour: '#D4213D', label: 'Parent report', to: 'me/study' },
    ]],
    ['Help', [
      ...((me?.settings?.support_enabled || me?.is_admin) ? [{ ic: 'lifebuoy', colour: '#FF7FA3', label: 'Help and support', to: 'help' }] : []),
      { ic: 'shield', colour: '#22B573', label: 'Safety and helplines', to: 'help/numbers' },
      { ic: 'paper', colour: '#6E7499', label: 'Terms', to: 'terms' },
      { ic: 'paper', colour: '#6E7499', label: 'Privacy', to: 'privacy' },
      ...(me?.is_admin ? [{ ic: 'admin', colour: '#1B2145', label: 'Admin dashboard', to: 'admin' }] : []),
    ]],
  ];
  const needle = q.trim().toLowerCase();
  const shown = groups.map(([g, rows]) => [g, rows.filter((r) => !needle || r.label.toLowerCase().includes(needle) || g.toLowerCase().includes(needle))]).filter(([, rows]) => rows.length);
  return (
    <div class="settings-hub">
      <input class="input set-search" type="search" placeholder="Search settings" aria-label="Search settings" value={q} onInput={(e) => setQ(e.target.value)} />
      {shown.map(([g, rows]) => (
        <section class="set-group">
          <h3>{g}</h3>
          <div class="card list-card">{rows.map((r) => <Row {...r} onClick={r.run || (() => go(r.to))} />)}</div>
        </section>
      ))}
      {!shown.length && <p class="muted center">No setting matches “{q}”.</p>}
      {!needle && <AndroidRow page="me" />}
      <section class="set-group">
        <div class="card list-card">
          {!askOut ? <Row ic="me" colour="#6E7499" label="Sign out" onClick={() => setAskOut(true)} /> : (
            <div class="set-confirm" role="group" aria-label="Sign out?">
              <b>Sign out on this device?</b>
              <div class="row"><Btn onClick={() => signOutClean(sb)}>Sign out</Btn><Btn kind="ghost" onClick={() => setAskOut(false)}>Cancel</Btn></div>
            </div>
          )}
          <Row ic="alert" colour="#B01A33" label="Delete account" note="Explains what is deleted, then asks you to confirm" danger onClick={() => go('me/account')} />
        </div>
      </section>
    </div>
  );
}
