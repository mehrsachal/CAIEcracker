// Student side of classes (F3): join with a teacher's code, see your classes, leave any time.
// A join link (#/classes?code=XXXX) fills the code in; the student still taps Join.
import { useEffect, useState } from 'preact/hooks';
import { JOIN_REASON, joinClass, leaveClass, myClasses, normaliseCode } from '../api/schools.js';
import { Btn, ErrorBox, Nib, Sheet } from '../ui.jsx';
import './schools.css';

const codeFromHash = () => normaliseCode((/[?&]code=([A-Za-z0-9-]+)/.exec(window.location.hash) || [])[1] || '');

export function Classes({ go }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [code, setCode] = useState(codeFromHash());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const load = async () => { setError(null); try { setList(await myClasses()); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, []);

  async function join(e) {
    e?.preventDefault?.();
    const c = normaliseCode(code);
    if (c.length !== 8) { setMsg({ bad: true, text: 'Class codes have 8 letters and numbers.' }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await joinClass(c);
      if (!r?.ok) setMsg({ bad: true, text: JOIN_REASON[r?.reason] || "That code didn't work." });
      else {
        setMsg({ text: r.already ? `You're already in ${r.name}.` : `You joined ${r.name}${r.teacher ? ` with ${r.teacher}` : ''}.` });
        setCode(''); load();
      }
    } catch (err) { setMsg({ bad: true, text: err.message }); }
    setBusy(false);
  }
  async function leave() {
    const c = leaving; setLeaving(null);
    try { await leaveClass(c.class_id); load(); } catch (err) { setError(err); }
  }

  return (
    <div class="screen sc-screen classes">
      <h2>My classes</h2>
      <form class="card" onSubmit={join}>
        <label>Class code from your teacher
          <input class="sc-input-code" value={code} maxLength={12} autocomplete="off" autocapitalize="characters" spellcheck={false}
            onInput={(e) => setCode(e.target.value)} placeholder="ABCD2345" aria-label="Class code" />
        </label>
        <p class="muted small">Your teacher will see your name and how much you practise, like questions answered and your streak. They can't message you, and you can leave any time.</p>
        <Btn class="block" type="submit" disabled={busy || !code.trim()}>{busy ? 'Joining…' : 'Join class'}</Btn>
        {msg && <p class={msg.bad ? 'form-err small' : 'form-ok small'}>{msg.text}</p>}
      </form>
      {error && <ErrorBox error={error} onRetry={load} />}
      {!list && !error && <div class="card"><div class="sc-row"><span class="muted">Loading your classes…</span></div></div>}
      {list && list.length === 0 && (
        <section class="card sc-row"><Nib size={56} mood="thinking" /><p class="grow">Classes you join show here. Ask your teacher for a code.</p></section>
      )}
      {list && list.length > 0 && (
        <ul class="card sc-list">
          {list.map((c) => (
            <li class="sc-row">
              <div class="grow"><b>{c.name}</b><br /><small class="muted">{[c.teacher, c.school_name].filter(Boolean).join(' · ')}</small></div>
              <Btn kind="ghost" onClick={() => setLeaving(c)}>Leave</Btn>
            </li>
          ))}
        </ul>
      )}
      <Btn kind="ghost" class="block" onClick={() => go('profile')}>Back to Me</Btn>
      <Sheet open={!!leaving} onClose={() => setLeaving(null)} title="Leave this class?">
        <p>You'll leave {leaving?.name}. Your teacher won't see your practice any more. Credits you got from them stay yours.</p>
        <Btn class="block" onClick={leave}>Leave class</Btn>
        <Btn kind="ghost" class="block" onClick={() => setLeaving(null)}>Stay</Btn>
      </Sheet>
    </div>
  );
}
