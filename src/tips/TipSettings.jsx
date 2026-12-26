// Settings › App: tips on or off, and the ones closed with the × back again.
import { useState } from 'preact/hooks';
import { Btn, Toggle } from '../kit.jsx';
import { unhide } from './tips.js';

export function TipSettings({ uid, off, onToggle }) {
  const [msg, setMsg] = useState(null);
  const back = async () => { setMsg(null); try { const n = await unhide(uid); setMsg(n ? `${n} hidden ${n === 1 ? 'tip' : 'tips'} can show again.` : 'No tips are hidden.'); } catch (_) { setMsg("That didn't work. Try again."); } };
  return (
    <>
      <Toggle on={!off} label="Tips" hint="One short tip a day at most, and only after you've practised." onChange={(on) => onToggle(!on)} />
      <Btn kind="quiet" onClick={back}>Show hidden tips again</Btn>
      {msg && <p class="small muted" role="status">{msg}</p>}
    </>
  );
}
