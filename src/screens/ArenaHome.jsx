// Compete tab (design spec 11, sections 4 and 11): four icon sub-tabs, so nothing hides under a long scroll.
// Arena: Edge's hero card with one big "Enter arena" and three mode tiles. Leaderboard: the weekly boards.
// Duels: challenges waiting, your duels and a new duel. Boss: this week's boss question and the monthly challenges.
// The subject comes from the top bar. Plain reads on open; the live connection starts only in #/arena/live.
import { useEffect, useState } from 'preact/hooks';
import { Btn, ErrorBox, Sheet, Spinner } from '../ui.jsx';
import { Icon } from '../icons-more.jsx';
import { subjectMeta } from '../api.js';
import { arenaCounts, duelInvites, loadBoss, loadChallenges, myDuels } from '../api/arena.js';
import { leaderboard } from '../api/social.js';
import { Blot, Edge } from '../mascots.jsx';
import { SubTabs, lastSub } from '../shell/SubTabs.jsx';
import { useLayout } from '../shell/useLayout.js';
import { featureUsed } from '../nudges.js';
import { RematchBox } from './arena-ui.jsx';
import { DuelCreateSheet } from './Duel.jsx';
import { BossCard, BossSheet, ChallengeRow, DuelRow } from './Compete.jsx';
import { Board } from './social/Friends.jsx';
import './social/social.css';

const daysToMonday = () => { const d = new Date().getDay(); return d === 1 ? 7 : (8 - d) % 7; };

const SUBS = ['arena', 'board', 'duels', 'boss'];

export function ArenaHome({ subject, go, subpage = '' }) {
  const [sub, setSub] = useState(() => (SUBS.includes(subpage) ? subpage : lastSub('compete', SUBS, 'arena')));
  const [scope, setScope] = useState('league');
  const [counts, setCounts] = useState(null);
  const [duels, setDuels] = useState(null);
  const [boss, setBoss] = useState(null);
  const [challenges, setChallenges] = useState(null);
  const [invites, setInvites] = useState([]);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);
  const [sheet, setSheet] = useState(null); // 'duel' | 'rematch' | 'bot'
  const [pickDuel, setPickDuel] = useState(null); // the finished duel whose Rematch was pressed
  const [bossOpen, setBossOpen] = useState(null);
  const wide = useLayout() === 'laptop';

  const load = () => {
    setError(null);
    arenaCounts().then(setCounts).catch(() => setCounts({ enabled: true, counts: {} }));
    myDuels(10).then(setDuels).catch((e) => setError(e));
    loadBoss().then(setBoss).catch(() => setBoss([]));
    loadChallenges().then(setChallenges).catch(() => setChallenges([]));
    duelInvites().then(setInvites).catch(() => setInvites([]));
  };
  useEffect(load, []);
  useEffect(() => { setBoard(null); leaderboard(scope, subject || null).then(setBoard).catch(() => setBoard({ rows: [] })); }, [subject, scope]);

  useEffect(() => { if (sub === 'board') featureUsed('compete.board'); }, [sub]);

  const meta = subject ? subjectMeta(subject) : null;
  const waiting = counts?.counts?.[subject]?.waiting || 0;
  const closed = counts?.enabled === false;
  const last = pickDuel || (duels || []).find((d) => d.status === 'finished' && d.opponent && !d.opponent.is_bot);
  const enter = () => go(`arena/live?s=${subject}`);
  const bossWaiting = (boss || []).some((b) => !b.mine?.done);
  const items = [
    { id: 'arena', label: 'Arena', icon: 'swords' },
    { id: 'board', label: 'Leaderboard', icon: 'trophy' },
    { id: 'duels', label: 'Duels', icon: 'zap', count: invites.length || null },
    { id: 'boss', label: 'Boss', icon: 'target', count: bossWaiting ? '!' : null },
  ];
  const shown = wide && sub === 'board' ? 'arena' : sub;
  const boardCard = () => (
        <section class="s-card league-card">
          <div class="league-h">
            <svg class="shield" viewBox="0 0 44 48" aria-hidden="true"><path d="M22 2 40 8v14c0 12-8 20-18 24C12 42 4 34 4 22V8Z" fill="var(--pencil, #FFC93C)" /><path d="M22 12l3 7 7 .6-5.4 4.6 1.7 7L22 27.4 15.7 31.2l1.7-7L12 19.6l7-.6Z" fill="#fff" /></svg>
            <div class="grow"><b>{scope === 'league' ? 'Your group this week' : scope === 'friends' ? 'Friends this week' : 'Your school this week'}</b>
              <small>{meta ? `${meta.short} · ` : ''}{daysToMonday()} {daysToMonday() === 1 ? 'day' : 'days'} left</small></div>
          </div>
          <div class="seg">{[['league', 'My group'], ['friends', 'Friends'], ['school', 'School']].map(([id, l]) => <button class={scope === id ? 'on' : ''} aria-pressed={scope === id} onClick={() => setScope(id)}>{l}</button>)}</div>
          {!board ? <Spinner /> : <Board board={board} onNeedSchool={() => go('me/settings')} />}
          {board?.note && <p class="small muted">{board.note}</p>}
          <p class="small muted">Counts auto-marked and AI-checked marks only. Resets every Monday. Rewards and badges go by rank among real students. Bots are marked.</p>
        </section>
  );
  return (
    <div class={`screen arena-home soc ${wide ? 'two-pane' : ''}`}>
      <div class="pane-main">
      <SubTabs tab="compete" items={wide ? items.filter((i) => i.id !== 'board') : items} value={shown} onChange={setSub} label="Compete" />
      <ErrorBox error={error} onRetry={load} />

      {shown === 'arena' && (
        <>
          <section class="arena-hero">
            <Edge size={64} class="hero-mascot" />
            <span class="live-pill"><i aria-hidden="true" />Live now</span>
            <h2>Arena</h2>
            <p class="hero-sub">10 quick questions, live</p>
            <p class="hero-who" aria-live="polite">{closed ? 'The arena is closed right now.' : waiting > 0 ? `${waiting} ${waiting === 1 ? 'student' : 'students'} waiting in ${meta?.short || 'this subject'}` : 'Be the first in'}</p>
            {meta && <p class="hero-subj"><Icon name="practice" size={16} /> {meta.name} {meta.level === 'O' ? 'O Level' : 'A Level'} <span class="muted-on-dark">· change it at the top</span></p>}
            <Btn class="block btn-chunky" disabled={closed || !subject} onClick={enter}>Enter arena</Btn>
          </section>
          <div class="mode-tiles">
            <button class="mode-tile" onClick={() => setSheet('duel')}><span class="mt-ic blue"><Icon name="friends" /></span>Duel a friend</button>
            <button class="mode-tile" disabled={!last} onClick={() => { setPickDuel(null); setSheet('rematch'); }}><span class="mt-ic amber"><Icon name="review" /></span>Rematch</button>
            <button class="mode-tile" disabled={closed} onClick={() => setSheet('bot')}><span class="mt-ic purple"><Icon name="bot" /></span>Vs a bot</button>
          </div>
        </>
      )}

      {(wide ? false : sub === 'board') && boardCard()}

      {shown === 'duels' && (
        <>
          <Btn class="block" onClick={() => setSheet('duel')}>New duel</Btn>
          {invites.length > 0 && (
            <section class="s-card">
              <h3>Waiting for you</h3>
              {invites.map((v) => (
                <div class="row">
                  <div class="grow"><b>{v.rematch ? `${v.from} wants a rematch` : `${v.from} challenged you`}</b>
                    <small>{subjectMeta(v.subject_code).short} · {v.n} questions{v.max_players > 2 ? ` · ${v.players} of ${v.max_players} players` : ''}</small></div>
                  <Btn kind="secondary" onClick={() => go(`duel/${v.code}`)}>Play</Btn>
                </div>
              ))}
            </section>
          )}
          {duels && duels.length > 0 ? (
            <section class="s-card"><h3>Your duels</h3>{duels.map((d) => <DuelRow d={d} go={go} onRematch={(x) => { setPickDuel(x); setSheet('rematch'); }} />)}</section>
          ) : duels && <p class="muted center">Same questions, any time</p>}
        </>
      )}

      {shown === 'boss' && (
        <>
          <div class="boss-head"><Blot size={64} /><p class="muted">One try · Boss badge · real students only</p></div>
          {boss === null ? <Spinner /> : boss.length ? boss.map((b) => <BossCard b={b} onTry={() => setBossOpen(b.subject_code)} />) : <p class="muted">No boss question this week yet.</p>}
          <BossSheet subject={bossOpen} onClose={() => { setBossOpen(null); loadBoss().then(setBoss).catch(() => {}); }} />
          {challenges && challenges.length > 0 && (
            <section class="s-card"><h3>Challenges</h3>{challenges.map((c) => <ChallengeRow c={c} onClaimed={() => loadChallenges().then(setChallenges)} />)}</section>
          )}
        </>
      )}
      </div>
      {wide && <aside class="pane-side">{boardCard()}</aside>}

      <DuelCreateSheet open={sheet === 'duel'} onClose={() => { setSheet(null); myDuels(10).then(setDuels).catch(() => {}); }} subject={subject} />
      <Sheet open={sheet === 'rematch'} onClose={() => setSheet(null)} title={last ? `Rematch ${last.opponent.name}` : 'Rematch'}>
        {last ? <RematchBox duelId={last.id} onOpen={(id) => { setSheet(null); go(`duelplay/${id}`); }} /> : <p class="muted">Play a match first.</p>}
      </Sheet>
      <Sheet open={sheet === 'bot'} onClose={() => setSheet(null)} title="Play a practice bot">
        <p>Enter the arena and wait 20 seconds. If no student is free, you can play a practice bot.</p>
        <p class="small muted">Bot matches are labelled, unranked and give no rewards.</p>
        <Btn class="block" onClick={() => { setSheet(null); enter(); }}>Enter arena</Btn>
      </Sheet>
    </div>
  );
}
