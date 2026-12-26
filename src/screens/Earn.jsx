// Share and earn (ledger 61; Sachal 26 Dec, "Build the joint plan"). A student posts a CAIE Cracker card with their
// invite code, then sends the post's link and one screenshot. Accepted posts earn credits within the limits the
// server sets (shown here from app_share_status, never typed in). Post credits are for 16 and over; cards are for
// everyone. The caption we suggest says that credits are earned, and nothing asks for likes.
import { useEffect, useState } from 'preact/hooks';
import { inviteLink, sb, shareCheck } from '../api.js';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';

const PLATFORMS = [
  ['instagram', 'Instagram post or reel'], ['tiktok', 'TikTok'], ['youtube', 'YouTube Shorts'], ['facebook', 'Facebook'], ['story', 'A story (any app)'],
];
const STATUS = { checking: 'Checking', waiting: 'Waiting for a person to check', accepted: 'Accepted', rejected: 'Not accepted', reversed: 'Credits taken back' };
const WHY = {
  off: 'Share and earn is switched off right now.',
  under16: 'Share credits are for students aged 16 and over. You can still share cards with friends.',
  email: 'Confirm your email to claim share credits.',
  new_account: 'Your account is new. You can claim share credits after 2 days.',
  weekly: 'You have claimed the most posts for this week.',
  monthly: 'You have reached this month\'s share credits.',
};

// Shrinks a screenshot on the phone to a JPEG of at most 1280 px on the long side, fresh with no EXIF data.
async function shrink(file) {
  if (!file || !/^image\//.test(file.type) || file.size > 15 * 1024 * 1024) throw new Error('Pick a screenshot (an image under 15 MB).');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That picture could not be read.')); i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.8);
    return data.slice(data.indexOf(',') + 1);
  } finally { URL.revokeObjectURL(url); }
}

function openCard(template, extra = {}) {
  import('./social/shareLoader.js').then((m) => m.lazyShare()).then((open) => open({ template, fromEarn: true, ...extra })).catch(() => {});
}

export function Earn({ go }) {
  const [st, setSt] = useState(null);
  const [err, setErr] = useState(null);
  const [platform, setPlatform] = useState('instagram');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [big, setBig] = useState(null);       // the accepted post a views claim is for
  const [copied, setCopied] = useState(false);
  const load = async () => {
    try { const { data, error } = await sb.rpc('app_share_status'); if (error) throw new Error(error.message); setSt(data); } catch (e) { setErr(e); }
  };
  useEffect(() => { load(); }, []);
  if (err && !st) return <div class="screen"><ErrorBox error={err} onRetry={() => { setErr(null); load(); }} /></div>;
  if (!st) return <div class="screen"><Spinner /></div>;

  // Under 16: no post rewards, so no caption or claim form, only the private invite link (design 26 Dec).
  if (st.why_not === 'under16') {
    const link = st.code ? inviteLink(st.code) : null;
    const sendLink = async () => {
      if (!link) return;
      try { if (navigator.share) { await navigator.share({ url: link }); return; } } catch (e) { if (e?.name === 'AbortError') return; }
      try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (_) { setMsg(link); }
    };
    return (
      <div class="screen earn-screen">
        <button class="btn btn-quiet" onClick={() => go('store')}>Back to credits</button>
        <h2>Share and earn</h2>
        <section class="card">
          <p>Share credits are for students aged 16 and over. You can still invite friends privately: send them your invite link, and you both get credits when they join and practise.</p>
          {link && <Btn onClick={sendLink}>{copied ? 'Link copied' : 'Send my invite link'}</Btn>}
          {msg && <p class="invite-link small">{msg}</p>}
        </section>
      </div>
    );
  }

  const caption = `I get credits from CAIE Cracker for sharing this. I practise O and A Level past papers there. Join with my code ${st.code || ''} and we both get free credits. #ad`;
  const block = st.why_not && !big ? WHY[st.why_not] : null;
  async function copyCaption() {
    try { await navigator.clipboard.writeText(caption); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (_) { setMsg(caption); }
  }
  async function send(e) {
    e.preventDefault(); setMsg(null); setErr(null);
    if (!file) { setErr(new Error('Add a screenshot of your post.')); return; }
    if (!big && platform !== 'story' && !url.trim()) { setErr(new Error('Paste the link to your post.')); return; }
    setBusy(true);
    try {
      const shot = await shrink(file);
      const r = await shareCheck(big ? { kind: 'big', of: big.id, shot } : { kind: 'post', platform, url: url.trim(), shot });
      setMsg(r.message); setUrl(''); setFile(null); setBig(null);
      await load();
    } catch (e2) { setErr(e2); }
    setBusy(false);
  }

  return (
    <div class="screen earn-screen">
      <button class="btn btn-quiet" onClick={() => go('store')}>Back to credits</button>
      <h2>Share and earn</h2>
      <p>Post a CAIE Cracker card with your invite code as a story, reel or post. Each accepted post earns {st.post_credits} credits, up to {st.monthly_cap} a month and {st.weekly_posts} posts a week.
        A post that passes {Number(st.big_views).toLocaleString()} views can earn {st.big_credits} more after we check it. Friends who join with your code count toward your invite rewards.</p>
      <p class="muted tiny">This month: {st.earned_month} share credits. Share credits don't add picture answers.</p>

      <section class="card">
        <h3>1. Make your card</h3>
        <div class="row-btns" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Btn onClick={() => openCard('invite')}>Invite card</Btn>
          <Btn kind="secondary" onClick={() => openCard('grid', { withCode: true })}>My progress card</Btn>
        </div>
        <p class="small">Suggested caption, which says you earn credits:</p>
        <p class="invite-link small">{caption}</p>
        <Btn kind="secondary" onClick={copyCaption}>{copied ? 'Caption copied' : 'Copy caption'}</Btn>
      </section>

      <section class="card">
        <h3>{big ? `2. Claim ${Number(st.big_views).toLocaleString()} views` : '2. Send us your post'}</h3>
        {block ? <p class="small">{block}</p> : (
          <form onSubmit={send}>
            {big ? <p class="small">Send a new screenshot that shows the view count. A person checks every views claim.</p> : (
              <>
                <label class="field"><span>Where did you post it?</span>
                  <select value={platform} onChange={(e) => setPlatform(e.currentTarget.value)}>
                    {PLATFORMS.map(([v, l]) => <option value={v}>{l}</option>)}
                  </select>
                </label>
                {platform !== 'story' && (
                  <label class="field"><span>Link to the post</span>
                    <input type="url" inputMode="url" maxLength={300} value={url} placeholder="Paste from the post's Share button" onInput={(e) => setUrl(e.currentTarget.value)} />
                  </label>
                )}
              </>
            )}
            <label class="field"><span>{platform === 'story' && !big ? 'Screenshot of your story, with the view count if you can' : 'Screenshot of your post'}</span>
              <input type="file" accept="image/*" onChange={(e) => setFile(e.currentTarget.files?.[0] || null)} />
            </label>
            <ErrorBox error={err} />
            {msg && <p class="form-ok" role="status">{msg}</p>}
            <div style={{ display: 'flex', gap: '8px' }}>
              <Btn type="submit" loading={busy} disabled={busy}>Send</Btn>
              {big && <Btn kind="ghost" onClick={() => setBig(null)}>Cancel</Btn>}
            </div>
          </form>
        )}
        {block && msg && <p class="form-ok" role="status">{msg}</p>}
      </section>

      {st.posts?.length > 0 && (
        <section class="card">
          <h3>Your posts</h3>
          <ul class="share-posts">
            {st.posts.map((p) => (
              <li>
                <b>{(PLATFORMS.find(([v]) => v === p.platform) || [0, p.platform])[1]}</b> · {new Date(p.created_at).toLocaleDateString()} · {STATUS[p.status] || p.status}
                {p.credits > 0 && ` · ${p.credits} credits`}
                {p.reason && p.status !== 'accepted' && <small class="muted"> {p.reason}</small>}
                {p.status === 'accepted' && !p.big && st.why_not !== 'under16' && <> <button class="btn btn-quiet" onClick={() => { setBig(p); setMsg(null); setErr(null); }}>Claim {Number(st.big_views).toLocaleString()} views</button></>}
                {p.big && <small class="muted"> Views claim: {STATUS[p.big] || p.big}</small>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section class="card">
        <h3>The rules</h3>
        <ul class="small">
          <li>The post must show a CAIE Cracker card or name, and your invite code.</li>
          <li>Keep the line that says you get credits for sharing.</li>
          <li>Use your own account and leave the post up. Each post and screenshot counts once.</li>
          <li>Don't buy views or followers. We take credits back from posts that aren't genuine.</li>
          <li>Please don't post question papers or mark schemes, or anyone else's name or school.</li>
          <li>Screenshots are private and deleted after 30 days.</li>
        </ul>
      </section>
    </div>
  );
}
