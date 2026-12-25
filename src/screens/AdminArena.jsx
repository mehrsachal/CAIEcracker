// Admin > Arena: settings, live connection use, practice bots, a demo preview, monthly challenges, boss questions.
import { useEffect, useState } from 'preact/hooks';
import { Btn, ErrorBox, Spinner, Toggle } from '../ui.jsx';
import { SUBJECTS } from '../api.js';
import { BOT_AVATARS, adminArena } from '../api/arena.js';
import { BotTag, PlayerCard } from './arena-ui.jsx';

const SWITCHES = [
  ['enabled', 'Arena open', 'Live matches and the waiting count.'],
  ['bots_enabled', 'Practice bots', 'Offered after the wait below, always labelled "Practice bot".'],
  ['boss_enabled', 'Weekly boss question', ''],
  ['challenges_enabled', 'Monthly challenges', ''],
  ['radar_enabled', 'Pre-exam radar', 'Anonymous counts, worked out every 5 minutes.'],
];
const NUMBERS = [
  ['bot_wait_s', 'Seconds before a bot is offered', 3, 120], ['live_questions', 'Questions in a live match', 3, 15],
  ['link_questions', 'Questions in a duel by link', 5, 20], ['question_s', 'Seconds per question', 10, 120],
  ['link_days', 'Days a duel link stays open', 1, 30], ['realtime_cap', 'Live connections before polling', 0, 500],
  ['boss_min_attempts', 'Students needed before a boss is picked by accuracy', 5, 1000], ['boss_reward', 'Credits for beating the boss', 0, 10],
  ['boss_school_target', 'Students at a school to unlock the bonus', 2, 500], ['boss_school_bonus', 'School bonus credits each', 0, 10],
];

export function AdminArena() {
  const [tab, setTab] = useState('bots');
  return (
    <div class="admin-arena">
      <div class="chips">
        {[['bots', 'Bots'], ['settings', 'Settings'], ['live', 'Live use'], ['challenges', 'Challenges'], ['boss', 'Boss'], ['preview', 'Demo preview']]
          .map(([id, l]) => <button class={`chip ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{l}</button>)}
      </div>
      {tab === 'bots' && <Bots />}
      {tab === 'settings' && <Settings />}
      {tab === 'live' && <Live />}
      {tab === 'challenges' && <Challenges />}
      {tab === 'boss' && <Boss />}
      {tab === 'preview' && <Preview />}
    </div>
  );
}

function useLoad(fn) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = () => { setError(null); fn().then(setData).catch(setError); };
  useEffect(load, []);
  return [data, setData, error, load, setError];
}

function Settings() {
  const [s, setS, error, load, setError] = useLoad(adminArena.settings);
  const [saved, setSaved] = useState(false);
  if (!s) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  const save = async (patch) => {
    setSaved(false);
    try { setS(await adminArena.setSettings(patch)); setSaved(true); } catch (e) { setError(e); }
  };
  return (
    <section class="card">
      <ErrorBox error={error} />
      {SWITCHES.map(([k, l, h]) => <Toggle on={s[k] !== false} label={l} hint={h} onChange={(v) => save({ [k]: v })} />)}
      {NUMBERS.map(([k, l, min, max]) => (
        <label>{l} <span class="muted small">({min} to {max})</span>
          <input type="number" min={min} max={max} value={s[k]} onChange={(e) => save({ [k]: Math.round(Number(e.target.value)) })} />
        </label>
      ))}
      {saved && <p class="form-ok small">Saved</p>}
    </section>
  );
}

function Live() {
  const [d, , error, load] = useLoad(adminArena.live);
  if (!d) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  const peak = Math.max(0, ...(d.peaks || []).map((p) => p.peak));
  return (
    <section class="card">
      <p><b>{d.realtime_now}</b> on live updates and <b>{d.polling_now}</b> polling right now. {d.waiting} waiting, {d.live_duels} matches running.</p>
      <p class="small muted">The free Supabase plan allows {d.plan_limit_free} live connections at once (Pro allows {d.plan_limit_pro}). The arena stops offering live updates at {d.cap} and the rest poll a cached count every 5 seconds, which still works but adds database calls.</p>
      {peak >= Math.round(d.plan_limit_free * 0.75)
        ? <p class="form-error">The busiest moment reached {peak} live connections. Moving to Supabase Pro ($25 a month) raises the limit to {d.plan_limit_pro}.</p>
        : <p class="small">Busiest moment in the last 14 days: {peak} live connections. No need for Pro yet.</p>}
      <table><thead><tr><th>Day</th><th>Peak live</th><th>Sent to polling</th></tr></thead>
        <tbody>{(d.peaks || []).map((p) => <tr><td>{p.day}</td><td>{p.peak}</td><td>{p.refused}</td></tr>)}</tbody></table>
      <p class="small muted">Last 7 days: {d.duels_7d.live_real} real matches, {d.duels_7d.live_bot} practice bot matches, {d.duels_7d.link} duel links ({d.duels_7d.link_finished} finished), {d.credits_7d} credits paid for wins.</p>
      <Btn kind="secondary" onClick={load}>Refresh</Btn>
    </section>
  );
}

const EMPTY_BOT = { id: null, name: '', avatar: '🤖', skill: { default: 60 }, speed_min_s: 6, speed_max_s: 20, active_hours: [], paused: false };

function Bots() {
  const [bots, setBots, error, load, setError] = useLoad(adminArena.bots);
  const [edit, setEdit] = useState(null);
  if (!bots) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  const run = async (p) => { setError(null); try { setBots(await p); return true; } catch (e) { setError(e); return false; } };
  return (
    <section class="card">
      <p class="small muted">Bots play only in the live arena, after a student has waited and picked "Play a practice bot". Students always see the "Practice bot" label. Bots never appear in waiting counts, boards, percentiles, school pages or feeds, and their matches never count or pay credits.</p>
      <ErrorBox error={error} />
      {!edit && <Btn onClick={() => setEdit({ ...EMPTY_BOT })}>Add a bot</Btn>}
      {edit && <BotForm bot={edit} onCancel={() => setEdit(null)} onSave={async (b) => { if (await run(adminArena.saveBot(b))) setEdit(null); }} />}
      <table>
        <thead><tr><th>Bot</th><th>Skill</th><th>Speed</th><th>Hours</th><th>Played</th><th /></tr></thead>
        <tbody>
          {bots.map((b) => (
            <tr>
              <td>{b.avatar} {b.name} <BotTag />{b.paused ? <span class="chip small">Paused</span> : b.on_now ? <span class="chip small ok">On now</span> : null}</td>
              <td class="small">{Object.entries(b.skill || {}).map(([k, v]) => `${k === 'default' ? 'Any' : k} ${v}%`).join(', ')}</td>
              <td class="small">{b.speed_min_s} to {b.speed_max_s} s</td>
              <td class="small">{(b.active_hours || []).length ? b.active_hours.join(', ') : 'Any hour'}</td>
              <td class="small">{b.duels} ({b.wins} won)</td>
              <td>
                <button class="chip" onClick={() => setEdit({ ...b })}>Edit</button>
                <button class="chip" onClick={() => run(adminArena.pauseBot(b.id, !b.paused))}>{b.paused ? 'Resume' : 'Pause'}</button>
                <button class="chip" onClick={() => { if (window.confirm(`Delete ${b.name}? Finished matches keep its name.`)) run(adminArena.deleteBot(b.id)); }}>Delete</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!bots.length && <p class="muted">No bots yet.</p>}
    </section>
  );
}

function BotForm({ bot, onSave, onCancel }) {
  const [b, setB] = useState({ ...bot, skill: { ...(bot.skill || { default: 60 }) } });
  const set = (k, v) => setB((x) => ({ ...x, [k]: v }));
  const setSkill = (code, v) => setB((x) => { const sk = { ...x.skill }; if (v === '' && code !== 'default') delete sk[code]; else sk[code] = Number(v); return { ...x, skill: sk }; });
  const hours = new Set(b.active_hours || []);
  return (
    <div class="card">
      <label>Name (2 to 20 letters, numbers or spaces)<input value={b.name} maxLength={20} onInput={(e) => set('name', e.target.value)} /></label>
      <p class="small"><b>Avatar</b></p>
      <div class="chips">{BOT_AVATARS.map((a) => <button class={`chip ${a === b.avatar ? 'on' : ''}`} onClick={() => set('avatar', a)} aria-label={`Avatar ${a}`}>{a}</button>)}</div>
      <p class="small"><b>Skill</b> <span class="muted">(percent right, 5 to 98; leave a subject empty to use "Any subject")</span></p>
      <div class="grid2">
        <label>Any subject<input type="number" min="5" max="98" value={b.skill.default} onInput={(e) => setSkill('default', e.target.value)} /></label>
        {SUBJECTS.map((s) => <label>{s.short} {s.code}<input type="number" min="5" max="98" value={b.skill[s.code] ?? ''} onInput={(e) => setSkill(s.code, e.target.value)} /></label>)}
      </div>
      <div class="grid2">
        <label>Fastest answer (seconds)<input type="number" min="2" max="60" value={b.speed_min_s} onInput={(e) => set('speed_min_s', e.target.value)} /></label>
        <label>Slowest answer (seconds)<input type="number" min="2" max="90" value={b.speed_max_s} onInput={(e) => set('speed_max_s', e.target.value)} /></label>
      </div>
      <p class="small"><b>Active hours</b> <span class="muted">(Pakistan time; none picked means any hour)</span></p>
      <div class="hours">{Array.from({ length: 24 }, (_, h) => <button class={`chip ${hours.has(h) ? 'on' : ''}`} onClick={() => { const n = new Set(hours); if (n.has(h)) n.delete(h); else n.add(h); set('active_hours', [...n].sort((x, y) => x - y)); }}>{h}</button>)}</div>
      <Toggle on={!!b.paused} label="Paused" onChange={(v) => set('paused', v)} />
      <div class="row-btns"><Btn onClick={() => onSave(b)}>Save bot</Btn><Btn kind="ghost" onClick={onCancel}>Cancel</Btn></div>
    </div>
  );
}

// Admin-only demo preview. The label can be hidden here for screenshots; students always see it.
function Preview() {
  const [hide, setHide] = useState(false);
  const me = { me: true, name: 'You', avatar: 'A' };
  const bot = { name: 'Practice Pal', avatar: '🦊', is_bot: true };
  const code = SUBJECTS[0]?.code;
  return (
    <section class="card">
      <p class="small muted">Only admins see this preview. Turning the label off here changes nothing for students, who always see "Practice bot".</p>
      <Toggle on={hide} label="Hide the Practice bot label in this preview" onChange={setHide} />
      <div class="vs"><PlayerCard p={me} subject={code} /><span class="vs-mid">vs</span><PlayerCard p={bot} subject={code} side="right" hideLabel={hide} /></div>
    </section>
  );
}

const KINDS = [['papers', 'Timed papers finished'], ['questions', 'Auto-marked or AI-checked questions'], ['study_days', 'Days practised'], ['duel_wins', 'Duel wins against real students'], ['boss', 'Boss questions beaten']];
const EMPTY_CH = { title: '', description: '', kind: 'papers', target: 5, subject_code: '', starts_on: '', ends_on: '', reward: 0, active: false, sort: 0 };

function Challenges() {
  const [list, setList, error, load, setError] = useLoad(adminArena.challenges);
  const [edit, setEdit] = useState(null);
  if (!list) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  const save = async () => {
    setError(null);
    try { setList(await adminArena.saveChallenge(edit.id, { ...edit, target: Number(edit.target), reward: Number(edit.reward), sort: Number(edit.sort) || 0 })); setEdit(null); } catch (e) { setError(e); }
  };
  const set = (k, v) => setEdit((x) => ({ ...x, [k]: v }));
  return (
    <section class="card">
      <p class="small muted">Rewards are free credits and stay inside the monthly and lifetime caps in Admin &gt; Credits. Challenges show to students only when switched on.</p>
      <ErrorBox error={error} />
      {!edit && <Btn onClick={() => setEdit({ ...EMPTY_CH })}>Add a challenge</Btn>}
      {edit && (
        <div class="card">
          <label>Title<input value={edit.title} maxLength={60} onInput={(e) => set('title', e.target.value)} /></label>
          <label>Description<textarea maxLength={300} value={edit.description} onInput={(e) => set('description', e.target.value)} /></label>
          <label>What counts<select value={edit.kind} onChange={(e) => set('kind', e.target.value)}>{KINDS.map(([k, l]) => <option value={k}>{l}</option>)}</select></label>
          <div class="grid2">
            <label>Target<input type="number" min="1" max="1000" value={edit.target} onInput={(e) => set('target', e.target.value)} /></label>
            <label>Reward (credits, 0 to 10)<input type="number" min="0" max="10" value={edit.reward} onInput={(e) => set('reward', e.target.value)} /></label>
            <label>Starts<input type="date" value={edit.starts_on} onInput={(e) => set('starts_on', e.target.value)} /></label>
            <label>Ends<input type="date" value={edit.ends_on} onInput={(e) => set('ends_on', e.target.value)} /></label>
          </div>
          <label>Subject (optional)<select value={edit.subject_code || ''} onChange={(e) => set('subject_code', e.target.value)}><option value="">All subjects</option>{SUBJECTS.map((s) => <option value={s.code}>{s.short} {s.code}</option>)}</select></label>
          <Toggle on={!!edit.active} label="Show to students" onChange={(v) => set('active', v)} />
          <div class="row-btns"><Btn onClick={save}>Save challenge</Btn><Btn kind="ghost" onClick={() => setEdit(null)}>Cancel</Btn></div>
        </div>
      )}
      <table>
        <thead><tr><th>Challenge</th><th>Dates</th><th>Reward</th><th>Claimed</th><th /></tr></thead>
        <tbody>{list.map((c) => (
          <tr>
            <td>{c.title} {c.active ? <span class="chip small ok">On</span> : <span class="chip small">Off</span>}<br /><span class="small muted">{(KINDS.find((k) => k[0] === c.kind) || [])[1]}: {c.target}{c.subject_code ? ` · ${c.subject_code}` : ''}</span></td>
            <td class="small">{c.starts_on} to {c.ends_on}</td>
            <td class="small">{c.reward}</td>
            <td class="small">{c.claims} ({c.credited} credits)</td>
            <td><button class="chip" onClick={() => setEdit({ ...c, subject_code: c.subject_code || '' })}>Edit</button>
              <button class="chip" onClick={() => { if (window.confirm(`Delete "${c.title}"?`)) adminArena.deleteChallenge(c.id).then(setList).catch(setError); }}>Delete</button></td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

function Boss() {
  const [list, setList, error, load, setError] = useLoad(adminArena.boss);
  const [subject, setSubject] = useState(SUBJECTS[0]?.code || '');
  const [pq, setPq] = useState('');
  if (!list) return error ? <ErrorBox error={error} onRetry={load} /> : <Spinner />;
  const set = async () => { setError(null); try { setList(await adminArena.setBoss(subject, pq)); setPq(''); } catch (e) { setError(e); } };
  return (
    <section class="card">
      <p class="small muted">Each subject gets one multiple choice boss a week (Monday to Sunday, Pakistan time), picked on first use: the question students got wrong most often, or a hard one if there is not enough data yet. You can set this week's boss by hand before anyone tries it.</p>
      <ErrorBox error={error} />
      <div class="grid2">
        <label>Subject<select value={subject} onChange={(e) => setSubject(e.target.value)}>{SUBJECTS.map((s) => <option value={s.code}>{s.short} {s.code}</option>)}</select></label>
        <label>Question id<input value={pq} inputMode="numeric" onInput={(e) => setPq(e.target.value.replace(/\D/g, ''))} /></label>
      </div>
      <Btn kind="secondary" disabled={!pq} onClick={set}>Set this week's boss</Btn>
      <table>
        <thead><tr><th>Week</th><th>Subject</th><th>Question</th><th>Picked</th><th>Tried</th><th>Right</th></tr></thead>
        <tbody>{list.map((b) => <tr><td>{b.week_start}</td><td>{b.subject_code}</td><td class="small">{b.code || b.past_question_id}</td><td class="small">{b.picked_by}{b.accuracy != null ? ` (${Math.round(b.accuracy * 100)}% right before)` : ''}</td><td>{b.tried}</td><td>{b.solved}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
