import { useEffect, useState } from 'preact/hooks';
import { isShared, setShared as setSharedFlag } from '../shell/device.js';
import { SUBJECT_META, cachedSigninOptions, loadSigninOptions, sb } from '../api.js';
import { Btn } from '../kit.jsx';
import { AndroidRow } from '../marketing/lazy.jsx';

// Whatever a visitor typed into the static sign-in form (index.html) before the scripts arrived.
let typed = null;
export function setTyped(t) { typed = t; }
function takeTyped() { const t = typed || {}; typed = null; return t; }

// Referral code on sign-up (ledger 65): closed unless they came from an invite link, which fills it in. It never
// blocks the sign-up; the code is saved on the device and claimed after the email is confirmed or Google signs them in.
const REF_WHY = {
  bad_code: "That isn't an invite code we know. Check it with your friend, or carry on without it. Voucher codes go in Credits once you're signed in.",
  slow: 'Too many tries from here. You can add a code in Credits later.',
};
const savedInvite = () => { try { return localStorage.getItem('cc.invite') || ''; } catch (_) { return ''; } };
export function keepReferral(code) {
  const c = String(code || '').trim().toUpperCase();
  try { if (c) localStorage.setItem('cc.invite', c); else localStorage.removeItem('cc.invite'); } catch (_) { /* private mode */ }
}
function Referral({ code, setCode, onResult }) {
  const [open, setOpen] = useState(!!code);
  const [info, setInfo] = useState(null);
  useEffect(() => {
    const c = code.trim().toUpperCase();
    if (c.length < 4) { setInfo(null); return undefined; }
    const t = setTimeout(() => { sb.rpc('app_invite_preview', { p_code: c }).then(({ data }) => { setInfo(data || null); onResult?.(data || null); }).catch(() => setInfo(null)); }, 500);
    return () => clearTimeout(t);
  }, [code]);
  if (!open) return <button type="button" class="link-btn small" onClick={() => setOpen(true)}>Have a referral code?</button>;
  return (
    <div class="referral">
      <label>Referral code (optional)<input value={code} maxLength={24} autoCapitalize="characters" autocomplete="off" onInput={(e) => setCode(e.target.value)} /></label>
      {info?.ok && <p class="small form-ok">Invited by {info.by ? `@${info.by}` : 'a friend'}. You both get {info.credits} free credits once you confirm your email and practise.</p>}
      {info && !info.ok && REF_WHY[info.reason] && <p class="small muted">{REF_WHY[info.reason]}</p>}
    </div>
  );
}

const redirect = () => window.location.origin + window.location.pathname;

export function Auth() {
  const [first] = useState(takeTyped);
  const [shared, setShared] = useState(isShared);
  // First visit on this device opens on Create account; an invite link too (tester P4, P6).
  // main.jsx saves the code and moves to #/home before this screen opens, so read the saved code too (tester P4 retest).
  const invite = /^#\/join\/[A-Za-z0-9]{4,20}/.test(window.location.hash) || (() => { try { return !!localStorage.getItem('cc.invite'); } catch (_) { return false; } })();
  const seen = (() => { try { return !!localStorage.getItem('cc.seen'); } catch (_) { return true; } })();
  const [mode, setMode] = useState(invite || !seen ? 'signup' : 'signin'); // signin | signup | magic | reset
  useEffect(() => { try { localStorage.setItem('cc.seen', '1'); } catch (_) { /* private mode */ } }, []);
  // An expired or used email link comes back with an error in the address (tester P3).
  const expired = /error_code=(otp_expired|access_denied)|error=access_denied/.test(window.location.hash);
  const [showPw, setShowPw] = useState(false);
  const [email, setEmail] = useState(first.email || '');
  const [password, setPassword] = useState(first.password || '');
  const [name, setName] = useState('');
  const [ref, setRef] = useState(savedInvite);
  // A saved code that turns out wrong is dropped, so later visits don't say a friend invited them (tester U3).
  const [inviteOk, setInviteOk] = useState(true);
  const onRef = (r) => { if (r && !r.ok && r.reason === 'bad_code') { setInviteOk(false); keepReferral(''); } else if (r?.ok) setInviteOk(true); };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { if (expired) { setMode('magic'); setErr('That link has expired or was already used. Send yourself a new one.'); } }, []);
  // "Continue with Google" (spec 08) shows only when Admin has switched google_signin on.
  const [opts, setOpts] = useState(() => cachedSigninOptions());
  const google = opts.google === true;
  useEffect(() => { let live = true; loadSigninOptions().then((o) => { if (live) setOpts(o); }); return () => { live = false; }; }, []);
  // Bot check (ledger 59): shown only once Admin saved a Turnstile site key; each token is used once.
  const [captcha, setCaptcha] = useState('');
  const [captchaN, setCaptchaN] = useState(0);
  const needCaptcha = !!opts.turnstile;
  const used = () => { if (needCaptcha) { setCaptcha(''); setCaptchaN((n) => n + 1); } };
  const cap = needCaptcha ? { captchaToken: captcha } : {};
  // Phone sign-up (ledger 60): only when Admin switched it on and a gateway is set up.
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);

  async function withGoogle() {
    setBusy(true); setErr(null); setMsg(null);
    if (mode === 'signup') keepReferral(ref);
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
    if (mode === 'signup') keepReferral(ref);
    try {
      if (needCaptcha && !captcha && !(mode === 'phone' && codeSent)) throw new Error('Please finish the quick check above the button first.');
      if (mode === 'phone') {
        const num = phone.replace(/[^0-9+]/g, '');
        if (!codeSent) {
          const { error } = await sb.auth.signInWithOtp({ phone: num, options: { ...cap, data: { display_name: name || 'Student' } } });
          if (error) throw error;
          setCodeSent(true); setMsg('We sent a code by text message. Type it below.');
        } else {
          const { error } = await sb.auth.verifyOtp({ phone: num, token: code.trim(), type: 'sms' });
          if (error) throw error;
        }
      } else if (mode === 'signin') {
        const { error } = await sb.auth.signInWithPassword({ email, password, options: cap });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({
          email, password,
          options: { emailRedirectTo: redirect(), data: { display_name: name || email.split('@')[0] }, ...cap },
        });
        if (error) throw error;
        if (!data.session) setMsg('Check your email and tap the confirmation link, then sign in here.');
      } else if (mode === 'magic') {
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect(), shouldCreateUser: false, ...cap } });
        if (error) throw /signups not allowed|not found|user not found/i.test(error.message || '') ? new Error('No account uses that email yet. Create an account first.') : error;
        setMsg('We sent you a sign-in link. Open it on this device.');
      } else if (mode === 'reset') {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect(), ...cap });
        if (error) throw error;
        setMsg('If that email has an account, a reset link is on its way.');
      }
    } catch (ex) {
      setErr(ex.message || String(ex));
    } finally {
      used();
      setBusy(false);
    }
  }

  const titles = { signin: 'Welcome back', signup: 'Create your account', magic: 'Sign in with a link', reset: 'Reset your password', phone: 'Use your phone number' };

  return (
    <div class="auth">
      <div class="auth-hero">
        <picture class="brand-logo">
          <img src="./logo-light.svg" alt="CAIE Cracker" width="280" height="80" />
        </picture>
        <h1>Past papers, one tap at a time.</h1>
        <p class="lede">O Level and A Level practice in {SUBJECT_META.length} subjects, marked the way examiners mark.</p>
        <ul class="proof"><li>Exam-style questions</li><li>Mark schemes and AI checking</li><li>Free to start</li></ul>
      </div>
      <form class="card auth-card" onSubmit={submit}>
        <h2>{titles[mode]}</h2>
        {invite && inviteOk && mode === 'signup' && <p class="small muted">A friend invited you. The invite counts once you confirm your email and answer a few questions.</p>}
        {mode === 'signup' && <Referral code={ref} setCode={setRef} onResult={onRef} />}
        {google && (mode === 'signin' || mode === 'signup') && (
          <>
            <Btn type="button" class="block google-btn" disabled={busy} onClick={withGoogle}>Continue with Google</Btn>
            <p class="auth-or muted tiny center">or use your email</p>
          </>
        )}
        {mode === 'signup' && (
          <label>Name<input value={name} onInput={(e) => setName(e.target.value)} autocomplete="name" placeholder="What should we call you?" /></label>
        )}
        {mode !== 'phone' && <label>Email<input id="s-email" type="email" required value={email} onInput={(e) => setEmail(e.target.value)} autocomplete="email" /></label>}
        {mode === 'phone' && !codeSent && <label>Phone number<input type="tel" required value={phone} onInput={(e) => setPhone(e.target.value)} autocomplete="tel" placeholder="+92 300 1234567" /></label>}
        {mode === 'phone' && codeSent && <label>Code from the text message<input inputmode="numeric" required value={code} onInput={(e) => setCode(e.target.value)} autocomplete="one-time-code" /></label>}
        {(mode === 'signin' || mode === 'signup') && (
          <label>Password{mode === 'signup' && <span class="muted tiny"> (at least 6 characters)</span>}
            <span class="pw-row"><input id="s-password" type={showPw ? 'text' : 'password'} required minLength={6} value={password} onInput={(e) => setPassword(e.target.value)}
              autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} />
            <button type="button" class="pw-show" aria-pressed={showPw ? 'true' : 'false'} onClick={() => setShowPw(!showPw)}>{showPw ? 'Hide' : 'Show'}</button></span></label>
        )}
        {(mode === 'signin' || mode === 'magic' || mode === 'signup') && (
          <label class="shared-box"><input type="checkbox" checked={shared} onChange={(e) => { setShared(e.target.checked); setSharedFlag(e.target.checked); }} />
            <span>This is a shared computer <small class="muted">(don't keep me signed in; sign out after 30 minutes idle)</small></span></label>
        )}
        {needCaptcha && !(mode === 'phone' && codeSent) && <BotCheck key={captchaN} siteKey={opts.turnstile} onToken={setCaptcha} />}
        {err && <p class="form-error">{err}</p>}
        {msg && <p class="form-ok">{msg}</p>}
        <Btn type="submit" kind={google && (mode === 'signin' || mode === 'signup') ? 'secondary' : 'primary'} disabled={busy} class="block">
          {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Sign up' : mode === 'magic' ? 'Email me a link' : mode === 'phone' ? (codeSent ? 'Check the code' : 'Text me a code') : 'Send reset link'}
        </Btn>
        <div class="auth-links">
          {mode !== 'signin' && <button type="button" class="link" onClick={() => setMode('signin')}>I have an account</button>}
          {mode !== 'signup' && <button type="button" class="link" onClick={() => setMode('signup')}>Create an account</button>}
          {mode !== 'magic' && <button type="button" class="link" onClick={() => setMode('magic')}>Sign in with an email link</button>}
          {mode === 'signin' && <button type="button" class="link" onClick={() => setMode('reset')}>Forgot password?</button>}
          {opts.phone && mode !== 'phone' && <button type="button" class="link" onClick={() => { setMode('phone'); setCodeSent(false); setMsg(null); setErr(null); }}>Use my phone number</button>}
        </div>
        {(mode === 'signup' || mode === 'magic' || mode === 'phone') && <p class="muted tiny center">By creating an account you agree to the <a href="#/terms">terms</a> and <a href="#/privacy">privacy policy</a>.</p>}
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

// Cloudflare Turnstile, loaded only when Admin saved a site key. The token goes to Supabase with the request; the
// secret key lives only in Supabase's own settings.
let tsReady = null;
function loadTurnstile() {
  if (tsReady) return tsReady;
  tsReady = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true; s.onload = () => resolve(window.turnstile); s.onerror = () => { tsReady = null; reject(new Error('The quick check could not load. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return tsReady;
}
function BotCheck({ siteKey, onToken }) {
  const [el, setEl] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (!el) return undefined;
    let id = null; let live = true;
    loadTurnstile().then((ts) => {
      if (!live || !ts) return;
      id = ts.render(el, { sitekey: siteKey, callback: (t) => onToken(t), 'expired-callback': () => onToken(''), 'error-callback': () => onToken('') });
    }).catch((e) => setErr(e.message));
    return () => { live = false; try { if (id != null) window.turnstile?.remove(id); } catch (_) { /* gone */ } };
  }, [el, siteKey]);
  return <div class="bot-check">{err ? <p class="form-error small">{err}</p> : <div ref={setEl} />}</div>;
}
