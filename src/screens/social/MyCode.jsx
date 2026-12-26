// My code and the code page (design spec 11 section 15). My code: a full-screen white card with the QR, the avatar in
// the middle, @username and the mark; Scan a friend, Share and New code. Under-16s: off until "Turn on 24 h".
// The token is shown once by the server; this phone keeps it (cc.qr). It only ever makes a friend request.
import { useEffect, useState } from 'preact/hooks';
import { rpc } from '../../api/social.js';
import { isMinorNow } from '../../api.js';
import { Btn, ErrorBox } from '../../ui.jsx';
import { Icon } from '../../icons-more.jsx';
import { AvatarArt } from '../../avatars.jsx';
import { QrCode, friendLink } from '../../qr/qr.jsx';
import { Skeleton } from './common.jsx';
import './social.css';

export function savedCode() {
  try { const c = JSON.parse(localStorage.getItem('cc.qr') || 'null'); if (c && (!c.expires_at || new Date(c.expires_at) > new Date())) return c; } catch (_) { /* none */ }
  return null;
}
function keep(c) { try { if (c) localStorage.setItem('cc.qr', JSON.stringify(c)); else localStorage.removeItem('cc.qr'); } catch (_) { /* private mode */ } }

export function MyCode({ p, onClose }) {
  const minor = isMinorNow();
  const [code, setCode] = useState(savedCode);
  const [on, setOn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [scan, setScan] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { rpc('app_my_code', { p_new: false }).then((r) => { setOn(r); if (!r.on) { keep(null); setCode(null); } }).catch(setErr); }, []);
  async function fresh() {
    setBusy(true); setErr(null);
    try { const r = await rpc('app_my_code', { p_new: true }); const c = { token: r.token, short: r.short, expires_at: r.expires_at }; keep(c); setCode(c); setOn({ on: true, expires_at: r.expires_at, minor: r.minor }); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  async function off() {
    setBusy(true); try { await rpc('app_my_code_off', {}); keep(null); setCode(null); setOn({ on: false }); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  async function share() {
    if (!code) return;
    const url = friendLink(code.token);
    try { if (navigator.share) { await navigator.share({ url }); return; } await navigator.clipboard.writeText(url); setMsg('Link copied'); } catch (e) { if (e?.name !== 'AbortError') setMsg('Could not share'); }
  }
  const showing = code && on?.on;
  const ends = code?.expires_at ? new Date(code.expires_at) : null;
  return (
    <div class="mycode-screen" role="dialog" aria-label="My code">
      <div class="focus-top"><Btn kind="ghost" aria-label="Close" onClick={onClose}>✕</Btn><b>My code</b><span style={{ width: '44px' }} /></div>
      {err && <ErrorBox error={err} />}
      {on === null && !err ? <Skeleton rows={3} /> : (
        <div class="mycode-card">
          <QrCode text={showing ? friendLink(code.token) : null} size={240} avatar={showing ? (p?.avatar ?? null) : undefined} name={p?.name || p?.username} />
          <div class="mycode-id"><AvatarArt k={p?.avatar} name={p?.name || p?.username} size={28} /><b>@{p?.username}</b></div>
          <small class="muted">CAIE Cracker</small>
        </div>
      )}
      {showing ? <p class="center">Friends scan this to add you.{ends ? ` It ends ${ends.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>
        : on && (minor
          ? <><p class="center">Your code is off. Turn it on to show a friend in person; it switches off after 24 hours.</p><Btn class="block" loading={busy} onClick={fresh}>Turn on 24 h</Btn></>
          : <><p class="center">{on.on ? 'Your code is on, but it was made on another phone.' : 'Make your code so friends can add you by scanning it.'}</p><Btn class="block" loading={busy} onClick={fresh}>Make my code</Btn></>)}
      <div class="icon-row">
        <button type="button" class="icon-tile phone-only" onClick={() => setScan(true)}><span><Icon name="eye" size={22} /></span><small>Scan a friend</small></button>
        <button type="button" class="icon-tile" disabled={!showing} onClick={share}><span><Icon name="share" size={22} /></span><small>Share</small></button>
        <button type="button" class="icon-tile" disabled={busy} onClick={showing && minor ? off : fresh}><span><Icon name={showing && minor ? 'lock' : 'zap'} size={22} /></span><small>{showing && minor ? 'Turn off' : 'New code'}</small></button>
      </div>
      {showing && code.short && (
        <div class="short-code">
          <span>Or type this code</span><b class="num">{code.short}</b>
          <Btn kind="secondary" class="btn-sm" onClick={() => { navigator.clipboard?.writeText(code.short).then(() => setMsg('Code copied'), () => setMsg(code.short)); }}>Copy</Btn>
        </div>
      )}
      {scan && <p class="s-card center" role="status">Open your phone's camera and point it at their code. The link opens here.</p>}
      <AddByCode />
      {msg && <p class="form-ok center" role="status">{msg}</p>}
      {minor && <p class="muted tiny center">Show it in person only. Please don't post it.</p>}
    </div>
  );
}

// "Add a friend by code" (spec 11 section 16): for laptops, where nobody scans. Same rules as the QR.
function AddByCode() {
  const [v, setV] = useState('');
  const ok = /^[2-9A-HJ-NP-Za-hj-np-z]{4}-?[2-9A-HJ-NP-Za-hj-np-z]{4}$/.test(v.trim());
  return (
    <form class="add-code" onSubmit={(e) => { e.preventDefault(); if (ok) location.hash = `#/f/${v.trim().toUpperCase()}`; }}>
      <label for="fcode">Add a friend by code</label>
      <div class="row"><input id="fcode" class="input" value={v} maxLength={9} autoCapitalize="characters" autoComplete="off" placeholder="ABCD-2345" onInput={(e) => setV(e.target.value)} />
        <Btn type="submit" disabled={!ok}>Add</Btn></div>
    </form>
  );
}

// #/f/<token>: what a scanned code shows. Signed out it never shows an under-16; signed in, it can only send a request.
export function FriendCodePage({ token, signedIn, go }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { rpc('app_code_preview', { p_token: token }).then(setD).catch(setErr); }, [token]);
  function join() {
    try { if (d?.invite_code) localStorage.setItem('cc.invite', d.invite_code); localStorage.setItem('cc.friend_code', token); } catch (_) { /* private mode */ }
    location.hash = '#/home';
  }
  async function ask() {
    setBusy(true); setErr(null);
    try { const r = await rpc('app_code_friend_request', { p_token: token }); setDone(r.relation); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <div class="screen soc code-page">
      {err && <ErrorBox error={err} />}
      {!d && !err && <Skeleton rows={3} />}
      {d && !d.ok && <div class="s-card center"><p>{d.reason === 'slow' ? 'Too many tries. Please wait a while.' : 'That code has ended. Ask your friend for a new one.'}</p></div>}
      {d?.ok && d.own && <div class="s-card center"><p>This is your own code.</p></div>}
      {d?.ok && !d.own && (
        <div class="s-card center">
          {!d.minor && <><AvatarArt k={d.avatar} name={d.username} size={88} /><h2>@{d.username}</h2>{d.level && <p class="muted">{d.level === 'O' ? 'O Level' : 'A Level'}</p>}</>}
          {!signedIn && (d.minor ? <Btn class="block" onClick={join}>Sign in to add a friend</Btn> : <Btn class="block" onClick={join}>Join CAIE Cracker</Btn>)}
          {signedIn && (done || d.relation === 'friend' || d.relation === 'requested'
            ? <p role="status">{(done || d.relation) === 'friend' ? 'You are friends.' : 'Request sent.'}</p>
            : <Btn class="block" loading={busy} onClick={ask}>{d.minor ? 'Send friend request' : 'Add friend'}</Btn>)}
          {signedIn && <Btn kind="ghost" onClick={() => go && go('friends')}>Back to Friends</Btn>}
        </div>
      )}
    </div>
  );
}
