// "Who's studying?" (design spec 11 section 16): students who signed in on this computer, first name only.
// Picking one, or "Add another student", signs out cleanly and opens sign-in: there is no silent switch.
import { sb } from '../api.js';
import { Btn, Sheet } from '../kit.jsx';
import { forgetStudent, knownStudents, signOutClean } from './device.js';

export function Switcher({ uid, onClose }) {
  const list = knownStudents();
  return (
    <Sheet open onClose={onClose} title="Who's studying?">
      <div class="switch-list">
        {list.map((s) => (
          <div class="switch-row">
            <span class="sa-av" aria-hidden="true">{(s.name || '?').slice(0, 1).toUpperCase()}</span>
            <b class="grow">{s.name}{s.id === uid ? ' (signed in now)' : ''}</b>
            {s.id !== uid && <Btn kind="secondary" class="btn-sm" onClick={() => signOutClean(sb)}>Sign in</Btn>}
            {s.id !== uid && <button type="button" class="link small" onClick={() => { forgetStudent(s.id); onClose(); }}>Remove</button>}
          </div>
        ))}
      </div>
      <p class="muted small">Switching always asks for that student's password or sign-in link.</p>
      <div class="sheet-actions">
        <Btn class="block" onClick={() => signOutClean(sb)}>Add another student</Btn>
        <Btn kind="secondary" class="block" onClick={() => signOutClean(sb, { forget: true, uid })}>Sign out and remove me from this computer</Btn>
      </div>
    </Sheet>
  );
}
