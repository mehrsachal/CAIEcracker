// The walkthrough's stops. Each gets next(seen): seen = false when the student pressed Not now, so the tip engine knows.
import { useEffect, useRef, useState } from 'preact/hooks';
import { inviteLink, loadMyInvite, subjectMeta } from '../api.js';
import { friendRequest, leaderboard, setFlag, setLook, setSchool, suggestCountry, suggestions, userSearch } from '../api/social.js';
import { tourChest, tourRound, tourRoundDone } from '../api/tips.js';
import { logEvent } from '../api/engine.js';
import { AvatarArt } from '../avatars.jsx';
import { BadgeIcon, Icon } from '../icons-more.jsx';
import { Edge } from '../mascots.jsx';
import { Board } from '../screens/social/Friends.jsx';
import { FlagRow, SchoolPicker } from '../screens/social/pickers.jsx';
import { TABS } from '../shell/Shell.jsx';
import { Btn, Nib, Sheet, Spinner } from '../ui.jsx';
import { Mcq } from './Mcq.jsx';
import { itemsFor } from './stops.js';

const cheer = () => { import('../celebrate.js').then((m) => m.celebrate()).catch(() => {}); };
const touch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
const Main = (p) => <Btn {...p} class={`block tour-main ${p.class || ''}`} />;
// Same size and weight as the main button: saying no costs nothing.
const NotNow = ({ onClick, label = 'Not now' }) => <Btn kind="secondary" class="block" onClick={onClick}>{label}</Btn>;

// ---------- 1 and 2: the first questions ----------
export function FirstQ({ first, stop, titleRef, onDone, onSaved, onLeave }) {
  const [n, setN] = useState(0);
  const [picked, setPicked] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const marks = useRef([]);
  const t0 = useRef(Date.now());
  const started = useRef(new Date().toISOString());
  const [Written, setWritten] = useState(null);
  useEffect(() => { if (first.kind === 'written') import('../screens/Player.jsx').then((m) => setWritten(() => m.Player)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Subjects with no multiple choice (Maths) start with two short written parts in the ordinary quiz screen.
  if (first.kind === 'written') {
    return Written ? <Written cfg={{ mode: 'lesson', subject: first.subject, title: 'First quiz', firstQuiz: true, limit: first.questions.length }} questions={first.questions} me={null} onCredits={() => {}} onExit={onLeave} onFinished={onSaved} /> : <Spinner label="Getting your first question" />;
  }
  const qs = first.questions; const q = qs[n]; const right = picked && picked === q.correct_answer?.option;
  const firstWin = right && !marks.current.slice(0, -1).some((a) => a.marks_awarded > 0);
  function pick(o) {
    const ok = o === q.correct_answer?.option;
    marks.current.push({ past_question_id: q.past_question_id, answer: { option: o }, marks_awarded: ok ? q.marks || 1 : 0, time_ms: Date.now() - t0.current });
    setPicked(o);
    if (ok && marks.current.filter((a) => a.marks_awarded > 0).length === 1) cheer();
  }
  async function go() {
    if (n + 1 < qs.length) { setPicked(null); setN(n + 1); t0.current = Date.now(); titleRef.current?.focus({ preventScroll: true }); document.getElementById('cc-tour')?.scrollTo?.(0, 0); return; }
    setBusy(true); setErr(null);
    try { await onDone(marks.current, started.current); } catch (e) { setErr(e); setBusy(false); }
  }
  return (
    <>
      <h1 ref={titleRef} tabIndex={-1}>{n === 0 ? stop.title : n === 1 ? 'Next one' : 'Last one'}</h1>
      <p class="muted">{n === 0 ? stop.line : `Question ${n + 1} of ${qs.length}`} <span class="kbd">Keys: A to D</span></p>
      <Mcq key={n} q={q} picked={picked} onPick={pick} />
      <div class="tour-foot" aria-live="polite">
        {picked && <p class={`tour-verdict ${right ? 'ok' : ''}`}><Nib size={44} mood={right ? 'celebrate' : 'keepgoing'} />{right ? (firstWin ? 'Your first one right!' : 'Right again!') : `The answer is ${q.correct_answer?.option}. On to the next.`}</p>}
        {err && <p class="form-err small" role="alert">That didn't save. Check your connection and try again.</p>}
        {picked && <Main loading={busy} onClick={go}>{n + 1 < qs.length ? 'Next question' : 'Finish'}</Main>}
      </div>
    </>
  );
}

export function SetDone({ stop, set, next }) {
  const badge = set?.res?.engine?.badges_earned?.[0];
  const streak = Number(set?.res?.profile?.streak || 0);
  const got = (set?.attempts || []).filter((a) => a.marks_awarded > 0).length;
  useEffect(() => { if (badge && got) cheer(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div class="tour-hero">
        {badge ? <span class="tour-medal"><BadgeIcon badge={badge} size={56} /></span> : <Nib size={96} mood="celebrate" />}
        {badge && <b>{badge.name}</b>}
      </div>
      <p>{streak === 1 ? stop.line : 'You finished a set.'}</p>
      {streak > 0 && <p class="tour-flame"><Icon name="flame" size={22} /> <b>{streak} day streak</b></p>}
      <Main onClick={() => next()}>Continue</Main>
    </>
  );
}

// ---------- 3: classmates ----------
function PersonAdd({ p }) {
  const [st, setSt] = useState(null);
  const add = async () => { setSt('busy'); try { const r = await friendRequest(p.username); setSt(r?.relation === 'friend' ? 'Friends' : 'Asked'); } catch (e) { setSt(e.message); } };
  return (
    <div class="tour-row"><AvatarArt k={p.avatar} name={p.name || p.username} size={40} /><b class="grow">{p.name || `@${p.username}`}</b>
      {st && st !== 'busy' ? <span class="small muted" role="status">{st}</span> : <Btn kind="secondary" class="mini" loading={st === 'busy'} aria-label={`Add ${p.name || p.username}`} onClick={add}>Add</Btn>}</div>
  );
}
export function Classmates({ stop, next, profile, under16, cfg, setCfg }) {
  const [open, setOpen] = useState(false);
  const [school, setSchoolRow] = useState(cfg.school ? { name: 'your school' } : null);
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const look = () => suggestions().then((r) => setRows((r?.rows || []).filter((x) => x.reason === 'school' && x.username).slice(0, 5))).catch(() => setRows([]));
  useEffect(() => { if (cfg.school) look(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function pick(s) {
    setOpen(false); setErr(null);
    if (!s) return;
    try { await setSchool(s.id); setCfg({ ...cfg, school: true }); setSchoolRow(s); logEvent('tour_school', 'tour'); look(); } catch (e) { setErr(e); }
  }
  if (school) {
    return (
      <>
        {!rows ? <Spinner /> : rows.length ? <><p>Already here from {school.name}:</p><div class="tour-rows">{rows.map((p) => <PersonAdd p={p} />)}</div></>
          : <><div class="tour-hero"><Icon name="school" size={64} /></div><p>You're the first from {school.name}. Bring someone.</p></>}
        <Main onClick={() => next()}>Continue</Main>
      </>
    );
  }
  return (
    <>
      <p>{stop.line}</p>
      <div class="tour-hero"><Icon name="school" size={64} /></div>
      {under16 && <p class="small muted">Optional. Check with a parent first. Only friends can see your profile.</p>}
      {err && <p class="form-err small" role="alert">{err.message}</p>}
      <Main onClick={() => setOpen(true)}>Find my school</Main>
      <NotNow onClick={() => next(false)} />
      <SchoolPicker open={open} country={profile?.flag_country || suggestCountry()} onClose={() => setOpen(false)} onPick={pick} />
    </>
  );
}

// ---------- 4: invite ----------
// Most students are on a laptop or a shared computer, so copying the link, email and a code to type lead there.
const SAY = "I'm practising past papers on CAIE Cracker. Join me:";
export function Invite({ stop, next, profile, cfg }) {
  const [inv, setInv] = useState(null);
  const [copied, setCopied] = useState(false);
  const [used, setUsed] = useState(false);
  const [sheet, setSheet] = useState(null); // 'qr' | 'find'
  const [note, setNote] = useState(null);
  useEffect(() => { loadMyInvite().then(setInv).catch(() => setInv({})); }, []);
  const link = inv?.code ? inviteLink(inv.code) : null;
  const text = `${SAY} ${link}`;
  const way = (w) => { setUsed(true); logEvent('invite_open', 'tour', { way: w }); };
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); way('copy'); } catch (_) { setNote('Select the link and copy it.'); } };
  const share = async () => { try { await navigator.share({ text: SAY, url: link }); way('share'); } catch (_) { /* closed */ } };
  const phone = touch();
  // WhatsApp's own rules start at 13, so it isn't offered to anyone younger or who didn't say.
  const wa = ['13_15', '16_17', '18_plus'].includes(cfg.age || profile?.age_range);
  const contacts = cfg.contacts && typeof navigator !== 'undefined' && 'contacts' in navigator;
  // The phone shows its own list and gives back only the person picked. The number goes straight into WhatsApp's link
  // and nowhere else: not to our server, not to storage, not to the event log.
  const pickContact = async () => {
    try {
      const [c] = await navigator.contacts.select(['tel'], { multiple: false });
      const raw = String(c?.tel?.[0] || '').replace(/[^\d+]/g, '');
      if (!raw) return;
      const url = raw.startsWith('+') && wa ? `https://wa.me/${raw.slice(1)}?text=${encodeURIComponent(text)}` : `sms:${raw}?body=${encodeURIComponent(text)}`;
      window.open(url, '_blank', 'noopener'); way('contacts');
    } catch (_) { /* closed */ }
  };
  const Whats = wa && <a class="btn btn-secondary" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" onClick={() => way('whatsapp')}><Icon name="chat" size={20} /> WhatsApp</a>;
  if (!inv) return <Spinner />;
  return (
    <>
      <p>{stop.line}</p>
      {link ? (
        <>
          <div class="tour-link"><input readOnly value={link} aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} /></div>
          {phone && navigator.share ? <Main onClick={share}><Icon name="share" size={20} /> Share my link</Main> : <Main onClick={copy}>{copied ? 'Copied' : 'Copy my link'}</Main>}
          {note && <p class="small" role="status">{note}</p>}
          <div class="tour-ways">
            {phone && navigator.share && <Btn kind="secondary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Btn>}
            <a class="btn btn-secondary" href={`mailto:?subject=${encodeURIComponent('Join me on CAIE Cracker')}&body=${encodeURIComponent(text)}`} onClick={() => way('email')}>Email</a>
            {Whats}
            <Btn kind="secondary" onClick={() => { setSheet('qr'); way('qr'); }}>QR code</Btn>
            <Btn kind="secondary" onClick={() => { setSheet('find'); way('username'); }}>Find a username</Btn>
            {contacts && <Btn kind="secondary" onClick={pickContact}>Pick a contact</Btn>}
          </div>
          <p class="tour-code">Or they type this code at sign-up: <b>{inv.code}</b></p>
        </>
      ) : <p class="muted">Your link didn't load. You'll find it in Friends.</p>}
      {used ? <Btn kind="secondary" class="block" onClick={() => next()}>Continue</Btn> : <NotNow onClick={() => next(false)} />}
      <Sheet open={sheet === 'qr'} onClose={() => setSheet(null)} title="Scan to join me">{sheet === 'qr' && <div class="tour-qr"><Qr link={link} avatar={cfg.avatar} name={profile?.username} /></div>}</Sheet>
      <Sheet open={sheet === 'find'} onClose={() => setSheet(null)} title="Find a username"><Find /></Sheet>
    </>
  );
}
function Qr({ link, avatar, name }) {
  const [C, setC] = useState(null);
  useEffect(() => { import('../qr/qr.jsx').then((m) => setC(() => m.QrCode)).catch(() => {}); }, []);
  return <div class="center">{C ? <C text={link} avatar={avatar} name={name || ''} /> : <Spinner />}<p class="small muted">Your friend points their phone camera at it. They ask, you accept.</p></div>;
}
function Find() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  useEffect(() => {
    if (q.trim().length < 3) { setRes(null); return undefined; }
    const t = setTimeout(() => userSearch(q.trim()).then((r) => setRes((r || []).slice(0, 5))).catch(() => setRes([])), 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <>
      <input type="search" placeholder="Username" aria-label="Username" autoCapitalize="none" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      {res && (res.length ? <div class="tour-rows">{res.map((p) => <PersonAdd p={p} />)}</div> : <p class="muted">Nobody by that name, or they've turned search off. Send them your link.</p>)}
    </>
  );
}

// ---------- 5: avatar ----------
const PICKS = [6, 7, 12, 13, 14, 8, 11, 15, 24 - 1, 9, 0, 5]; // a dozen of the free ones; all 30 are in Edit profile
export function Avatar({ stop, next, profile, under16, cfg, setCfg }) {
  const [k, setK] = useState(cfg.avatar ?? PICKS[0]);
  const [flag, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const flagNow = flag || { country: profile?.flag_country || suggestCountry(), hidden: profile?.flag_country ? !!profile.flag_hidden : under16 };
  async function save() {
    setBusy(true); setErr(null);
    try {
      const jobs = [setLook({ avatar: k })];
      if (flagNow.country) jobs.push(setFlag(flagNow.country, !!flagNow.hidden).catch(() => {}));
      await Promise.all(jobs);
      setCfg({ ...cfg, avatar: k, quests: { ...cfg.quests, avatar: true } }); next();
    } catch (e) { setErr(e); setBusy(false); }
  }
  return (
    <>
      <p>{stop.line}</p>
      <div class="tour-avatars" role="radiogroup" aria-label="Avatar">
        {PICKS.map((a) => <button type="button" role="radio" aria-checked={k === a ? 'true' : 'false'} aria-label={`Avatar ${a + 1}`} class={k === a ? 'sel' : ''} onClick={() => setK(a)}><AvatarArt k={a} name={profile?.username || ''} size={56} /></button>)}
      </div>
      <div class="soc"><FlagRow value={flagNow} minor={under16} onChange={setF} /></div>
      {err && <p class="form-err small" role="alert">That didn't save. Try again.</p>}
      <Main disabled={k == null} loading={busy} onClick={save}>Looks good</Main>
      <NotNow onClick={() => next(false)} />
    </>
  );
}

// ---------- 6: practice round ----------
export function Round({ stop, next, cfg, setCfg }) {
  const [r, setR] = useState(null);
  const [n, setN] = useState(-1);
  const [mine, setMine] = useState([]);
  const [out, setOut] = useState(null);
  const [bot, setBot] = useState(false); // the bot has answered this question
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { tourRound().then(setR).catch(setErr); }, []);
  useEffect(() => { // the bot answers in its own time, or as soon as the student has
    if (n < 0 || out) return undefined;
    setBot(false);
    const t = setTimeout(() => setBot(true), r.plan[n].ms);
    return () => clearTimeout(t);
  }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
  if (r && !r.ok) { // no multiple choice in their subjects: say what it is and move on
    return <><p>{stop.line}</p><div class="tour-hero"><Edge size={96} /></div><p class="muted">Your subjects have no quick questions for this yet. Duels and the arena are in Compete.</p><Main onClick={() => { setCfg({ ...cfg, quests: r.quests }); next(); }}>Continue</Main></>;
  }
  if (err) return <><p class="muted">The practice round didn't load. You can play one in Compete.</p><Main onClick={() => next(false)}>Continue</Main></>;
  const tag = <span class="tour-bot"><Icon name="bot" size={22} /> {r?.bot?.name || 'Practice bot'} <i class="tag bot">Bot</i></span>;
  if (out) {
    const win = out.mine > out.theirs; const tie = out.mine === out.theirs;
    return (
      <>
        <div class="tour-hero"><Nib size={96} mood={win ? 'celebrate' : 'happy'} /><b class="tour-score">{out.mine} : {out.theirs}</b></div>
        <p>{win ? 'You beat the practice bot!' : tie ? 'A draw with the practice bot.' : 'The bot took this one. Good warm-up.'}</p>
        <Main onClick={() => next()}>Continue</Main>
      </>
    );
  }
  if (n < 0) {
    return (
      <>
        <p>{stop.line}</p>
        <div class="tour-hero"><Edge size={110} />{r ? tag : null}</div>
        <Main disabled={!r} loading={!r} onClick={() => setN(0)}>Play</Main>
        <NotNow onClick={() => next(false)} />
      </>
    );
  }
  const q = r.questions[n]; const picked = mine[n];
  const score = (list) => list.filter(Boolean).length;
  const botScore = score(r.plan.slice(0, n).map((p) => p.ok)) + ((bot || picked) && r.plan[n].ok ? 1 : 0);
  async function go() {
    if (n < 2) { setN(n + 1); document.getElementById('cc-tour')?.scrollTo?.(0, 0); return; }
    setBusy(true);
    try { const o = await tourRoundDone(mine); setCfg({ ...cfg, quests: o.quests }); setOut(o); if (o.mine > o.theirs) cheer(); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <>
      <div class="tour-vs" aria-live="polite"><b>You {score(mine.map((m, i) => m === r.questions[i].correct_answer?.option))}</b><span class="muted small">Question {n + 1} of 3</span><span>{tag} <b>{botScore}</b></span></div>
      <Mcq key={n} q={q} picked={picked} onPick={(o) => setMine((m) => { const x = [...m]; x[n] = o; return x; })} />
      <div class="tour-foot">
        <p class="small muted">{picked ? `The bot got it ${r.plan[n].ok ? 'right' : 'wrong'}.` : bot ? 'The bot has answered.' : 'The bot is thinking.'}</p>
        {picked && <Main loading={busy} onClick={go}>{n < 2 ? 'Next question' : 'See the score'}</Main>}
      </div>
    </>
  );
}

// ---------- 7: chest ----------
export function Chest({ next, cfg, setCfg }) {
  const q = cfg.quests || {};
  const list = [['Finish your first set', q.set], ['Pick an avatar', q.avatar], ...(q.no_round ? [] : [['Play a practice round', q.round]])];
  const done = list.filter((x) => x[1]).length; const all = done === list.length;
  const [got, setGot] = useState(q.chest ? 0 : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function open() {
    setBusy(true); setErr(null);
    try { const r = await tourChest(); if (r.ok) { setGot(r.credits); if (r.credits) cheer(); } setCfg({ ...cfg, quests: r.quests }); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  // The set's own quest is read from the server when the tour opened, so it is refreshed here before counting.
  useEffect(() => { if (!q.set) import('../api/tips.js').then((m) => m.loadTour()).then((c) => setCfg((o) => ({ ...o, quests: c.quests }))).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <p>{got != null ? (got ? `You earned ${got} credits. They pay for answer checks.` : 'Already opened. New quests come every day.') : all ? 'Your starter quests are done.' : 'Starter quests open this chest. You can finish them any time.'}</p>
      <div class={`tour-hero chest ${got ? 'open' : ''}`}><ChestArt open={got != null} />{got ? <b class="tour-score">+{got}</b> : null}</div>
      <ul class="tour-quests">{list.map(([t, ok]) => <li class={ok ? 'done' : ''}><Icon name={ok ? 'check' : 'target'} size={20} />{t}<span class="sr-only">{ok ? ', done' : ', to do'}</span></li>)}</ul>
      {err && <p class="form-err small" role="alert">The chest didn't open. Try again.</p>}
      {got == null && all ? <Main loading={busy} onClick={open}>Open it</Main> : <Main onClick={() => next(got != null)}>{got != null ? 'Continue' : `${done} of ${list.length} done. Continue`}</Main>}
    </>
  );
}
function ChestArt({ open }) {
  return (
    <svg viewBox="0 0 120 100" width="132" height="110" aria-hidden="true">
      {open && <path d="M60 4l5 14 14-6-7 14 14 5H34l14-5-7-14 14 6Z" fill="#FFC93C" />}
      <path d={open ? 'M18 38 26 16h68l8 22Z' : 'M18 50V38a20 20 0 0 1 20-20h44a20 20 0 0 1 20 20v12Z'} fill="#B4532A" />
      <rect x="18" y="46" width="84" height="42" rx="6" fill="#D4703A" /><rect x="18" y="46" width="84" height="9" fill="#FFC93C" /><rect x="51" y="50" width="18" height="18" rx="4" fill="#FFC93C" stroke="#1B2145" stroke-width="3" />
    </svg>
  );
}

// ---------- 8: weekly group ----------
export function Group({ stop, next, subject }) {
  const [b, setB] = useState(null);
  useEffect(() => { leaderboard('league', subject).then(setB).catch(() => setB({ rows: [] })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = b?.rows || [];
  const me = b?.me || rows.find((r) => r.who?.me);
  const short = b && { ...b, rows: rows.slice(0, 4), me };
  return (
    <>
      <p>{stop.line}</p>
      {!b ? <Spinner /> : rows.length ? <div class="soc tour-board"><div class="s-card"><Board board={short} /></div></div> : <div class="tour-hero"><Icon name="trophy" size={64} /><p class="muted">{subjectMeta(subject).short || 'Your'} group fills up as students practise this week.</p></div>}
      <Main onClick={() => next()}>Continue</Main>
    </>
  );
}

// ---------- 9: where the rest is ----------
// The same five icons as the app's own bar. A phone shows one tab's features at a time, a laptop shows all five.
export function Where({ stop, under16, next, last }) {
  const [at, setAt] = useState(stop.places[0].tab);
  const tabs = stop.places.map((p) => ({ ...p, ...TABS.find((t) => t.id === p.tab) }));
  return (
    <>
      <p>{stop.line}</p>
      <div class="tour-where">{tabs.map((t) => (
        <section class={t.id === at ? 'on' : ''}>
          <button type="button" class="tab" aria-expanded={t.id === at} onClick={() => setAt(t.id)}><Icon name={t.icon} size={28} /><b>{t.label}</b></button>
          <ul>{itemsFor(t, under16).map((x) => <li><Icon name={x.icon} size={22} />{x.name}</li>)}</ul>
        </section>
      ))}</div>
      <Main onClick={() => next()}>{last ? 'Start practising' : 'Next'}</Main>
    </>
  );
}
