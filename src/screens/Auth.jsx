import { useEffect, useState } from 'preact/hooks';
import { SUBJECT_META, cachedSigninOptions, loadSigninOptions, sb } from '../api.js';
import { Btn } from '../kit.jsx';
import { AndroidRow } from '../marketing/lazy.jsx';

// Whatever a visitor typed into the static sign-in form (index.html) before the scripts arrived.
let typed = null;
export function setTyped(t) { typed = t; }
function takeTyped() { const t = typed || {}; typed = null; return t; }

const redirect = () => window.location.origin + window.location.pathname;

export function Auth() {
  const [first] = useState(takeTyped);
  const [mode, setMode] = useState('signin'); // signin | signup | magic | reset
  const [email, setEmail] = useState(first.email || '');
  const [password, setPassword] = useState(first.password || '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  // "Continue with Google" (spec 08) shows only when Admin has switched google_signin on.
  const [google, setGoogle] = useState(() => cachedSigninOptions().google === true);
  useEffect(() => { let live = true; loadSigninOptions().then((o) => { if (live) setGoogle(o.google === true); }); return () => { live = false; }; }, []);

  async function withGoogle() {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect() } });
      if (error) throw error;
    } catch (ex) {
      setErr(ex.message || String(ex));
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(null); setMsg(null);
    try {
      if (mode === 'signin') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({
          email, password,
          options: { emailRedirectTo: redirect(), data: { display_name: name || email.split('@')[0] } },
        });
        if (error) throw error;
        if (!data.session) setMsg('Check your email and tap the confirmation link, then sign in here.');
      } else if (mode === 'magic') {
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect() } });
        if (error) throw error;
        setMsg('We sent you a sign-in link. Open it on this device.');
      } else if (mode === 'reset') {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect() });
        if (error) throw error;
        setMsg('If that email has an account, a reset link is on its way.');
      }
    } catch (ex) {
      setErr(ex.message || String(ex));
    } finally {
      setBusy(false);
    }
  }

  const titles = { signin: 'Welcome back', signup: 'Create your account', magic: 'Sign in with a link', reset: 'Reset your password' };

  return (
    <div class="auth">
      <div class="auth-hero">
        <picture class="brand-logo">
          <source srcset="./logo-dark.svg" media="(prefers-color-scheme: dark)" />
          <img src="./logo-light.svg" alt="CAIE Cracker" width="280" height="80" />
        </picture>
        <h1>Past papers, one tap at a time.</h1>
        <p class="lede">O Level and A Level practice in {SUBJECT_META.length} subjects, marked the way examiners mark.</p>
        <ul class="proof"><li>Exam-style questions</li><li>Mark schemes and AI checking</li><li>Free to start</li></ul>
      </div>
      <form class="card auth-card" onSubmit={submit}>
        <h2>{titles[mode]}</h2>
        {google && (mode === 'signin' || mode === 'signup') && (
          <>
            <Btn type="button" class="block google-btn" disabled={busy} onClick={withGoogle}>Continue with Google</Btn>
            <p class="auth-or muted tiny center">or use your email</p>
          </>
        )}
        {mode === 'signup' && (
          <label>Name<input value={name} onInput={(e) => setName(e.target.value)} autocomplete="name" placeholder="What should we call you?" /></label>
        )}
        <label>Email<input id="s-email" type="email" required value={email} onInput={(e) => setEmail(e.target.value)} autocomplete="email" /></label>
        {(mode === 'signin' || mode === 'signup') && (
          <label>Password<input id="s-password" type="password" required minLength={6} value={password} onInput={(e) => setPassword(e.target.value)}
            autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
        )}
        {err && <p class="form-error">{err}</p>}
        {msg && <p class="form-ok">{msg}</p>}
        <Btn type="submit" kind={google && (mode === 'signin' || mode === 'signup') ? 'secondary' : 'primary'} disabled={busy} class="block">
          {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Sign up' : mode === 'magic' ? 'Email me a link' : 'Send reset link'}
        </Btn>
        <div class="auth-links">
          {mode !== 'signin' && <a onClick={() => setMode('signin')}>I have an account</a>}
          {mode !== 'signup' && <a onClick={() => setMode('signup')}>Create an account</a>}
          {mode !== 'magic' && <a onClick={() => setMode('magic')}>Sign in with an email link</a>}
          {mode === 'signin' && <a onClick={() => setMode('reset')}>Forgot password?</a>}
        </div>
        {mode === 'signup' && <p class="muted tiny center">By creating an account you agree to the <a href="#/terms">terms</a> and <a href="#/privacy">privacy policy</a>.</p>}
        <p class="legal-links tiny center"><a href="#/terms">Terms</a> · <a href="#/privacy">Privacy</a> · <a href="#/refunds">Refunds</a> · <a href="#/contact">Contact</a></p>
      </form>
      <AndroidRow page="landing" />
    </div>
  );
}

export function NewPassword({ onDone }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { error } = await sb.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  }
  return (
    <div class="auth">
      <form class="card auth-card" onSubmit={save}>
        <h2>Choose a new password</h2>
        <label>New password<input type="password" minLength={6} required value={pw} onInput={(e) => setPw(e.target.value)} autocomplete="new-password" /></label>
        {err && <p class="form-error">{err}</p>}
        <Btn type="submit" disabled={busy} class="block">Save password</Btn>
      </form>
    </div>
  );
}
