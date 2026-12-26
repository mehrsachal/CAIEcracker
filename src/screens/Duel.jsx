// Duels by link (E10): same 10 MCQ for both players, each plays when they like, results compare after both finish.
// Answers are only shown once both have finished, so nobody can pass the answers on.
import { usePlaying } from '../playing.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Btn, ErrorBox, Nib, Sheet, Spinner } from '../ui.jsx';
import { SUBJECTS, prefetchImages, subjectMeta } from '../api.js';
import { clockOffset, duelAnswer, duelLeave, duelLinkCreate, duelLinkInfo, duelLinkJoin, duelNext, duelState } from '../api/arena.js';
import { DuelQuestion, TimerBar, errText, useCountdown } from './arena-ui.jsx';
import { LinkCard, MatchResult } from './Arena.jsx';

// #/duel/CODE
export function DuelLinkPage({ code, onExit }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [duelId, setDuelId] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setError(null);
    try { const r = await duelLinkInfo(code); setInfo(r); if (r.mine && r.duel_id) setDuelId(r.duel_id); } catch (e) { setError(e); }
  };
  useEffect(() => { load(); }, [code]);
  const join = async () => {
    setBusy(true);
    try { const r = await duelLinkJoin(code); setDuelId(r.duel_id); } catch (e) { setError(new Error(errText(e))); }
    setBusy(false);
  };
  if (duelId) return <DuelPlay duelId={duelId} onExit={onExit} />;
  if (error) return <div class="screen"><ErrorBox error={error} onRetry={load} /><Btn kind="secondary" class="block" onClick={onExit}>Back</Btn></div>;
  if (!info) return <Spinner label="Opening the duel…" />;
  if (!info.found) return <div class="screen center"><Nib mood="thinking" class="center" /><h2>That duel link does not work</h2><p class="muted">Ask your friend to send it again.</p><Btn class="block" onClick={onExit}>Back</Btn></div>;
  const s = subjectMeta(info.subject_code);
  return (
    <div class="screen arena center">
      <Nib mood="happy" class="center" />
      <h1>{info.from} challenged you</h1>
      <p class="muted">{s.short} · {info.n} multiple choice questions · {info.per_q_s} seconds each</p>
      {info.status !== 'active' && <p>This duel has ended. Start your own from Compete.</p>}
      {info.max_players > 2 && !info.full && <p class="small muted">{info.players} of {info.max_players} players have joined.</p>}
      {info.full && <p>This duel is full.</p>}
      {!info.open_for_me && <p>This subject is not open for your account yet.</p>}
      {info.status === 'active' && !info.full && info.open_for_me && (
        <>
          <p class="small muted">You see who won once everyone has finished.</p>
          <Btn class="block" onClick={join} disabled={busy}>Play the duel</Btn>
        </>
      )}
      <Btn kind="secondary" class="block" onClick={onExit}>Not now</Btn>
    </div>
  );
}

// Playing a duel by link, one question at a time against its own clock.
export function DuelPlay({ duelId, onExit }) {
  usePlaying();
  const [cur, setCur] = useState(null);
  const [st, setSt] = useState(null);
  const [offset, setOffset] = useState(0);
  const [pick, setPick] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const timer = useRef(null);

  const show = async (r) => {
    setPick(null);
    if (!r || r.done) { setCur({ done: true, correct_so_far: r?.correct_so_far }); setSt(await duelState(duelId, 0)); return; }
    setCur(r); setOffset(clockOffset(r.server_now));
    if (r.q_next) prefetchImages([r.q_next]);
  };
  const load = async () => { setError(null); try { await show(await duelNext(duelId)); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, [duelId]);

  const closesAt = cur && !cur.done ? new Date(Date.parse(cur.served_at) + cur.per_q_s * 1000).toISOString() : null;
  const left = useCountdown(closesAt, offset);
  // When time runs out, ask for the next question (the server counts the missed one).
  useEffect(() => {
    clearTimeout(timer.current);
    if (!closesAt) return undefined;
    const ms = Date.parse(closesAt) - (Date.now() + offset) + 3200;
    timer.current = setTimeout(load, Math.max(500, ms));
    return () => clearTimeout(timer.current);
  }, [closesAt]);

  const answer = async (choice) => {
    if (sending || !cur || cur.done) return;
    setPick(choice); setSending(true);
    try { await show(await duelAnswer(duelId, cur.idx, choice)); } catch (e) { if (e.hint === 'stale') await load(); else setError(e); }
    setSending(false);
  };
  const leave = async () => { setLeaveOpen(false); try { await duelLeave(duelId); await load(); } catch (e) { setError(e); } };

  if (error) return <div class="screen"><ErrorBox error={new Error(errText(error))} onRetry={load} /><Btn kind="secondary" class="block" onClick={onExit}>Back</Btn></div>;
  if (!cur) return <Spinner label="Getting your questions…" />;
  if (cur.done) {
    if (!st) return <Spinner />;
    if (st.status !== 'active') return <MatchResult st={st} onLobby={null} onAgain={onExit} againLabel="Done" onRematch={(id) => { location.hash = `#/duelplay/${id}`; }} />;
    const waiting = st.players.filter((p) => !p.me && !p.done).map((p) => p.name);
    const others = st.players.filter((p) => !p.me).length;
    return (
      <div class="screen arena center">
        <Nib mood="happy" class="center" />
        <h2>Your turn is done</h2>
        <p class="muted">{waiting.length ? `Waiting for ${waiting.join(', ')} to finish.` : others ? 'Waiting for the last seats to fill.' : 'Waiting for your friend to play.'} You will see who won, and the answers, once everyone has finished.</p>
        {st.link_code && <LinkCard link={{ code: st.link_code, n: st.n }} />}
        <Btn class="block" onClick={onExit}>Done</Btn>
      </div>
    );
  }
  return (
    <div class="screen arena match">
      <div class="arena-top">
        <button class="x" onClick={() => setLeaveOpen(true)} aria-label="Stop playing">×</button>
        <b>Duel · Question {cur.idx + 1} of {cur.n}</b>
      </div>
      <TimerBar secondsLeft={left ?? 0} total={cur.per_q_s} />
      <DuelQuestion q={cur.q} choice={pick} onPick={answer} locked={sending || left === 0} />
      <Sheet open={leaveOpen} onClose={() => setLeaveOpen(false)} title="Stop playing?">
        <p class="muted">The questions you have not answered count as missed.</p>
        <Btn kind="danger" class="block" onClick={leave}>Stop</Btn>
        <Btn kind="secondary" class="block" onClick={() => setLeaveOpen(false)}>Keep playing</Btn>
      </Sheet>
    </div>
  );
}

// "Duel a friend": pick a subject, get a link to send. From a friend's profile, `friend` names them and
// `subjects` (codes) are the ones you both study; without it every subject of yours is offered.
export function DuelCreateSheet({ open, onClose, subject: startSubject, subjects: only = null, friend = null, friendId = null }) {
  const offered = only && only.length ? SUBJECTS.filter((s) => only.includes(s.code)).concat(only.filter((c) => !SUBJECTS.some((s) => s.code === c)).map((c) => ({ code: c, short: subjectMeta(c).short || c }))) : SUBJECTS;
  const [subject, setSubject] = useState(startSubject || offered[0]?.code);
  const [seats, setSeats] = useState(2);
  const [link, setLink] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) { setLink(null); setError(null); setSeats(2); } }, [open]);
  useEffect(() => { if (!offered.some((s) => s.code === subject)) setSubject(offered[0]?.code); }, [only && only.join(',')]);
  const create = async () => {
    setBusy(true); setError(null);
    try { setLink(await duelLinkCreate(subject, null, seats, friendId ? [friendId] : null)); } catch (e) { setError(new Error(errText(e))); }
    setBusy(false);
  };
  const extra = seats - (friendId ? 2 : 1);
  return (
    <Sheet open={open} onClose={onClose} title={friend ? `Challenge ${friend}` : 'Duel friends'}>
      <p class="muted small">Same 10 questions, play any time. You see who won once everyone has finished.</p>
      {friend && only && only.length > 0 && !link && <p class="muted small">Subjects you both study:</p>}
      {!link && (
        <>
          <div class="chips">{offered.map((s) => <button class={`chip ${s.code === subject ? 'on' : ''}`} onClick={() => setSubject(s.code)}>{s.short}</button>)}</div>
          <p class="muted small">Players</p>
          <div class="chips" role="radiogroup" aria-label="Players">{[2, 3, 4].map((n) => <button role="radio" aria-checked={n === seats} class={`chip seat ${n === seats ? 'on' : ''}`} onClick={() => setSeats(n)}>{n}</button>)}</div>
          <ErrorBox error={error} />
          <Btn class="block" onClick={create} disabled={busy || !subject}>{friendId ? `Send to ${friend}` : 'Make a duel link'}</Btn>
        </>
      )}
      {link && friendId && <p class="small"><b>{friend} can find it on Compete.</b></p>}
      {link && (!friendId || extra > 0) && <LinkCard link={link} />}
      {link && (friendId ? extra > 0 && <p class="muted small">Send the link to {extra} more friend{extra === 1 ? '' : 's'} to fill the seats.</p>
                         : <p class="muted small">The link works for {seats - 1} friend{seats === 2 ? '' : 's'}.</p>)}
    </Sheet>
  );
}

