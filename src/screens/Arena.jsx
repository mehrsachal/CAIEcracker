// Live arena (spec 04 section 2a): lobby with a live waiting count, matching, timed 1 v 1 MCQ match, result.
// Realtime is opened only on this screen and closed when the student leaves it. When the server says the
// Realtime limit is reached, the lobby polls a cached count instead.
import { usePlaying } from '../playing.js';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Btn, ErrorBox, Nib, Sheet, Spinner } from '../ui.jsx';
import { SUBJECTS, prefetchImages, resetTime, subjectMeta } from '../api.js';
import { arenaEnter, arenaFind, arenaLeave, arenaPing, arenaPlayBot, arenaPoll, clockOffset, duelAnswer, duelLeave, duelLink, duelLinkCreate,
  duelReact, duelState, listen, REACTIONS, reactionText } from '../api/arena.js';
import { BotTag, DuelQuestion, PlayerCard, ProgressPip, RematchBox, TimerBar, errText, useCountdown, useInterval } from './arena-ui.jsx';

export function Arena({ subject: startSubject, uid, onExit }) {
  usePlaying();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [subject, setSubject] = useState(startSubject || null);
  const [counts, setCounts] = useState({});
  const [rt, setRt] = useState(false);
  const [phase, setPhase] = useState('loading'); // loading | lobby | waiting | match
  const [duelId, setDuelId] = useState(null);
  const [waited, setWaited] = useState(0);
  const [botSheet, setBotSheet] = useState(false);
  const [botSnooze, setBotSnooze] = useState(0);
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const subjects = useMemo(() => {
    const open = info?.open || [];
    return SUBJECTS.filter((s) => open.includes(s.code));
  }, [info]);

  const enter = async () => {
    setError(null);
    try {
      const r = await arenaEnter(true);
      setInfo(r); setCounts(r.counts || {}); setRt(!!r.realtime);
      const open = r.open || [];
      if (!subject || !open.includes(subject)) setSubject((SUBJECTS.find((s) => open.includes(s.code)) || {}).code || null);
      if (r.active) { setDuelId(r.active); setPhase('match'); } else setPhase('lobby');
    } catch (e) { setError(e); setPhase('lobby'); }
  };
  useEffect(() => { enter(); return () => { if (phaseRef.current === 'waiting') arenaLeave().catch(() => {}); }; }, []);

  // Realtime for the lobby: subject counts and "you were matched". Closed when leaving the lobby.
  useEffect(() => {
    if (!rt || !subject || !uid || (phase !== 'lobby' && phase !== 'waiting')) return undefined;
    return listen([`arena:s:${subject}`, `arena:u:${uid}`], (topic, ev, payload) => {
      if (ev === 'counts') setCounts((c) => ({ ...c, [subject]: payload }));
      if (ev === 'matched' && payload.duel_id) { setDuelId(payload.duel_id); setPhase('match'); setBotSheet(false); }
      if (ev === 'left') { setPhase('lobby'); setError(new Error('You have used today\'s questions for your plan. More open at ' + resetTime() + ' your time.')); }
    }, (ok) => { if (!ok) setRt(false); });
  }, [rt, subject, uid, phase === 'lobby' || phase === 'waiting']);

  // Heartbeat (keeps the Realtime count right) or, without Realtime, the cached count every 5 seconds.
  useInterval(async () => {
    try { const r = await arenaPing(rt); setCounts(r.counts || {}); if (rt && !r.realtime) setRt(false); } catch (_) { /* next time */ }
  }, rt ? 25000 : 5000, phase === 'lobby');

  // While waiting: keep the place in the queue and pair when possible.
  useInterval(async () => {
    try {
      const r = await arenaPoll();
      if (r.status === 'matched') { setDuelId(r.duel_id); setPhase('match'); setBotSheet(false); return; }
      if (r.status === 'none') { setPhase('lobby'); return; }
      if (r.counts) setCounts((c) => ({ ...c, [subject]: r.counts }));
      setWaited(r.waited_s || 0);
      if (r.bot_ready && Date.now() > botSnooze) setBotSheet(true);
    } catch (_) { /* keep trying */ }
  }, 3000, phase === 'waiting');

  const find = async () => {
    setBusy(true); setError(null); setLink(null);
    try {
      const r = await arenaFind(subject, null);
      if (r.status === 'matched') { setDuelId(r.duel_id); setPhase('match'); } else { setWaited(0); setBotSnooze(0); setPhase('waiting'); }
    } catch (e) { setError(new Error(errText(e))); }
    setBusy(false);
  };
  const cancel = async () => { setPhase('lobby'); setBotSheet(false); try { await arenaLeave(); } catch (_) { /* ignore */ } };
  const playBot = async () => {
    setBusy(true);
    try { const r = await arenaPlayBot(); setBotSheet(false); setDuelId(r.duel_id); setPhase('match'); } catch (e) { setError(new Error(errText(e))); setBotSheet(false); }
    setBusy(false);
  };
  const sendLink = async () => {
    setBusy(true);
    try { const r = await duelLinkCreate(subject, null); setLink(r); setBotSheet(false); await cancel(); } catch (e) { setError(new Error(errText(e))); }
    setBusy(false);
  };
  const leaveScreen = async () => { if (phase === 'waiting') await cancel(); try { await arenaLeave(); } catch (_) { /* ignore */ } onExit && onExit(); };

  if (phase === 'loading') return <Spinner label="Opening the arena…" />;
  if (phase === 'match' && duelId) {
    return <Match duelId={duelId} realtime={rt} onDone={(again) => { setDuelId(null); setPhase('lobby'); if (again) setTimeout(find, 0); }} />;
  }

  const meta = subject ? subjectMeta(subject) : null;
  const c = (subject && counts[subject]) || { waiting: 0, playing: 0 };
  const waitingOthers = Math.max(0, (c.waiting || 0) - (phase === 'waiting' ? 1 : 0));
  return (
    <div class="screen arena">
      <div class="arena-top">
        <button class="x" onClick={leaveScreen} aria-label="Leave the arena">×</button>
        <div class="chips">
          {subjects.map((s) => <button class={`chip ${s.code === subject ? 'on' : ''}`} disabled={phase === 'waiting'} onClick={() => setSubject(s.code)}>{s.short}</button>)}
        </div>
      </div>
      <ErrorBox error={error} />
      {info && info.enabled === false && <div class="card notice">The arena is closed right now. You can still send a duel link.</div>}
      {!subjects.length && info && <div class="card notice">No subjects are open for your account yet, so the arena has nothing to play.</div>}
      {meta && (
        <>
          <div class="lobby-count" aria-live="polite">
            <b>{waitingOthers}</b>
            <span class="muted">{waitingOthers === 1 ? 'student' : 'students'} in the {meta.short} lobby now</span>
            {c.playing > 0 && <p class="small muted">{c.playing} playing a match</p>}
          </div>
          {phase === 'lobby' && waitingOthers === 0 && <p class="center muted small">No one's in the {meta.short} lobby right now. Find a match anyway and we'll keep looking.</p>}
          {phase === 'lobby' && (
            <>
              <p class="center small muted">10 multiple choice questions, {info?.question_s || 45} seconds each, the same question for both of you.</p>
              <Btn class="block" onClick={find} disabled={busy || info?.enabled === false}>Find a match</Btn>
              <Btn kind="secondary" class="block" onClick={sendLink} disabled={busy}>Send a duel link</Btn>
            </>
          )}
          {phase === 'waiting' && (
            <div class="match-ring">
              <Nib mood="thinking" size={88} class="center" />
              <p><b>Finding a player…</b></p>
              <p class="muted small">{waited} s</p>
              <Btn kind="ghost" onClick={cancel}>Cancel</Btn>
            </div>
          )}
          {link && <LinkCard link={link} />}
          {!rt && phase !== 'loading' && <p class="center small muted">Live updates are busy, so the count refreshes every few seconds.</p>}
        </>
      )}
      <Sheet open={botSheet} onClose={() => { setBotSheet(false); setBotSnooze(Date.now() + 20000); }} title="No one is free yet">
        <p class="muted">You can keep waiting for a real student, practise against a bot, or send a friend a duel link.</p>
        <Btn kind="secondary" class="block" onClick={() => { setBotSheet(false); setBotSnooze(Date.now() + 20000); }}>Keep waiting</Btn>
        {info?.bots !== false && <Btn class="block" onClick={playBot} disabled={busy}>Play a practice bot</Btn>}
        {info?.bots !== false && <p class="small muted center">Practice matches are labelled and never count on boards or rankings.</p>}
        <Btn kind="secondary" class="block" onClick={sendLink} disabled={busy}>Send a duel link instead</Btn>
      </Sheet>
    </div>
  );
}

export function LinkCard({ link }) {
  const url = duelLink(link.code);
  const [copied, setCopied] = useState(false);
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ title: 'CAIE Cracker duel', text: 'Same 10 questions. Play when you like!', url }); return; }
      await navigator.clipboard.writeText(url); setCopied(true);
    } catch (_) { /* cancelled */ }
  };
  return (
    <div class="card">
      <b>Your duel link is ready</b>
      <p class="small muted">Send it to {link.players > 2 ? 'your friends' : 'a friend'}. Everyone answers the same {link.n} questions, and you see who won once everyone has finished.</p>
      <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Duel link" />
      <div class="row-btns">
        <Btn onClick={share}>{copied ? 'Copied' : 'Share link'}</Btn>
        <a class="btn btn-secondary" href={`#/duel/${link.code}`}>Open the duel</a>
      </div>
    </div>
  );
}

// ---------- the match ----------
function Match({ duelId, realtime, onDone }) {
  const [st, setSt] = useState(null);
  const [offset, setOffset] = useState(0);
  const [lost, setLost] = useState(false);
  const [error, setError] = useState(null);
  const [pick, setPick] = useState(null);
  const [sending, setSending] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [rtUp, setRtUp] = useState(false);
  const sinceRef = useRef(0);
  const heldRef = useRef(null); // the opponent's latest reaction, shown only in the intro or the reveal
  const prefetched = useRef(new Set());

  const apply = (s) => {
    if (!s) return;
    setSt(s); setOffset(clockOffset(s.server_now)); setLost(false);
    const inc = (s.reactions || []).filter((r) => r.id > sinceRef.current);
    if (inc.length) {
      sinceRef.current = Math.max(...inc.map((r) => r.id));
      const theirs = inc.filter((r) => !r.mine).pop();
      // Never during a question: hold it until the round's reveal (or the intro).
      if (theirs) heldRef.current = reactionText(theirs.code);
    }
    const nq = s.round?.q_next;
    if (nq && !prefetched.current.has(nq.past_question_id)) { prefetched.current.add(nq.past_question_id); prefetchImages([nq]); }
    if (s.round?.q && !prefetched.current.has(s.round.q.past_question_id)) { prefetched.current.add(s.round.q.past_question_id); prefetchImages([s.round.q]); }
  };
  const refresh = async () => {
    try { apply(await duelState(duelId, sinceRef.current)); } catch (e) {
      if (e.hint === 'subject_closed' || /not in this duel/.test(e.message)) setError(e); else setLost(true);
    }
  };
  useEffect(() => { refresh(); }, [duelId]);

  // Realtime: the other player answered or reacted, or the round moved on.
  useEffect(() => {
    if (!realtime) return undefined;
    return listen([`duel:${duelId}`], () => refresh(), setRtUp);
  }, [duelId, realtime]);

  const active = st && st.status === 'active';
  const round = st?.round;
  const opp = (st?.players || []).find((p) => !p.me);
  const me = (st?.players || []).find((p) => p.me);
  const vsBot = !!opp?.is_bot;
  // With the live channel connected, refresh on its events and the round wake-ups below, plus a 10 s backup.
  // Poll every 2 s only when the channel is down, or against a practice bot (bot answers happen on the server's
  // schedule and send no live event, so polling is how the bot's progress shows).
  const pollMs = !active ? 0 : (realtime && rtUp && !vsBot) ? 10000 : 2000;
  useInterval(refresh, pollMs, !!active);

  // Wake exactly when the round opens and just after it closes.
  useEffect(() => {
    if (!round) return undefined;
    const ts = [];
    const at = (iso, extra) => { const ms = Date.parse(iso) - (Date.now() + offset) + extra; if (ms > 0 && ms < 120000) ts.push(setTimeout(refresh, ms)); };
    at(round.opens_at, 50); at(round.closes_at, 1200);
    return () => ts.forEach(clearTimeout);
  }, [round?.idx, round?.opens_at]);
  useEffect(() => { setPick(null); }, [round?.idx]);

  const toOpen = useCountdown(round?.opens_at, offset);
  const left = useCountdown(round?.closes_at, offset);
  const intro = !!(active && round && round.idx === 0 && toOpen > 0);
  const revealing = !!(active && round && round.idx > 0 && toOpen > 0 && st.last);
  useEffect(() => {
    if (!(intro || revealing) || !heldRef.current) return undefined;
    setToast(heldRef.current); heldRef.current = null;
    const t = setTimeout(() => setToast(null), 1500);
    return () => clearTimeout(t);
  }, [intro, revealing, st]);

  const answer = async (choice) => {
    if (sending || !round || round.answered) return;
    setPick(choice); setSending(true);
    try { apply(await duelAnswer(duelId, round.idx, choice)); } catch (e) { if (e.hint !== 'stale') setLost(true); await refresh(); }
    setSending(false);
  };
  const react = async (code) => { try { const r = await duelReact(duelId, code); if (r?.ok) { setToast(`You: ${reactionText(code)}`); setTimeout(() => setToast(null), 1200); } } catch (_) { /* ignore */ } };
  const leave = async () => { setLeaveOpen(false); try { apply(await duelLeave(duelId)); } catch (e) { setError(e); } };

  if (error) return <div class="screen"><ErrorBox error={new Error(errText(error))} /><Btn class="block" onClick={() => onDone(false)}>Back to lobby</Btn></div>;
  if (!st) return <Spinner label="Getting the match ready…" />;
  if (!active) return <MatchResult st={st} onAgain={() => onDone(true)} onLobby={() => onDone(false)} onRematch={(id) => { location.hash = `#/duelplay/${id}`; }} />;

  const n = st.n;
  return (
    <div class="screen arena match">
      {toast && <div class="toast-react" role="status">{toast}</div>}
      <div class="arena-top">
        <button class="x" onClick={() => setLeaveOpen(true)} aria-label="Leave the match">×</button>
        <b>{subjectMeta(st.subject_code).short} · Question {Math.min((round?.idx ?? 0) + 1, n)} of {n}</b>
      </div>
      {lost && <p class="small muted center" role="status">Reconnecting…</p>}
      <ProgressPip label="You" answered={me?.answered || 0} n={n} />
      <ProgressPip label={opp?.name || 'Opponent'} answered={opp?.answered || 0} n={n} bot={vsBot} />

      {intro && (
        <>
          <div class="vs"><PlayerCard p={me} subject={st.subject_code} /><span class="vs-mid">vs</span><PlayerCard p={opp} subject={st.subject_code} side="right" /></div>
          <p class="center big-score">{Math.ceil(toOpen)}</p>
          {!st.counts && <p class="center small muted">Practice match · not counted on boards or rankings.</p>}
          <Reactions onReact={react} />
        </>
      )}

      {revealing && <Reveal last={st.last} me={me} opp={opp} />}
      {revealing && <Reactions onReact={react} />}

      {!intro && !revealing && round && (
        <>
          <TimerBar secondsLeft={left ?? 0} total={st.per_q_s} />
          {round.answered
            ? <div class="card center"><p><b>Answer locked in: {round.choice}</b></p><p class="muted small">{opp?.answered > round.idx ? 'Revealing…' : `Waiting for ${opp?.name || 'your opponent'}…`}</p></div>
            : <DuelQuestion q={round.q} choice={pick} onPick={answer} locked={sending || left === 0} />}
        </>
      )}

      <Sheet open={leaveOpen} onClose={() => setLeaveOpen(false)} title="Leave the match?">
        <p class="muted">It counts as a loss.</p>
        <Btn kind="danger" class="block" onClick={leave}>Leave</Btn>
        <Btn kind="secondary" class="block" onClick={() => setLeaveOpen(false)}>Keep playing</Btn>
      </Sheet>
    </div>
  );
}

function Reveal({ last, me, opp }) {
  const mine = last.players?.[String(me?.player_id)] || {};
  const theirs = last.players?.[String(opp?.player_id)] || {};
  return (
    <div class="reveal" aria-live="polite">
      <p>The answer was <b class="ok">{last.answer}</b></p>
      <p>You {mine.correct ? <b class="ok">+1</b> : <b>0</b>} · {opp?.name || 'Them'} {theirs.correct ? <b class="ok">+1</b> : <b>0</b>}{opp?.is_bot && <> <BotTag /></>}</p>
    </div>
  );
}

function Reactions({ onReact }) {
  return <div class="reacts" aria-label="Send a reaction">{REACTIONS.map((r) => <button class="chip" onClick={() => onReact(r.code)}>{r.text}</button>)}</div>;
}

export function MatchResult({ st, onAgain, onLobby, againLabel = 'Play again', onRematch = null }) {
  const me = st.players.find((p) => p.me) || {};
  const group = st.players.length > 2;
  const opp = group ? null : st.players.find((p) => !p.me) || null;
  const score = `${me.score ?? 0}–${opp?.score ?? 0}`;
  // Group duels: rank by score (ties share a place).
  const ranked = [...st.players].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const place = 1 + ranked.filter((p) => (p.score ?? 0) > (me.score ?? 0)).length;
  const nth = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
  const title = st.status === 'expired' ? 'No one took this duel'
    : group ? (me.result === 'win' ? `You won with ${me.score ?? 0}` : me.result === 'draw' ? `You tied for 1st with ${me.score ?? 0}` : `You came ${nth(place)} of ${st.players.length}`)
    : me.result === 'win' ? `You won ${score}` : me.result === 'draw' ? `Draw ${score}` : opp ? `${opp.name} won ${score}` : 'Finished';
  const mood = me.result === 'win' ? 'celebrate' : me.result === 'draw' ? 'happy' : 'keepgoing';
  const real = st.counts && st.status === 'finished' && !st.players.some((p) => p.is_bot);
  return (
    <div class="screen arena result">
      <Nib mood={mood} size={110} class="center" />
      <h1 class="center">{title}</h1>
      {opp?.left && <p class="center muted">{opp.name} left the match.</p>}
      {me.left && <p class="center muted">You left the match, so it counts as a loss.</p>}
      {opp && <div class="vs"><PlayerCard p={me} subject={st.subject_code} /><span class="vs-mid">vs</span><PlayerCard p={opp} subject={st.subject_code} side="right" /></div>}
      {group && (
        <ol class="group-rank">
          {ranked.map((p) => <li class={p.me ? 'me' : ''}><span>{p.me ? 'You' : p.name}</span><b>{p.score ?? 0}</b></li>)}
        </ol>
      )}
      {Array.isArray(st.review) && (opp || group) && (
        <>
          {(group ? ranked : [me, opp]).map((p) => (
            <>
              <p class="small muted center">{p.me ? 'You' : p.name}</p>
              <div class="strip">{st.review.map((r) => { const x = r.players?.[String(p.player_id)] || {}; return <span class={x.correct ? 'y' : 'n'} title={p.me && x.ms != null ? `${Math.round(x.ms / 1000)} s` : ''}>{x.correct ? '✓' : '–'}</span>; })}</div>
            </>
          ))}
        </>
      )}
      {!st.counts && <p class="center small muted">Practice match · not counted on boards or rankings.</p>}
      {me.credited > 0 && <div class="card reward center">You earned {me.credited} free credit{me.credited === 1 ? '' : 's'} for the win.</div>}
      {real && onRematch && <RematchBox duelId={st.id} onOpen={onRematch} />}
      <div class="footer col">
        {onAgain && <Btn class="block" onClick={onAgain}>{againLabel}</Btn>}
        {onLobby && <Btn kind="secondary" class="block" onClick={onLobby}>Back to lobby</Btn>}
      </div>
    </div>
  );
}
