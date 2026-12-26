// The username box used at set-up, in the one-time ask and in Me (ledger 63): a live "taken" check while typing,
// three free suggestions, and a reminder not to use a real name.
import { useEffect, useRef, useState } from 'preact/hooks';
import { checkUsername } from '../../api/social.js';

export const AGE_RANGES = [['u13', 'Under 13'], ['13_15', '13 to 15'], ['16_17', '16 to 17'], ['18_plus', '18 or over'], ['na', 'Prefer not to say']];
export const youngAge = (a) => !a || a === 'u13' || a === '13_15' || a === 'na';

export function AgeChips({ value, onChange }) {
  return <div class="eng-setup-chips">{AGE_RANGES.map(([v, l]) => <button type="button" class={`chip ${value === v ? 'on' : ''}`} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

export function UsernameField({ value, onChange, current = null, label = 'Pick a username' }) {
  const [state, setState] = useState({ ok: !!value && value === current, message: null, suggestions: [] });
  const seq = useRef(0);
  useEffect(() => {
    const v = (value || '').trim().toLowerCase();
    const n = ++seq.current;
    if (v && v === current) { setState((s) => ({ ...s, ok: true, message: null })); onChange(value, true); return undefined; }
    const t = setTimeout(() => {
      checkUsername(v).then((r) => {
        if (n !== seq.current) return;
        setState({ ok: !!r.ok, message: v ? r.message : null, suggestions: r.suggestions || [] });
        onChange(value, !!r.ok);
      }).catch(() => { if (n === seq.current) { setState((s) => ({ ...s, ok: false })); onChange(value, false); } });
    }, v ? 400 : 0);
    return () => clearTimeout(t);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = (value || '').trim();
  return (
    <div class="uname-field">
      <label class="field"><span>{label}</span>
        <input value={value} maxLength={20} autoCapitalize="none" autoCorrect="off" spellcheck={false} placeholder="like steady_orbit"
          aria-invalid={v && !state.ok ? 'true' : 'false'} onInput={(e) => onChange(e.currentTarget.value, false)} />
      </label>
      {v && state.ok && v.toLowerCase() !== current && <p class="small form-ok" role="status">@{v.toLowerCase()} is free.</p>}
      {v && !state.ok && state.message && <p class="small form-err" role="status">{state.message}</p>}
      <p class="muted small">Don't use your real name. Friends find you by this.</p>
      {state.suggestions.length > 0 && !state.ok && (
        <div class="eng-setup-chips" aria-label="Free usernames">{state.suggestions.map((s) => <button type="button" class="chip" onClick={() => onChange(s, false)}>@{s}</button>)}</div>
      )}
    </div>
  );
}
