// Admin › Share and earn (ledger 61): the queue of posts the AI couldn't confirm, 10,000-view claims, recent
// accepted posts (with Take back), the numbers, and the AI spend caps. Admin-only lazy chunk.
// Screenshots open through a 5-minute signed link from the private share-proofs bucket.
import { useEffect, useState } from 'preact/hooks';
import { sb } from '../api.js';
import { Btn, ErrorBox, Spinner } from '../ui.jsx';

const NUMS = [
  ['post_credits', 'Credits per accepted post'], ['monthly_cap', 'Most share credits a month'], ['weekly_posts', 'Posts a week'],
  ['big_views', 'Views for the big reward'], ['big_credits', 'Big reward credits'], ['min_days', 'Account age (days)'],
  ['ai_daily_usd', 'AI check spend a day (USD)'], ['ai_monthly_usd', 'AI check spend a month (USD)'],
];
// Only post links the database already accepted reach here; open them without passing our page along.
const safeLink = (u) => (/^https:\/\/(www\.|m\.)?(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com)\//i.test(u || '') ? u : null);

function Shot({ path }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    if (!path) return;
    sb.storage.from('share-proofs').createSignedUrl(path, 300).then(({ data }) => setSrc(data?.signedUrl || null)).catch(() => {});
  }, [path]);
  if (!path) return <p class="muted tiny">No screenshot kept.</p>;
  return src ? <a href={src} target="_blank" rel="noopener noreferrer"><img src={src} alt="Student's screenshot" style={{ maxWidth: '220px', borderRadius: '8px' }} /></a> : <Spinner />;
}

export function AdminShare() {
  const [q, setQ] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({});
  const [why, setWhy] = useState({});      // reason the student sees, per post
  const rpc = async (name, args) => { const { data, error } = await sb.rpc(name, args); if (error) throw new Error(error.message); return data; };
  const load = async () => { setErr(null); try { setQ(await rpc('admin_share_queue')); } catch (e) { setErr(e); } };
  useEffect(() => { load(); }, []);
  const act = async (fn) => { setBusy(true); setErr(null); try { setQ(await fn()); } catch (e) { setErr(e); } setBusy(false); };
  const decide = (id, action) => {
    const note = action === 'accept' ? null : ((why[id] || '').trim() || null);
    if (action === 'reverse' && !note) { setErr(new Error('Write why the credits are taken back first. The student sees it.')); return; }
    act(() => rpc('admin_share_decide', { p_post: id, p_action: action, p_note: note }));
  };
  if (err && !q) return <ErrorBox error={err} onRetry={load} />;
  if (!q) return <Spinner />;
  const s = q.settings || {}; const st = q.stats || {};
  const saveNums = () => {
    const p = {};
    for (const [k] of NUMS) if (draft[k] !== undefined && draft[k] !== '') p[k] = Number(draft[k]);
    act(() => rpc('admin_share_settings', { p })).then(() => setDraft({}));
  };
  return (
    <div class="share-admin">
      <ErrorBox error={err} />
      <section class="card">
        <h3>Share and earn</h3>
        <p class="small">Last 30 days: {st.posts_30d || 0} posts, {st.accepted_30d || 0} accepted, {st.credits_30d || 0} credits given, {Number(st.views_30d || 0).toLocaleString()} views on accepted posts, AI checks ${st.ai_cost_30d || 0}.</p>
        <p class="small">{s.enabled ? 'Switched on.' : 'Switched off. Students see that it is off.'} The AI look uses the AI switch and model in Admin › AI; when the AI is off or a spend cap is reached, every post waits here.</p>
        <Btn kind="secondary" disabled={busy} onClick={() => act(() => rpc('admin_share_settings', { p: { enabled: !s.enabled } }))}>{s.enabled ? 'Switch off' : 'Switch on'}</Btn>
      </section>

      <section class="card">
        <h3>Waiting ({(q.waiting || []).length})</h3>
        {!(q.waiting || []).length && <p class="muted small">Nothing waiting.</p>}
        {(q.waiting || []).map((p) => (
          <div class="share-row" style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
            <p class="small"><b>{p.kind === 'big' ? 'Views claim' : 'Post'}</b> · @{p.user || '?'} · code {p.code || '?'} · {p.platform} · {new Date(p.created_at).toLocaleString()}</p>
            {safeLink(p.url) ? <p class="small"><a href={safeLink(p.url)} target="_blank" rel="noopener noreferrer nofollow">Open the post</a></p> : p.url ? <p class="small muted">Link: {p.url}</p> : null}
            {p.ai && <p class="tiny muted">AI saw: app {p.ai.about_app ? 'yes' : 'no'}, name {p.ai.card_or_name_visible ? 'yes' : 'no'}, code {p.ai.code_visible ? 'matches' : 'not found'}, real screenshot {p.ai.real ? 'yes' : 'no'}{p.ai.injection ? ', text in the picture tried to instruct it' : ''}, views {p.ai.views ?? 'none'}, sure {Math.round((p.ai.confidence || 0) * 100)}%</p>}
            <Shot path={p.shot_path} />
            <input class="small" maxLength={200} placeholder="Reason if you turn it down (the student sees it)" value={why[p.id] || ''} onInput={(e) => setWhy({ ...why, [p.id]: e.currentTarget.value })} />
            <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
              <Btn disabled={busy} onClick={() => decide(p.id, 'accept')}>{p.kind === 'big' ? `Accept (+${s.big_credits})` : `Accept (+${s.post_credits})`}</Btn>
              <Btn kind="secondary" disabled={busy} onClick={() => decide(p.id, 'reject')}>Turn down</Btn>
            </div>
          </div>
        ))}
      </section>

      <section class="card">
        <h3>Recently accepted</h3>
        {!(q.recent || []).length && <p class="muted small">None yet.</p>}
        <ul class="small">
          {(q.recent || []).map((p) => (
            <li>@{p.user || '?'} · {p.kind === 'big' ? 'views' : p.platform} · {p.credits} credits · {p.status === 'reversed' ? 'taken back' : <>
              <input class="small" maxLength={200} placeholder="Why (the student sees it)" value={why[p.id] || ''} onInput={(e) => setWhy({ ...why, [p.id]: e.currentTarget.value })} />
              <button class="btn btn-quiet" disabled={busy} onClick={() => decide(p.id, 'reverse')}>Take back</button></>}</li>
          ))}
        </ul>
      </section>

      <section class="card">
        <h3>Numbers</h3>
        {NUMS.map(([k, label]) => (
          <label class="field"><span>{label}</span>
            <input type="number" step={k.endsWith('usd') ? '0.01' : '1'} value={draft[k] ?? s[k] ?? ''} onInput={(e) => setDraft({ ...draft, [k]: e.currentTarget.value })} />
          </label>
        ))}
        <Btn disabled={busy || !Object.keys(draft).length} onClick={saveNums}>Save numbers</Btn>
      </section>
    </div>
  );
}
