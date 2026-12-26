// Daily quests (design spec 11 sections 2 and 11): three a day from a fixed list, worked out on the server from what
// the student already did today. All three open the chest: 2 credits, inside the monthly reward cap.
import { useEffect, useState } from 'preact/hooks';
import { sb } from '../api.js';
import { Btn, ErrorBox, Nib, Skeleton } from '../kit.jsx';
import { Icon } from '../icons-more.jsx';
import { featureUsed } from '../nudges.js';
import { animate, haptic } from '../motion.js';

let cache = null;
export async function loadQuests(fresh = false) {
  if (cache && !fresh && Date.now() - cache.at < 60000) return cache.q;
  const { data, error } = await sb.rpc('app_quests');
  if (error) throw error;
  cache = { at: Date.now(), q: data };
  return data;
}

export function Quests({ refreshMe }) {
  const [q, setQ] = useState(cache?.q || null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState(null);
  const load = () => loadQuests(true).then(setQ).catch(setErr);
  useEffect(() => { load(); }, []);
  async function claim(e) {
    const el = e.currentTarget;
    setBusy(true); setErr(null);
    try {
      const { data, error } = await sb.rpc('app_quest_claim');
      if (error) throw error;
      cache = { at: Date.now(), q: data }; setQ(data); setGot(data.credited); featureUsed('done.quest');
      animate(el, 'shine'); haptic('done'); refreshMe?.();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  if (!q) return err ? <ErrorBox error={err} onRetry={load} /> : <Skeleton lines={3} />;
  const list = q.quests || [];
  const doneN = list.filter((x) => x.done).length;
  const all = doneN === list.length && list.length > 0;
  return (
    <div class="quests">
      <section class="card quests-head">
        <Nib mood={all ? 'celebrate' : 'keepgoing'} size={56} />
        <div><h2>Quests {doneN}/{list.length}</h2><p class="muted">Finish all three for {q.reward} credits</p></div>
      </section>
      <section class="card list-card">
        {list.map((x) => (
          <div class={`quest ${x.done ? 'done' : ''}`}>
            <span class="quest-ic" aria-hidden="true"><Icon name={x.done ? 'tick' : x.icon} size={20} /></span>
            <div class="grow">
              <b>{x.label}</b>
              <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax={x.target} aria-valuenow={x.progress} aria-label={x.label}><i style={{ width: `${Math.round((100 * x.progress) / x.target)}%` }} /></div>
            </div>
            <span class="num">{x.progress}/{x.target}</span>
          </div>
        ))}
      </section>
      {q.claimed ? <p class="center" role="status">{got === 0 ? "Chest opened. You've reached this month's free credits, so this one is on us next month." : `Chest opened${got ? `: +${got} credits` : ''}. New quests tomorrow.`}</p>
        : <Btn class="block chest-btn" disabled={!all} loading={busy} onClick={claim}><Icon name="gift" size={20} /> {all ? `Open the chest (+${q.reward} credits)` : 'Chest opens when all three are done'}</Btn>}
      {err && <ErrorBox error={err} />}
    </div>
  );
}
