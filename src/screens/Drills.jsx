// Practical drills (D1): original diagrams, graded on the phone, counted toward the streak.
// Four formats: name the parts (label), spot the mistakes (mistake), graph and table check (audit), put in order (order).
// Pictures are shown through <img>, which never runs scripts. The server stores only which items were missed.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { subjectMeta } from '../api.js';
import {
  DRILL_FORMATS, choiceOptions, drillItems, gradeChoices, gradeMistakes, gradeOrder, loadDrill, loadDrills, sendDrillAttempt,
  shuffle, spotGeom, spotsFound, svgRatio, svgSrc, svgTextBoxes,
} from '../api/schools.js';
import { Btn, ErrorBox, Nib, Sheet } from '../ui.jsx';
import { usePlaying } from '../playing.js';
import { haptic } from '../motion.js';
import './schools.css';

const param = (k) => (new RegExp(`[?&]${k}=([A-Za-z0-9_-]+)`).exec(window.location.hash) || [])[1] || null;
const FORMAT_MARK = { label: '1 2 3', mistake: '?!', audit: '✓✗', order: '↕' };

// `subject` (from Practice) is the starting filter; a ?subject= in the link wins.
export function Drills({ go, subject: picked = null }) {
  const [id, setId] = useState(() => Number(param('id')) || null);
  const [subject, setSubject] = useState(() => param('subject') || picked || null);
  useEffect(() => { if (picked && !param('subject')) setSubject(picked); }, [picked]);
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const load = async () => { setError(null); try { setList(await loadDrills(null)); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, []);
  if (id) return <DrillPlayer id={id} onExit={(changed) => { setId(null); if (changed) load(); }} />;
  const subjects = [...new Set((list || []).map((d) => d.subject_code))];
  const shown = (list || []).filter((d) => !subject || d.subject_code === subject);
  return (
    <div class="screen sc-screen drills">
      <h2>Practical drills</h2>
      <p class="muted small">Quick 1 minute drills for practical papers. Every diagram is drawn for CAIE Cracker.</p>
      {(subjects.length > 1 || (subject && list && !subjects.includes(subject))) && (
        <div class="chips" role="tablist">
          <button class={`chip ${!subject ? 'on' : ''}`} onClick={() => setSubject(null)}>All</button>
          {subjects.map((c) => <button class={`chip ${subject === c ? 'on' : ''}`} onClick={() => setSubject(c)}>{subjectMeta(c).short || c}</button>)}
        </div>
      )}
      {error && <ErrorBox error={error} onRetry={load} />}
      {!list && !error && <div class="card muted">Loading drills…</div>}
      {list && shown.length === 0 && (
        <section class="card sc-row"><Nib size={56} mood="thinking" /><div class="grow">
          <p>Drills for {subject ? subjectMeta(subject).name : 'your subjects'} come soon. Practise Paper 3 questions in Learn meanwhile.</p>
          <Btn kind="secondary" onClick={() => go('learn')}>Open Learn</Btn>
        </div></section>
      )}
      {shown.length > 0 && (
        <div class="drill-cards">
          {shown.map((d) => (
            <button onClick={() => setId(d.id)} aria-label={`${d.title}, ${DRILL_FORMATS[d.format]?.name}`}>
              <div class="drill-card-pic placeholder" aria-hidden="true">{FORMAT_MARK[d.format]}</div>
              <b class="small">{d.title}</b><br />
              <small class="muted">{subjectMeta(d.subject_code).short} · {DRILL_FORMATS[d.format]?.name}</small><br />
              <small class="muted">{d.tries ? `Best ${d.best} of ${d.items}` : `${d.items} to get`}</small>
            </button>
          ))}
        </div>
      )}
      <Btn kind="ghost" class="block" onClick={() => go('home')}>Back</Btn>
    </div>
  );
}

export function DrillPlayer({ id, onExit }) {
  usePlaying();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [answers, setAnswers] = useState({});
  const [taps, setTaps] = useState([]);
  const [order, setOrder] = useState([]);
  const [picking, setPicking] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(Date.now());
  const picRef = useRef(null);
  const load = async () => {
    setError(null);
    try {
      const x = await loadDrill(id);
      if (!x) throw new Error('This drill is not available.');
      setD(x); setAnswers({}); setTaps([]); setResult(null); started.current = Date.now();
      if (x.format === 'order') {
        const ids = drillItems('order', x.spec).map((s) => s.id);
        let mixed = shuffle(ids);
        for (let i = 0; i < 5 && ids.length > 1 && mixed.every((v, j) => v === ids[j]); i += 1) mixed = shuffle(ids);
        setOrder(mixed);
      }
    } catch (e) { setError(e); }
  };
  useEffect(() => { load(); }, [id]);
  const options = useMemo(() => (d ? choiceOptions(d.format, d.spec) : []), [d]);
  if (error) return <div class="screen sc-screen"><ErrorBox error={error} onRetry={load} /><Btn kind="ghost" class="block" onClick={() => onExit(false)}>Back to drills</Btn></div>;
  if (!d) return <div class="screen sc-screen"><div class="card muted">Loading…</div></div>;
  const items = drillItems(d.format, d.spec);
  const ratio = svgRatio(d.svg); const texts = svgTextBoxes(d.svg);
  const missed = result ? new Set(result.missed) : null;
  const found = d.format === 'mistake' ? new Set(spotsFound(d.spec, taps)) : null;
  const ready = d.format === 'order' ? true : d.format === 'mistake' ? taps.length > 0 : items.every((p) => answers[p.id]);
  const maxTaps = items.length + 3;

  function tapPicture(e) {
    if (d.format !== 'mistake' || result) return;
    const r = picRef.current?.getBoundingClientRect?.();
    if (!r || !r.width || !r.height) return;
    const x = (e.clientX - r.left) / r.width; const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    const near = taps.findIndex((t) => Math.hypot(t.x - x, t.y - y) < 0.04);
    if (near >= 0) setTaps(taps.filter((_, i) => i !== near));      // tap again to take it back
    else if (taps.length < maxTaps) setTaps([...taps, { x, y }]);
  }
  function move(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= order.length || result) return;
    const next = order.slice(); [next[i], next[j]] = [next[j], next[i]]; setOrder(next);
  }
  async function check() {
    const miss = d.format === 'order' ? gradeOrder(d.spec, order) : d.format === 'mistake' ? gradeMistakes(d.spec, taps) : gradeChoices(d.format, d.spec, answers);
    const local = { score: items.length - miss.length, max: items.length, missed: miss };
    setResult(local); setBusy(true); haptic(miss.length ? 'wrong' : 'win');
    try { setResult({ ...local, ...(await sendDrillAttempt(d.id, miss, Date.now() - started.current)) }); } catch (_) { setResult({ ...local, offline: true }); }
    setBusy(false);
  }
  const pinClass = (p) => (result ? (missed.has(p.id) ? 'missed' : 'right') : answers[p.id] ? 'chosen' : '');

  return (
    <div class="screen sc-screen drill-player">
      <button class="link-btn" onClick={() => onExit(!!result)}>‹ Drills</button>
      <h2>{d.title}</h2>
      <p class="small">{d.prompt || DRILL_FORMATS[d.format]?.how}</p>
      {d.svg && (
        <div class="drill-pic" ref={picRef} onClick={tapPicture} style={{ aspectRatio: `1 / ${ratio}` }}>
          <img src={svgSrc(d.svg)} alt={`Diagram: ${d.title}`} draggable={false} />
          {(d.format === 'label' || d.format === 'audit') && items.map((p, i) => {
            // The outline marks the target and stays see-through; the number sits outside it (26 Dec).
            const g = spotGeom(p, d.format, ratio, texts);
            return (
              <>
                <button class={`drill-spot ${pinClass(p)}`} style={{ left: `${g.cx * 100}%`, top: `${(g.cy / ratio) * 100}%`, width: `max(40px, ${g.r * 200}%)` }}
                  aria-label={`${d.format === 'audit' ? 'Spot' : 'Part'} ${i + 1}${answers[p.id] ? `, you picked ${answers[p.id]}` : ''}`}
                  onClick={(e) => { e.stopPropagation(); if (!result) setPicking(p); }} />
                <span class={`drill-badge ${pinClass(p)}`} aria-hidden="true" style={{ left: `${g.badge.x * 100}%`, top: `${(g.badge.y / ratio) * 100}%` }}>{i + 1}</span>
              </>
            );
          })}
          {d.format === 'mistake' && taps.map((t) => <span class="drill-tap" style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }} />)}
          {d.format === 'mistake' && result && items.map((s) => (
            <span class={`drill-ring ${missed.has(s.id) ? 'missed' : ''}`} style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, width: `${(s.r || 0.08) * 200}%`, aspectRatio: '1' }} />
          ))}
        </div>
      )}
      {d.format === 'mistake' && !result && <p class="muted small center">{taps.length} of {items.length} mistakes marked. Tap a mark again to take it back.</p>}
      {d.format === 'order' && (
        <ol class="drill-steps">
          {order.map((sid, i) => {
            const s = items.find((x) => x.id === sid);
            const cls = result ? (missed.has(sid) ? 'missed' : 'right') : '';
            return (
              <li class={cls}>
                <span class="n">{i + 1}</span><span class="grow">{s?.text}</span>
                {!result && <>
                  <button class="mv" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button class="mv" aria-label="Move down" disabled={i === order.length - 1} onClick={() => move(i, 1)}>↓</button>
                </>}
              </li>
            );
          })}
        </ol>
      )}

      {!result && <Btn class="block" disabled={!ready} onClick={check}>Check</Btn>}
      {result && (
        <section class="card">
          <div class="sc-row"><Nib size={56} mood={result.score === result.max ? 'celebrate' : 'keepgoing'} />
            <div class="grow"><b>You got {result.score} of {result.max}</b>
              <p class="small muted">{result.offline ? "We couldn't save this one. Check your connection." : result.streak ? `Counted toward your streak: ${result.streak} day${result.streak === 1 ? '' : 's'}.` : ''}
                {(result.rewards || []).map((r) => ` ${r.credits} credit${r.credits === 1 ? '' : 's'} for your ${r.streak} day streak.`).join('')}</p>
            </div></div>
          {result.missed.length > 0 && (
            <ul class="sc-list">
              {d.format === 'order' ? (
                <li><b>The right order</b><ol class="small">{items.map((s) => <li>{s.text}</li>)}</ol></li>
              ) : items.filter((p) => missed.has(p.id)).map((p) => (
                <li><b>{d.format === 'mistake' ? 'Missed mistake' : `${items.indexOf(p) + 1}. ${p.answer}`}</b>
                  {d.format !== 'mistake' && answers[p.id] && <small class="muted"> (you picked {answers[p.id]})</small>}
                  {p.why && <p class="drill-why">{p.why}</p>}</li>
              ))}
            </ul>
          )}
          {d.format === 'mistake' && result.missed.length < items.length && (
            <ul class="sc-list">{items.filter((s) => found.has(s.id)).map((s) => <li><b>Found</b>{s.why && <p class="drill-why">{s.why}</p>}</li>)}</ul>
          )}
          <div class="sc-grid2">
            <Btn kind="secondary" disabled={busy} onClick={load}>Try again</Btn>
            <Btn disabled={busy} onClick={() => onExit(true)}>Done</Btn>
          </div>
        </section>
      )}
      <Sheet open={!!picking} onClose={() => setPicking(null)} title={picking ? `Part ${items.indexOf(picking) + 1}` : ''}>
        <div class="chips">
          {options.map((o) => (
            <button class={`chip ${picking && answers[picking.id] === o ? 'on' : ''}`} onClick={() => { setAnswers({ ...answers, [picking.id]: o }); setPicking(null); }}>{o}</button>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
