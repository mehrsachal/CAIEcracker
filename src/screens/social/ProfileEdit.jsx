// Edit profile (spec 11 sections 12-14): avatar (30, the last 6 unlock with badges), profile colour, bio (16 and over
// write up to 80 characters; under-16s pick a set phrase), and up to 3 pinned badges. Loaded only when opened.
import { useState } from 'preact/hooks';
import { isMinorNow } from '../../api.js';
import { bioProblem, setLook } from '../../api/social.js';
import { Btn, Sheet } from '../../ui.jsx';
import { AVATAR_COUNT, AvatarArt, PHRASES, PROFILE_COLOURS, avatarNeeds } from '../../avatars.jsx';

export function ProfileEdit({ open, p, onClose, onSaved }) {
  const minor = isMinorNow();
  const earned = (p.badges || []).length;
  const [avatar, setAvatar] = useState(p.avatar ?? null);
  const [colour, setColour] = useState(p.colour || 0);
  const [bio, setBio] = useState(p.bio || '');
  const [phrase, setPhrase] = useState(p.bio_phrase ?? null);
  const [pinned, setPinned] = useState((p.badges || []).filter((b) => b.pinned).map((b) => b.id));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [note, setNote] = useState(null);
  const bioChanged = minor ? phrase !== (p.bio_phrase ?? null) : (phrase !== (p.bio_phrase ?? null) || bio !== (p.bio || ''));
  const problem = !minor && phrase == null ? bioProblem(bio) : null;
  function pickAvatar(k) {
    const need = avatarNeeds(k);
    if (need > earned) { setNote(`This one unlocks with ${need} badge${need === 1 ? '' : 's'}.`); return; }
    setNote(null); setAvatar(k);
  }
  function pin(id) {
    setPinned(pinned.includes(id) ? pinned.filter((x) => x !== id) : pinned.length >= 3 ? pinned : [...pinned, id]);
  }
  async function save() {
    setBusy(true); setErr(null);
    try {
      const look = { colour, pinned };
      if (avatar !== (p.avatar ?? null) && avatar != null) look.avatar = avatar;
      if (bioChanged) { if (phrase != null) look.phrase = phrase; else look.bio = bio; }
      await setLook(look);
      onSaved?.(); onClose?.();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Edit profile">
      <p class="glabel">Avatar</p>
      <div class="av-grid" role="radiogroup" aria-label="Avatar">
        {Array.from({ length: AVATAR_COUNT }, (_, k) => {
          const locked = avatarNeeds(k) > earned;
          return (
            <button type="button" role="radio" aria-checked={avatar === k ? 'true' : 'false'} class={`${avatar === k ? 'sel' : ''} ${locked ? 'lk' : ''}`}
              aria-label={`Avatar ${k + 1}${locked ? ', locked' : ''}`} onClick={() => pickAvatar(k)}>
              <AvatarArt k={k} name={p.name || p.username} size={44} />
            </button>
          );
        })}
      </div>
      {note && <p class="small muted" role="status">{note}</p>}
      <p class="glabel">Profile colour</p>
      <div class="pc-row" role="radiogroup" aria-label="Profile colour">
        {PROFILE_COLOURS.map((c, i) => <button type="button" role="radio" aria-checked={colour === i ? 'true' : 'false'} aria-label={`Colour ${i + 1}`} class={`pcsw ${colour === i ? 'on' : ''}`}
          style={{ background: `linear-gradient(135deg,${c[0]},${c[1]})` }} onClick={() => setColour(i)} />)}
      </div>
      <p class="glabel">Bio</p>
      {!minor && (
        <>
          <input class="input" value={bio} maxLength={80} placeholder="A line about you" disabled={!p.bio_can_change}
            onInput={(e) => { setBio(e.target.value); setPhrase(null); }} aria-describedby="bio-hint" />
          <p id="bio-hint" class={`small ${problem ? 'form-error' : 'muted'}`}>{problem || `${80 - bio.length} left. Links, numbers and handles are not allowed.`}</p>
          <p class="small muted">Or pick one:</p>
        </>
      )}
      <div class="chips phrase-chips">
        {PHRASES.map((t, i) => <button type="button" class={`chip ${phrase === i ? 'on' : ''}`} aria-pressed={phrase === i ? 'true' : 'false'} disabled={!p.bio_can_change} onClick={() => setPhrase(phrase === i ? null : i)}>{t}</button>)}
      </div>
      {!p.bio_can_change && <p class="small muted">You can change your bio once a day.</p>}
      {(p.badges || []).length > 0 && (
        <>
          <p class="glabel">Pinned badges ({pinned.length} of 3)</p>
          <div class="chips">
            {p.badges.map((b) => <button type="button" class={`chip ${pinned.includes(b.id) ? 'on' : ''}`} aria-pressed={pinned.includes(b.id) ? 'true' : 'false'} onClick={() => pin(b.id)}>{b.name}</button>)}
          </div>
        </>
      )}
      {err && <p class="form-error small" role="alert">{String(err.message || err)}</p>}
      <Btn class="block" loading={busy} disabled={!!problem || (minor && bioChanged && phrase == null)} onClick={save}>Save</Btn>
    </Sheet>
  );
}
