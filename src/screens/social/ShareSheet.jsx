// Share sheet (spec 07): live preview, story/square, "Show my school" and "Show my flag" (off each time;
// school not offered under 16), then Share (system sheet with the image), Save image, Copy link.
import { featureUsed } from '../../nudges.js';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { countryName, profileLink, socialMe } from '../../api/social.js';
import { isMinorNow, loadMyInvite } from '../../api.js';
import { cardBlob, drawCard } from '../../share.js';
import { Btn, Sheet, Toggle } from '../../ui.jsx';
import { PROFILE_COLOURS } from '../../avatars.jsx';
import './social.css';

// Maps what a screen has to a card. 'profile' (from Me) uses the progress grid card.
function toCard(input, me) {
  const t = input.template;
  const p = input.profile || {};
  return {
    ...input, template: t,
    grid: input.grid || (t === 'profile' ? p.time?.grid : p.grid) || p.grid, minutes: input.minutes ?? (t === 'profile' ? p.time?.week_min : p.week?.study_minutes), streak: input.streak ?? p.streak,
    level: p.level || null, medals: (p.badges || []).slice(0, 3), colours: PROFILE_COLOURS[p.colour || 0],
    username: me?.username || p.username || null,
    school: me?.school?.name || null, flagName: me?.flag_country ? countryName(me.flag_country) : null,
    domain: location.host || 'caiecracker.com',
  };
}

function ShareUI({ input, onClose }) {
  const [me, setMe] = useState(null);
  const [size, setSize] = useState('story');
  const [style, setStyle] = useState('dark'); // profile card: dark, light or colour
  // Friend QR on the profile card: only if this phone holds a code; on for 16 and over, off for under-16s.
  const [qr, setQr] = useState(null); // { token, drawQr, friendLink }
  const [addQr, setAddQr] = useState(false);
  useEffect(() => {
    if (input.template !== 'profile') return;
    let c = null; try { c = JSON.parse(localStorage.getItem('cc.qr') || 'null'); } catch (_) { c = null; }
    if (!c?.token || (c.expires_at && new Date(c.expires_at) < new Date())) return;
    import('../../qr/qr.jsx').then((m) => { setQr({ token: c.token, drawQr: m.drawQr, link: m.friendLink(c.token) }); setAddQr(!isMinorNow()); }).catch(() => {});
  }, []);
  const [showSchool, setShowSchool] = useState(false);
  const [showFlag, setShowFlag] = useState(false);
  const [code, setCode] = useState(null);
  const [showCode, setShowCode] = useState(!!input.withCode || input.template === 'invite');
  const [url, setUrl] = useState(null);
  const [msg, setMsg] = useState(null);
  const canvas = useRef(null);
  useEffect(() => { socialMe().then(setMe).catch(() => setMe({})); loadMyInvite().then((i) => setCode(i?.code || null)).catch(() => {}); }, []);
  // Cards made from Share and earn that carry the invite code say they earn credits.
  const card = toCard({ ...input, size, style, qrText: addQr && qr ? qr.link : null, drawQr: qr?.drawQr, showSchool, showFlag, showCode, inviteCode: showCode ? code : null, disclose: !!input.fromEarn && (input.template === 'invite' || showCode) }, me);
  useEffect(() => {
    if (!me) return;
    try {
      const c = canvas.current || document.createElement('canvas'); canvas.current = c;
      drawCard(c, card);
      setUrl(c.toDataURL('image/png'));
    } catch (e) { setMsg(e.message); }
  }, [me, size, style, showSchool, showFlag, showCode, code, addQr, qr]);
  const file = async () => { const b = await cardBlob(card); return new File([b], `caie-cracker-${card.template}.${b.type === 'image/png' ? 'png' : 'jpg'}`, { type: b.type }); };
  async function share() {
    try {
      const f = await file();
      if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); setMsg('Shared'); featureUsed('done.share_card'); return; }
      download(f);
    } catch (e) { if (e?.name !== 'AbortError') setMsg('Could not share. Try Save image.'); }
  }
  function download(f) {
    featureUsed('done.share_card');
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000); setMsg('Saved');
  }
  // Laptop share row (spec 11 section 16): copy the picture, email or WhatsApp Web with the plain link.
  const shareUrl = () => input.link || (card.username ? profileLink(card.username) : location.origin + location.pathname);
  async function copyImage() {
    try { const b = await cardBlob(card); await navigator.clipboard.write([new ClipboardItem({ [b.type]: b })]); setMsg('Picture copied'); }
    catch (_) { setMsg('Could not copy the picture. Try Save image.'); }
  }
  async function copy() {
    const link = input.link || (card.username ? profileLink(card.username) : location.origin + location.pathname);
    try { await navigator.clipboard.writeText(link); setMsg('Link copied'); } catch (_) { setMsg(link); }
  }
  return (
    <Sheet open onClose={onClose} title="Share">
      <div class="soc share-sheet">
        {url ? <img class="share-preview" src={url} alt="Preview of your share card" /> : <div class="skel" style={{ height: '300px' }} />}
        <div class="share-sizes">
          <Btn kind={size === 'story' ? 'primary' : 'secondary'} onClick={() => setSize('story')}>Story</Btn>
          <Btn kind={size === 'square' ? 'primary' : 'secondary'} onClick={() => setSize('square')}>Square</Btn>
        </div>
        {input.template === 'profile' && (
          <div class="share-sizes" role="radiogroup" aria-label="Style">
            {[['dark', 'Dark'], ['light', 'Light'], ['colour', 'Colour']].map(([k, l]) => <Btn kind={style === k ? 'primary' : 'secondary'} role="radio" aria-checked={style === k ? 'true' : 'false'} onClick={() => setStyle(k)}>{l}</Btn>)}
          </div>
        )}
        {me && !me.minor && me.school && <Toggle on={showSchool} label="Show my school" onChange={setShowSchool} />}
        {me && me.flag_country && <Toggle on={showFlag} label="Show my flag" onChange={setShowFlag} />}
        {qr && <Toggle on={addQr} label="Add my code to the picture" onChange={setAddQr} />}
        {code && input.template !== 'invite' && !(qr && addQr) && <Toggle on={showCode} label="Add my invite code" onChange={setShowCode} />}
        <Btn class="block" onClick={share} disabled={!url}>Share</Btn>
        <div class="row-btns share-row">
          <Btn kind="secondary" onClick={async () => download(await file())} disabled={!url}>Save image</Btn>
          <Btn kind="secondary" onClick={copy}>Copy link</Btn>
          {typeof ClipboardItem !== 'undefined' && <Btn kind="secondary" class="desk-tab-only-inline" disabled={!url} onClick={copyImage}>Copy image</Btn>}
          <a class="btn btn-secondary desk-tab-only-inline" href={`mailto:?subject=${encodeURIComponent('CAIE Cracker')}&body=${encodeURIComponent(shareUrl())}`}>Email</a>
          <a class="btn btn-secondary desk-tab-only-inline" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(shareUrl())}`}>WhatsApp</a>
        </div>
        {msg && <p class="form-ok" role="status">{msg}</p>}
      </div>
    </Sheet>
  );
}

// openShare({ template, ...fields }) mounts the sheet; bot matches never get a card.
export function openShare(input) {
  if (input?.bot) return;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const close = () => { render(null, host); host.remove(); };
  render(<ShareUI input={input} onClose={close} />, host);
  return close;
}
