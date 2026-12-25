// School page that doubles as the club (spec 06). Outsiders see the header, totals and rankings only.
import { useEffect, useState } from 'preact/hooks';
import { subjectMeta } from '../../api.js';
import { countryName, dropCache, schoolLink, schoolPage, setSchool } from '../../api/social.js';
import { Btn, ErrorBox } from '../../ui.jsx';
import { Avatar, Flag, Name, ReportSheet, Skeleton, minutesLabel, shareLink, timeAgo } from './common.jsx';
import { Board } from './Friends.jsx';
import { feedLine } from './feedline.js';
import { SchoolPicker } from './pickers.jsx';

const initials = (n) => String(n || '').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(the|of|and|school|college|system)$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'S';

export function SchoolPage({ id, go }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(null);
  const [rep, setRep] = useState(false);
  const [pick, setPick] = useState(false);
  const load = () => { setErr(null); schoolPage(id).then((r) => { if (r?.moved_to) { go && go(`school/${r.moved_to}`); return; } setS(r); }).catch(setErr); };
  useEffect(load, [id]);
  async function join() { try { await setSchool(Number(id)); dropCache('school:'); load(); } catch (e) { setErr(e); } }
  if (err && !s) return <div class="screen soc"><ErrorBox error={err} onRetry={load} /></div>;
  if (!s) return <div class="screen soc"><Skeleton rows={4} /></div>;
  if (s.removed) {
    return (
      <div class="screen soc"><div class="s-card center"><p>This school page was removed. Pick your school again.</p><Btn onClick={() => setPick(true)}>Search schools</Btn></div>
        <SchoolPicker open={pick} onClose={() => setPick(false)} onPick={async (x) => { setPick(false); if (x) { await setSchool(x.id); go && go(`school/${x.id}`); } }} /></div>
    );
  }
  return (
    <div class="screen soc school-page">
      <div class="school-band">
        <div class="crest" aria-hidden="true">{initials(s.name)}</div>
        <h2 style={{ margin: 0 }}>{s.name}</h2>
        <p class="muted" style={{ margin: '4px 0' }}>{[s.city, countryName(s.country)].filter(Boolean).join(' · ')} <Flag cc={s.country} /></p>
        {s.band && <span class="tag">{s.band} students</span>}
      </div>
      <div class="s-card">
        {s.member ? <><span class="tag">Your school</span> <Btn kind="secondary" onClick={() => shareLink(schoolLink(s.id), `Join ${s.name} on CAIE Cracker`)}>Invite classmates</Btn></>
          : <Btn class="block" onClick={join}>Set as my school</Btn>}
        {err && <p class="form-err">{err.message}</p>}
      </div>
      {!s.has_students && <div class="s-card"><p>No one from this school is practising yet. Be the first.</p></div>}
      {s.has_students && !s.unlocked && (
        <div class="s-card"><p>{s.unlock_at} students practising this week unlock the school's weekly stats.</p>
          <div class="dots" aria-label={`${s.active_this_week} of ${s.unlock_at}`}>{Array.from({ length: s.unlock_at }, (_, i) => <i class={i < s.active_this_week ? 'on' : ''} />)}</div></div>
      )}
      {s.unlocked && s.week && (
        <div class="s-card"><h3>This week</h3><div class="stats">
          <div class="stat"><b>{s.week.papers}</b><small>papers solved</small></div>
          <div class="stat"><b>{s.week.questions}</b><small>questions</small></div>
          <div class="stat"><b>{minutesLabel(s.week.study_minutes)}</b><small>studied</small></div>
        </div></div>
      )}
      {s.unlocked && s.ranks?.length > 0 && (
        <div class="s-card"><h3>In {countryName(s.country)} this week</h3>
          {s.ranks.map((r) => <div class="row"><span class="rank">#{r.rank}</span><div class="grow"><b>{subjectMeta(r.subject).name}</b><small>of {r.of} schools</small></div></div>)}
        </div>
      )}
      <div class="s-card"><h3>School board</h3>
        {s.member && s.board ? <Board board={s.board} /> : <p class="muted">Members see the school board.</p>}
        {s.member && <p class="small muted">Counts auto-marked and AI-checked marks only.</p>}
      </div>
      {s.member && s.wins?.length > 0 && (
        <div class="s-card"><h3>Recent wins</h3>
          {s.wins.map((it) => <div class="row"><Avatar who={it.who} /><div class="grow"><b><Name who={it.who} /></b><small>{feedLine(it)} · {timeAgo(it.at)}</small></div></div>)}
        </div>
      )}
      <p class="center small"><button class="link-btn" onClick={() => setRep(true)}>Something wrong with this school's name? Report it.</button></p>
      <ReportSheet open={rep} target={{ school: s.id }} context="school" onClose={() => setRep(false)} />
    </div>
  );
}
