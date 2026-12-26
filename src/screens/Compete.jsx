// Compete (spec 04 section 2): arena card, duel a friend, your duels, weekly boss question, monthly challenges.
// Plain reads on open, no live connection here. Boards and the feed belong to the Friends screen.
import { useEffect, useState } from 'preact/hooks';
import { Bar, Btn, ErrorBox, Sheet, Spinner } from '../ui.jsx';
import { SUBJECTS, subjectMeta } from '../api.js';
import { arenaCounts, bossAnswer, bossStart, claimChallenge, duelInvites, loadBoss, loadChallenges, myDuels } from '../api/arena.js';
import { BotTag, DuelQuestion, errText } from './arena-ui.jsx';
import { usePlaying } from '../playing.js';
import { haptic } from '../motion.js';
import { DuelCreateSheet } from './Duel.jsx';

export function Compete({ subject, go }) {
  const [counts, setCounts] = useState(null);
  const [duels, setDuels] = useState(null);
  const [boss, setBoss] = useState(null);
  const [challenges, setChallenges] = useState(null);
  const [invites, setInvites] = useState([]);
  const [error, setError] = useState(null);
  const [pickSubject, setPickSubject] = useState(subject || SUBJECTS[0]?.code);
  const [duelSheet, setDuelSheet] = useState(false);
  const [bossOpen, setBossOpen] = useState(null);

  const load = () => {
    setError(null);
    arenaCounts().then(setCounts).catch(() => setCounts({ enabled: true, counts: {} }));
    myDuels(10).then(setDuels).catch((e) => setError(e));
    loadBoss().then(setBoss).catch(() => setBoss([]));
    loadChallenges().then(setChallenges).catch(() => setChallenges([]));
    duelInvites().then(setInvites).catch(() => setInvites([]));
  };
  useEffect(load, []);

  const meta = pickSubject ? subjectMeta(pickSubject) : null;
  const waiting = counts?.counts?.[pickSubject]?.waiting || 0;
  return (
    <div class="screen compete">
      <ErrorBox error={error} onRetry={load} />
      <section class="card arena-card">
        <h2>Arena</h2>
        <p class="muted">Live 10 question MCQ battles</p>
        {counts?.enabled === false ? <p>The arena is closed right now.</p> : meta && (
          <p aria-live="polite"><b>{waiting}</b> {waiting === 1 ? 'student' : 'students'} waiting in {meta.short}</p>
        )}
        <div class="chips">{SUBJECTS.map((s) => <button class={`chip ${s.code === pickSubject ? 'on' : ''}`} onClick={() => setPickSubject(s.code)}>{s.short}</button>)}</div>
        <Btn class="block" disabled={counts?.enabled === false || !pickSubject} onClick={() => go(`arena/live?s=${pickSubject}`)}>Enter arena</Btn>
      </section>

      {invites.length > 0 && (
        <section class="card">
          <h3>Duels waiting for you</h3>
          {invites.map((v) => (
            <div class="row-line">
              <div><b>{v.rematch ? `${v.from} wants a rematch` : `${v.from} challenged you`}</b><br />
                <small class="muted">{subjectMeta(v.subject_code).short} · {v.n} questions{v.max_players > 2 ? ` · ${v.players} of ${v.max_players} players` : ''}</small></div>
              <Btn kind="secondary" onClick={() => go(`duel/${v.code}`)}>Play</Btn>
            </div>
          ))}
        </section>
      )}

      <section class="card tap" onClick={() => setDuelSheet(true)} role="button">
        <b>Duel friends</b>
        <p class="muted small">Same 10 questions, play any time, 2 to 4 players</p>
      </section>
      <DuelCreateSheet open={duelSheet} onClose={() => { setDuelSheet(false); myDuels(10).then(setDuels).catch(() => {}); }} subject={pickSubject} />

      {duels && duels.length > 0 && (
        <section class="card">
          <h3>Your duels</h3>
          {duels.map((d) => <DuelRow d={d} go={go} />)}
        </section>
      )}

      {boss === null ? <Spinner /> : boss.map((b) => <BossCard b={b} onTry={() => setBossOpen(b.subject_code)} />)}
      <BossSheet subject={bossOpen} onClose={() => { setBossOpen(null); loadBoss().then(setBoss).catch(() => {}); }} />

      {challenges && challenges.length > 0 && (
        <section class="card">
          <h3>Challenges</h3>
          {challenges.map((c) => <ChallengeRow c={c} onClaimed={() => loadChallenges().then(setChallenges)} />)}
        </section>
      )}
    </div>
  );
}

export function DuelRow({ d, go, onRematch = null }) {
  const o = d.opponent;
  const s = subjectMeta(d.subject_code).short;
  let line;
  const group = d.max_players > 2;
  if (d.status === 'expired') line = 'No one took this duel';
  else if (group) {
    line = d.status === 'finished' ? (d.result === 'win' ? `Won a ${d.max_players}-player duel` : d.result === 'draw' ? `Tied for 1st of ${d.max_players}` : `${d.max_players}-player duel finished`)
      : !d.done ? `Your turn · ${d.players} of ${d.max_players} players` : `Waiting · ${d.players} of ${d.max_players} players`;
  } else if (d.status === 'finished') {
    const sc = `${d.score ?? 0}–${o?.score ?? 0}`;
    line = d.result === 'win' ? `Won ${sc} vs ${o?.name}` : d.result === 'draw' ? `Draw ${sc} vs ${o?.name}` : `Lost ${sc} vs ${o?.name}`;
  } else if (!o) line = 'Waiting for a friend to join';
  else if (!d.done) line = `Your turn vs ${o.name}`;
  else line = `Waiting for ${o.name}`;
  const open = () => go(`duelplay/${d.id}`);
  const again = onRematch && d.status === 'finished' && !group && o && !o.is_bot;
  return (
    <div class="list-row">
      <div class="grow">
        <b>{line}</b> {o?.is_bot && <BotTag />}
        <p class="muted small">{s} · {d.kind === 'live' ? 'Arena' : group ? 'Group duel' : 'Duel by link'}{d.credited > 0 ? ` · +${d.credited} credit` : ''}</p>
      </div>
      {d.kind === 'link' && d.status !== 'expired' && <Btn kind="secondary" onClick={again ? () => onRematch(d) : open}>{again ? 'Rematch' : d.status !== 'finished' && !d.done ? 'Play' : 'Open'}</Btn>}
    </div>
  );
}

export function BossCard({ b, onTry }) {
  const s = subjectMeta(b.subject_code);
  return (
    <section class="card boss-card">
      <h3>This week's boss question · {s.short}</h3>
      <p class="muted small">{b.solved_pct != null ? `${b.solved_pct}% got it right · ` : ''}{b.tried.toLocaleString()} tried · one try each</p>
      {b.school && <p class="small">{b.school.unlocked ? `Your school unlocked +${b.school.bonus} credit for everyone who tried` : `Your school: ${b.school.tried} of ${b.school.target} to unlock +${b.school.bonus} credit each`}</p>}
      {b.mine?.done
        ? <p><b>{b.mine.correct ? `You beat it${b.mine.credited ? ` · +${b.mine.credited} credit` : ''}` : 'Not this time. A new boss arrives on Monday.'}</b></p>
        : <Btn class="block" onClick={onTry}>{b.mine?.started ? 'Finish your try' : `Try it${b.reward ? ` · +${b.reward} credit if right` : ''}`}</Btn>}
    </section>
  );
}

export function BossSheet({ subject, onClose }) {
  const [q, setQ] = useState(null);
  const [res, setRes] = useState(null);
  const [pick, setPick] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setQ(null); setRes(null); setPick(null); setError(null);
    if (!subject) return;
    bossStart(subject).then((r) => (r.done ? setRes(r) : setQ(r.q))).catch((e) => setError(new Error(errText(e))));
  }, [subject]);
  usePlaying(!!q && !res);
  const send = async () => {
    setBusy(true);
    try { const r = await bossAnswer(subject, pick); setRes(r); haptic(r.correct ? 'win' : 'wrong'); } catch (e) { setError(new Error(errText(e))); }
    setBusy(false);
  };
  return (
    <Sheet open={!!subject} onClose={onClose} title="Boss question">
      <ErrorBox error={error} />
      {!q && !res && !error && <Spinner />}
      {q && <DuelQuestion q={q} choice={res ? res.choice : pick} onPick={setPick} locked={!!res || busy} answer={res?.answer} />}
      {res && <p class="center"><b>{res.correct ? `You beat the boss!${res.credited ? ` +${res.credited} credit` : ''}` : `Not this time. The answer was ${res.answer}.`}</b></p>}
      {q && !res && <Btn class="block" disabled={!pick || busy} onClick={send}>Lock in my answer</Btn>}
      {res && <Btn kind="secondary" class="block" onClick={onClose}>Done</Btn>}
    </Sheet>
  );
}

export function ChallengeRow({ c, onClaimed }) {
  const [msg, setMsg] = useState(null);
  const done = c.progress >= c.target;
  const claim = async () => {
    try {
      const r = await claimChallenge(c.id);
      setMsg(r.capped ? 'Done! You have reached this month\'s free credit limit, so no credits this time.' : r.credited ? `+${r.credited} credits` : 'Done!');
      onClaimed && onClaimed();
    } catch (e) { setMsg(errText(e)); }
  };
  return (
    <div class="list-row">
      <div class="grow">
        <b>{c.title}</b>
        <p class="muted small">{c.description}</p>
        {c.state === 'upcoming' ? <p class="small muted">Starts {c.starts_on}</p> : (
          <>
            <Bar value={(c.progress / c.target) * 100} />
            <p class="small muted">{c.progress} of {c.target}{c.state === 'running' ? ` · ${c.days_left} days left` : ' · ended'}{c.reward ? ` · +${c.reward} credits` : ''}</p>
          </>
        )}
        {msg && <p class="small">{msg}</p>}
      </div>
      {c.claimed ? <span class="chip small ok">Claimed</span> : done && c.state !== 'upcoming' ? <Btn onClick={claim}>Claim</Btn> : null}
    </div>
  );
}
