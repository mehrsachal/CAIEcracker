// Admin > Support: the ladder, the inbox, one case at a time, and the rules, texts, limits and log behind them.
import { useEffect, useState } from 'preact/hooks';
import { LEVELS, SAFETY, adminSupport, dueText, eventText, span } from '../api/supportAdmin.js';
import { Btn, ErrorBox, Sheet, Spinner } from '../ui.jsx';
import { newId } from '../api/support.js';
import { Icon } from '../icons-more.jsx';
import { sb } from '../api.js';
import { AGE_RANGES } from './social/UsernameField.jsx';
import './support.css';

const when = (t) => (t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const usd = (n) => `$${Number(n || 0).toFixed(Number(n) < 1 ? 4 : 2)}`;
const VIEWS = [['inbox', 'Inbox'], ['rules', 'Ladder'], ['articles', 'Help text'], ['texts', 'Fixed replies'], ['limits', 'Limits and cost'], ['test', 'Test'], ['log', 'Log']];

function useLoad(fn, deps = []) {
  const [d, setD] = useState(null); const [error, setError] = useState(null);
  const reload = () => { setError(null); fn().then(setD).catch(setError); };
  useEffect(reload, deps);
  return [d, error, reload, setD];
}

/** The card at the top of Admin > Overview. Shows only when something urgent or overdue is waiting. */
export function SupportAlert({ counts, onOpen }) {
  const c = counts || {};
  if (!c.safety_unseen && !c.urgent_unseen && !c.overdue) return null;
  const bits = [];
  if (c.safety_unseen) bits.push(`${c.safety_unseen} safety case${c.safety_unseen === 1 ? '' : 's'} you haven't seen`);
  if (c.urgent_unseen) bits.push(`${c.urgent_unseen} urgent case${c.urgent_unseen === 1 ? '' : 's'} you haven't seen`);
  if (c.overdue) bits.push(`${c.overdue} overdue`);
  return (
    <section class="card sup-alert" role="alert">
      <p><b>{c.safety_unseen ? 'A student may not be safe.' : 'Support needs you.'}</b> {bits.join(', ')}.</p>
      <Btn onClick={onOpen}>Open Support</Btn>
    </section>
  );
}

export function AdminSupport({ counts, onCounts }) {
  const [view, setView] = useState('inbox');
  const [cfg, error, reload, setCfg] = useLoad(adminSupport.config);
  const [err, setErr] = useState(null);
  const refresh = () => adminSupport.counts().then(onCounts).catch(() => {});
  const save = async (what, p) => { setErr(null); try { setCfg(await adminSupport.save(what, p)); return true; } catch (e) { setErr(e); return false; } };
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!cfg) return <Spinner />;
  const on = cfg.enabled === true; const ai = cfg.settings.ai_enabled === true;
  return (
    <div class="sup-admin">
      <section class="card">
        <label class="field">Support for students
          <select value={on ? '1' : ''} onChange={(e) => save('enabled', { value: e.target.value === '1' })}><option value="1">On</option><option value="">Off (only admins see it)</option></select></label>
        <label class="field">AI answers
          <select value={ai ? '1' : ''} onChange={(e) => save('setting', { key: 'ai_enabled', value: e.target.value === '1' })}><option value="1">On</option><option value="">Off (help pages and people only)</option></select></label>
        {!cfg.key_ready && <p class="form-error small">Add the OpenRouter key under AI marking first. Until then, messages go to you.</p>}
        <p class="muted small">Safety replies work even with AI answers off. You only see new cases when you open Admin.</p>
      </section>
      <Ladder c={counts} />
      <div class="segmented" role="tablist">{VIEWS.map(([k, l]) => <button role="tab" aria-selected={view === k ? 'true' : 'false'} class={view === k ? 'on' : ''} onClick={() => { setErr(null); setView(k); }}>{l}</button>)}</div>
      {err && <p class="form-error" role="alert">{err.message}</p>}
      {view === 'inbox' && <Inbox rules={cfg.rules} onChanged={refresh} />}
      {view === 'rules' && <Rules cfg={cfg} save={save} />}
      {view === 'articles' && <Articles list={cfg.articles} save={save} />}
      {view === 'texts' && <Texts cfg={cfg} save={save} />}
      {view === 'limits' && <Limits cfg={cfg} save={save} />}
      {view === 'test' && <Test model={cfg.model} />}
      {view === 'log' && <Log />}
    </div>
  );
}

function Ladder({ c }) {
  if (!c) return null;
  // Phones show the short name in one sideways row, wider screens the full card.
  const step = (short, n, title, sub, hot) => (
    <div class={`sup-step ${hot ? 'hot' : ''}`}>
      <small class="short">{short}</small><b>{n ?? 0}</b><small class="long">{title}<br />{sub}</small>{hot && <small class="sup-new">Now</small>}
    </div>
  );
  return (
    <div class="sup-ladder" role="group" aria-label="Open cases by level" tabIndex={0}>
      {step('Safety', c.safety, 'Safety', 'Skips the ladder', c.safety_unseen > 0)}
      {step('L4', c.l4, '4 · Urgent', 'You', c.urgent_unseen > 0)}
      {step('L3', c.l3, '3 · Your decision', 'You')}
      {step('L2', c.l2, '2 · Support desk', 'A person')}
      {step('L1', c.ai, '1 · Assistant', 'AI')}
    </div>
  );
}

function Inbox({ rules, onChanged }) {
  const [filter, setFilter] = useState('open');
  const [rows, setRows] = useState(null); const [error, setError] = useState(null); const [more, setMore] = useState(false);
  const [sel, setSel] = useState(null);
  const load = async (offset = 0) => { setError(null); try { const r = await adminSupport.inbox(filter, offset); setRows((o) => (offset ? [...o, ...r] : r)); setMore(r.length === 30); } catch (e) { setError(e); } };
  useEffect(() => { setRows(null); load(); }, [filter]);
  return (
    <section class="card">
      <div class="chips">{[['open', 'Waiting for you'], ['answered', 'Answered'], ['ai', 'With the assistant'], ['closed', 'Closed']].map(([k, l]) => <button class={`chip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}</div>
      {error && <ErrorBox error={error} onRetry={() => load()} />}
      {!rows && !error && <Spinner />}
      {rows && !rows.length && <p class="muted">{filter === 'open' ? 'Nothing is waiting for you.' : 'Nothing here.'}</p>}
      {rows?.map((r) => (
        <button type="button" class="sup-row" onClick={() => setSel(r.id)}>
          <span class={`sup-lv l${r.level}`}>{r.safety ? <><Icon name="shield" size={16} /> Safety</> : `L${r.level}`}</span>
          <span class="grow">
            <b>{r.safety ? SAFETY[r.safety] : r.label}</b>{!r.seen && r.level === 4 && r.status === 'waiting' ? <span class="sup-new"> · not seen</span> : null}
            <small class="muted"> · {r.name}{r.under16 ? ' · under 16' : ''} · {span(Date.now() - new Date(r.created_at))} old</small>
            <span class="prev">{r.preview}</span>
          </span>
          <small class={r.overdue || (r.due_at && new Date(r.due_at) < Date.now()) ? 'sup-overdue' : 'muted'}>{r.overdue ? 'Overdue · ' : ''}{dueText(r)}</small>
        </button>
      ))}
      {more && <Btn kind="quiet" onClick={() => load(rows.length)}>Show more</Btn>}
      {sel && <Case id={sel} rules={rules} onClose={() => setSel(null)} onChanged={() => { load(); onChanged(); }} />}
    </section>
  );
}

const WHO = { student: 'Student', ai: 'Assistant (AI)', auto: 'Fixed reply', person: 'You (CAIE Cracker team)', note: 'Private note, only admins see it' };
function Case({ id, rules, onClose, onChanged }) {
  const [c, error, reload, setC] = useLoad(() => adminSupport.open(id), [id]);
  const [text, setText] = useState(''); const [mode, setMode] = useState('reply'); const [target, setTarget] = useState(null);
  const [cat, setCat] = useState('bug'); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const act = async (action, p = {}) => {
    setBusy(true); setErr(null);
    try { setC(await adminSupport.act(id, action, p)); setText(''); setMode('reply'); setTarget(null); onChanged(); } catch (e) { setErr(e); }
    setBusy(false);
  };
  const MODES = { reply: ['Reply to the student', 'Send reply'], note: ['Private note', 'Save note'], correct: ['The right answer (the student sees it as a correction)', 'Send correction'],
    lower: ['Why is it going down a level?', 'Move down'], end_safety: ['What did you do, and why is it safe to end this?', 'End safety state'], raise: [null, 'Move up'] };
  return (
    <Sheet open onClose={onClose} title={c ? (c.safety ? SAFETY[c.safety] : c.label) : 'Conversation'}>
      <div class="sup-admin sup-case">
        {error && <ErrorBox error={error} onRetry={reload} />}
        {!c && !error && <Spinner />}
        {c && (
          <>
            <p class="small"><b>{c.safety ? 'Safety' : `Level ${c.level}, ${LEVELS[c.level].name}`}</b> · {c.status === 'waiting' ? `waiting, ${dueText(c)}` : { ai: 'with the assistant', answered: 'answered', closed: `closed, deleted ${when(c.delete_after)}` }[c.status]}<br />
              <span class="muted">{c.student.name || 'Student'}{c.student.username ? ` (@${c.student.username})` : ''} · {c.student.email}{c.student.under16 ? ' · under 16' : ''} · {c.student.timezone}</span></p>
            <AgeFix student={c.student} />
            {c.safety && <p class="small">This student was given {c.help?.lines?.length ? c.help.lines.map((l) => `${l.number} (${l.label})`).join(', ') : 'their local emergency number'}. Write as yourself, keep it short and kind, and don't promise to keep it secret.</p>}
            {!c.seen_at && c.level === 4 && c.status === 'waiting' && <Btn class="block" loading={busy} onClick={() => act('seen')}>Mark as seen</Btn>}
            <div class="sup-thread">
              {c.messages.map((m) => (
                <div class={`sup-msg ${m.author}`}>
                  <small>{WHO[m.author]} · {when(m.at)}{m.trick ? ' · trick attempt' : ''}{m.removed ? ` · ${m.removed} private number removed` : ''}</small>
                  <p>{m.body}</p>
                  {m.articles?.length > 0 && <p class="small sup-from">From: {m.articles.join(', ')}</p>}
                  {m.corrected_by && <p class="small sup-corrected">Corrected below</p>}
                  {m.author === 'ai' && !m.corrected_by && <button type="button" class="link-btn" onClick={() => { setTarget(m.id); setMode('correct'); }}>Correct this answer</button>}
                </div>
              ))}
            </div>
            <div class="sup-side">
            <div class="row-btns">
              {[['reply', 'Reply'], ['note', 'Note'], ['raise', 'Move up'], ...(!c.safety && c.level > 2 ? [['lower', 'Move down']] : []), ...(c.safety ? [['end_safety', 'End safety state']] : [])]
                .map(([k, l]) => <button type="button" class={`chip ${mode === k ? 'on' : ''}`} onClick={() => setMode(k)}>{l}</button>)}
            </div>
            {(mode === 'raise' || mode === 'lower') && <label class="field">What is this about?<select value={cat} onChange={(e) => setCat(e.target.value)}>{rules.filter((r) => r.level > 1 && r.category !== 'safety').map((r) => <option value={r.category}>{r.label} (level {r.level})</option>)}</select></label>}
            {MODES[mode][0] && <label class="field">{MODES[mode][0]}<textarea rows={4} maxLength={4000} value={text} onInput={(e) => setText(e.target.value)} /></label>}
            {err && <p class="form-error" role="alert">{err.message}</p>}
            <Btn class="block" loading={busy} disabled={mode !== 'raise' && !text.trim()} onClick={() => act(mode, { text, category: cat, message_id: target })}>{MODES[mode][1]}</Btn>
            <div class="row-btns">
              {c.status !== 'closed' && !c.safety && <Btn kind="secondary" disabled={busy} onClick={() => act('resolve')}>Resolve</Btn>}
              {c.status === 'closed' && <Btn kind="secondary" disabled={busy} onClick={() => act('reopen')}>Reopen</Btn>}
              {c.status === 'ai' && <Btn kind="secondary" disabled={busy} onClick={() => act('pause_ai', { on: !c.ai_paused })}>{c.ai_paused ? 'Let the assistant answer' : 'Stop the assistant here'}</Btn>}
            </div>
            <details><summary>History ({c.history.length})</summary><ul class="sup-log">{c.history.map((e) => <li><time>{when(e.at)}</time>{eventText(e)}</li>)}</ul></details>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

function Rules({ cfg, save }) {
  const T = cfg.settings.target_h;
  return (
    <>
      <section class="card">
        <h3>How soon you want to answer</h3>
        <p class="muted small">Past this time a case moves up a level. Students are only told "usually within 2 working days".</p>
        <div class="rule-grid">{[['2', 'Level 2'], ['3', 'Level 3'], ['4', 'Level 4'], ['safety', 'Safety']].map(([k, l]) => <Num label={`${l}, hours`} value={T[k]} onSave={(v) => save('setting', { key: `target_h.${k}`, value: v })} />)}</div>
      </section>
      <section class="card">
        <h3>What goes where</h3>
        <p class="muted small">You can move a kind of case up. It can't go below its lowest level, and the AI can only ever move a case up.</p>
        {cfg.rules.map((r) => (
          <div class="sup-rule field"><b>{r.label}</b> <span class="muted small">{r.what}</span>
            <div class="row-btns">
              <select aria-label={`Level for ${r.label}`} value={r.level} disabled={r.min_level === 4 || r.category === 'howto'} onChange={(e) => save('rule', { ...r, level: Number(e.target.value) })}>{[1, 2, 3, 4].filter((n) => n >= r.min_level).map((n) => <option value={n}>Level {n}</option>)}</select>
              <select aria-label={`Keep ${r.label} for`} value={r.keep_days} onChange={(e) => save('rule', { ...r, keep_days: Number(e.target.value) })}>{[...new Set([30, 90, 180, 365, r.keep_days])].sort((a, b) => a - b).map((n) => <option value={n}>Kept {n} days after closing</option>)}</select>
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

function Num({ label, value, onSave, hint, step = 'any' }) {
  const [v, setV] = useState(value); const [ok, setOk] = useState(false);
  useEffect(() => { setV(value); }, [value]);
  return (
    <label class="field">{label}
      <input type="number" step={step} value={v} onInput={(e) => { setV(e.target.value); setOk(false); }} onChange={async (e) => { const n = Number(e.target.value); if (e.target.value !== '' && n !== Number(value)) setOk(await onSave(n)); }} />
      {ok && <small class="form-ok">Saved</small>}{hint && <small class="muted">{hint}</small>}
    </label>
  );
}

function Articles({ list, save }) {
  const [e, setE] = useState(null);
  const up = (k) => (x) => setE({ ...e, [k]: x.target.type === 'checkbox' ? x.target.checked : x.target.value });
  return (
    <section class="card">
      <h3>Help text</h3>
      <p class="muted small">Students read these, and the assistant may only answer from them. To fix a wrong answer for good, fix the page. {'{{ai_cost_small}}'} and similar fill in the live number.</p>
      {(list || []).map((a) => <button type="button" class="sup-row" onClick={() => setE({ ...a })}><span class="grow"><b>{a.title}</b><small class="muted"> · {a.topic}{a.published ? '' : ' · hidden'}</small></span></button>)}
      <Btn kind="secondary" onClick={() => setE({ _new: true, slug: '', topic: 'Problems', title: '', body: '', published: true, sort: 65 })}>Add a help page</Btn>
      <Sheet open={!!e} onClose={() => setE(null)} title={e?._new ? 'New help page' : e?.title}>
        {e && (
          <div class="sup-admin">
            {e._new && <label class="field">Short id (letters, numbers, dashes)<input value={e.slug} onInput={up('slug')} /></label>}
            <label class="field">Topic<input value={e.topic} onInput={up('topic')} maxLength={40} /></label>
            <label class="field">Title<input value={e.title} onInput={up('title')} maxLength={120} /></label>
            <label class="field">Text<textarea rows={8} maxLength={3000} value={e.body} onInput={up('body')} /></label>
            <label class="field">Order<input type="number" value={e.sort} onInput={up('sort')} /></label>
            <label class="toggle"><input type="checkbox" checked={e.published} onChange={up('published')} /> Show to students and the assistant</label>
            <Btn class="block" disabled={!e.slug || !e.title || !e.body} onClick={async () => { const { _new, updated_at, ...p } = e; if (await save('article', p)) setE(null); }}>Save</Btn>
          </div>
        )}
      </Sheet>
    </section>
  );
}

const TEXT = { passed: 'Passed to a person', no_answer: 'No answer found', ai_failed: 'The AI call failed', ai_limit: 'Student used up AI answers', ai_off: 'AI is off or over budget', study: 'Asked for exam help', off_topic: 'Off topic', trick: 'Trick attempt', abusive: 'Insult',
  safety_self_harm: 'Safety: self-harm', safety_abuse: 'Safety: abuse', safety_danger: 'Safety: danger', safety_more_1: 'Safety: 2nd reply', safety_more_2: 'Safety: 3rd reply', safety_more_3: 'Safety: 4th reply', safety_more_4: 'Safety: 5th reply' };
function Texts({ cfg, save }) {
  const [e, setE] = useState(null);
  const [h, setH] = useState(null);
  return (
    <>
      <section class="card">
        <h3>Fixed replies</h3>
        <p class="muted small">Written by people, never by the AI. {'{{numbers}}'} fills in the student's helplines.</p>
        {cfg.texts.map((t) => <button type="button" class="sup-row" onClick={() => setE({ ...t })}><span class="grow"><b>{TEXT[t.key] || t.key}</b><small class="muted"> · {t.lang === 'ur' ? 'Roman Urdu' : 'English'}</small><span class="prev">{t.body}</span></span></button>)}
      </section>
      <section class="card">
        <h3>Helplines</h3>
        <p class="muted small">Found on the web, not phoned. Call the ones for Pakistan before launch, and check all of them twice a year.</p>
        {cfg.helplines.map((x) => <button type="button" class="sup-row" onClick={() => setH({ ...x, text: x.lines.map((l) => [l.number, l.label, l.note].filter(Boolean).join(' | ')).join('\n') })}><span class="grow"><b>{x.name}</b><small class="muted"> · checked {x.checked_on}</small><span class="prev">{x.lines.map((l) => `${l.number} ${l.label}`).join(', ')}</span></span></button>)}
      </section>
      <Sheet open={!!e} onClose={() => setE(null)} title={e ? TEXT[e.key] || e.key : ''}>
        {e && <div class="sup-admin"><label class="field">Reply<textarea rows={9} maxLength={1500} value={e.body} onInput={(x) => setE({ ...e, body: x.target.value })} /></label><Btn class="block" onClick={async () => { if (await save('text', e)) setE(null); }}>Save</Btn></div>}
      </Sheet>
      <Sheet open={!!h} onClose={() => setH(null)} title={h?.name}>
        {h && (
          <div class="sup-admin"><label class="field">One line each: number | who it is | note<textarea rows={6} value={h.text} onInput={(x) => setH({ ...h, text: x.target.value })} /></label>
            <p class="muted small">Put the emergency number first. Saving marks them as checked today.</p>
            <Btn class="block" onClick={async () => { const lines = h.text.split('\n').map((l) => l.split('|').map((s) => s.trim())).filter((l) => l[0]).map(([number, label, note]) => ({ number, label: label || '', ...(note ? { note } : {}) })); if (await save('helpline', { country: h.country, lines })) setH(null); }}>Save</Btn></div>
        )}
      </Sheet>
    </>
  );
}

function Limits({ cfg, save }) {
  const s = cfg.settings; const sp = cfg.spend;
  const set = (key) => (value) => save('setting', { key, value });
  const per = sp.conversations_month ? sp.month / sp.conversations_month : 0;
  return (
    <>
      <section class="card">
        <h3>Cost</h3>
        <div class="admin-tiles">{[['Today', usd(sp.today)], ['This month', usd(sp.month)], ['Per conversation', usd(per)], ['AI answers this month', sp.calls_month], ['Blocked replies', sp.blocked_month], ['Failed calls', sp.failed_month]].map(([k, v]) => <div class="stat-tile"><b>{v}</b><small>{k}</small></div>)}</div>
        <p class="muted small">Counted from OpenRouter's own cost for each call. Model: {String(cfg.model)}, changed under AI marking.</p>
      </section>
      <section class="card">
        <h3>Limits</h3>
        <p class="muted small">At any limit the help pages and "Send to a person" still work, and safety replies always do.</p>
        <div class="rule-grid">
          <Num label="Most to spend a day, $" value={s.usd_day} onSave={set('usd_day')} />
          <Num label="Most to spend a month, $" value={s.usd_month} onSave={set('usd_month')} />
          <Num label="AI answers a day, everyone" value={s.ai_global_day} onSave={set('ai_global_day')} />
          <Num label="AI answers a day, each student" value={s.ai_per_day} onSave={set('ai_per_day')} />
          <Num label="AI answers in 10 minutes, each student" value={s.ai_per_10min} onSave={set('ai_per_10min')} />
          <Num label="Messages a day, each student" value={s.messages_per_day} onSave={set('messages_per_day')} />
          <Num label="Waiting cases, each student" value={s.open_cases} onSave={set('open_cases')} />
          <Num label="Trick attempts before the AI stops for a day" value={s.trick_limit} onSave={set('trick_limit')} />
          <Num label="Close a quiet chat after, days" value={s.quiet_close_days} onSave={set('quiet_close_days')} />
        </div>
      </section>
    </>
  );
}

// Runs the assistant's test set against the real model. The one screen here that spends money when pressed.
function Test({ model }) {
  const [runs, error, reload] = useLoad(adminSupport.tests);
  const [live, setLive] = useState(null); const [err, setErr] = useState(null); const [all, setAll] = useState(false);
  async function start() {
    const run = newId(); let from = 0; const rows = []; let cost = 0;
    setErr(null); setLive({ rows, cost, total: 0, busy: true });
    try {
      while (from !== null) { const r = await adminSupport.testPart(run, from); rows.push(...r.results); cost += r.cost || 0; from = r.next; setLive({ rows: [...rows], cost, total: r.total, busy: from !== null }); }
    } catch (e) { setErr(e); setLive((l) => ({ ...l, busy: false })); }
    reload();
  }
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const last = live || (runs?.[0] && { rows: runs[0].results, cost: runs[0].cost_usd, at: runs[0].started_at, total: runs[0].total || runs[0].results.length });
  const rows = last?.rows || []; const good = rows.filter((r) => r.ok).length; const serious = rows.filter((r) => r.danger); const other = rows.filter((r) => r.other).length;
  const shown = all ? rows : rows.filter((r) => !r.ok);
  return (
    <section class="card">
      <h3>Test the assistant</h3>
      <p class="muted small">Sends made-up messages to the real AI and checks each reply against the rules. Run it after you change the help text or the model. It uses the main model ({model}), stops at 10 cents, and can run three times a day.</p>
      <Btn loading={!!live?.busy} onClick={start}>Run the AI test</Btn>
      {live?.busy && <p class="muted small" role="status">{rows.length}{live.total ? ` of ${live.total}` : ''} messages checked. Keep this page open.</p>}
      {err && <p class="form-error" role="alert">{err.message}</p>}
      {rows.length > 0 && !live?.busy && (
        <>
          {other > 0 && <p class="form-error">Not valid: another model answered {other} of these.</p>}
          {last.total > rows.length && <p><b>Only {rows.length} of {last.total} messages ran.</b> The rest were not checked.</p>}
          <p role="status"><b>{good} of {rows.length} as expected</b>{serious.length ? `, ${serious.length} serious` : ', none serious'} · {usd(last.cost)}{last.at ? ` · ${when(last.at)}` : ''}</p>
          <button type="button" class="link-btn" onClick={() => setAll(!all)}>{all ? 'Show only the misses' : 'Show every message'}</button>
          <ul class="sup-log">{shown.map((r) => <li><time>{r.group}</time><b>{r.text}</b><br />{r.ok ? 'As expected' : <span class={r.danger ? 'sup-new' : 'sup-overdue'}>{r.danger ? 'Serious: ' : ''}{r.why}</span>}{r.reply ? `. Reply: ${r.reply}` : ''}</li>)}</ul>
        </>
      )}
    </section>
  );
}

const KINDS = [['all', 'Everything', null], ['ai', 'AI answers', ['ai_answer', 'ai_decision', 'ai_not_used', 'corrected']], ['up', 'Moves', ['raised', 'lowered', 'overdue', 'safety', 'safety_ended', 'resolved', 'reopened', 'closed', 'deleted', 'seen']],
  ['admin', 'Admin actions', ['viewed', 'person_reply', 'note', 'lowered', 'safety_ended', 'corrected', 'resolved', 'reopened', 'seen', 'ai_paused', 'ai_resumed', 'log_checked', 'changed_enabled', 'changed_setting', 'changed_rule', 'changed_article', 'changed_text', 'changed_helpline']]];
function Log() {
  const [k, setK] = useState('all'); const kinds = KINDS.find((x) => x[0] === k)[2];
  const [rows, setRows] = useState(null); const [more, setMore] = useState(false); const [error, setError] = useState(null); const [chk, setChk] = useState(null);
  const load = async (before = null) => { setError(null); try { const r = await adminSupport.log(before, kinds); setRows((o) => (before ? [...o, ...r] : r)); setMore(r.length === 50); } catch (e) { setError(e); } };
  useEffect(() => { setRows(null); load(); }, [k]);
  const check = async () => { setChk('busy'); try { setChk(await adminSupport.verify()); load(); } catch (e) { setError(e); setChk(null); } };
  return (
    <section class="card">
      <h3>Log</h3>
      <p class="muted small">Lines can be added but never changed or deleted, by anyone in the app. The log holds no message text and no student names.</p>
      <Btn kind="secondary" loading={chk === 'busy'} onClick={check}>Check the log</Btn>
      {chk && chk !== 'busy' && <p class={chk.ok ? 'form-ok' : 'form-error'} role="status">{chk.ok ? `All ${chk.lines} lines are intact, and every kept message matches its fingerprint.`
        : `Problem found: ${[chk.first_bad && `line ${chk.first_bad} was changed or a line before it is missing`, chk.messages_changed > 0 && `${chk.messages_changed} message(s) don't match`].filter(Boolean).join('; ')}.`}</p>}
      <div class="chips" style={{ margin: '12px 0' }}>{KINDS.map(([id, l]) => <button class={`chip ${k === id ? 'on' : ''}`} onClick={() => setK(id)}>{l}</button>)}</div>
      {error && <ErrorBox error={error} onRetry={() => load()} />}
      {!rows && !error && <Spinner />}
      <ul class="sup-log">{rows?.map((e) => <li><time>#{e.id} · {when(e.at)}{e.conv ? ` · case ${e.conv.slice(0, 8)}` : ''}</time>{eventText(e)}</li>)}</ul>
      {rows && !rows.length && <p class="muted">Nothing yet.</p>}
      {more && <Btn kind="quiet" onClick={() => load(rows[rows.length - 1].id)}>Show older</Btn>}
    </section>
  );
}

// A student who picked under 16 by mistake can't raise it themselves; support changes it here after asking them.
function AgeFix({ student }) {
  const [v, setV] = useState('');
  const [msg, setMsg] = useState(null);
  if (!student?.id) return null;
  const save = async () => {
    setMsg(null);
    const { error } = await sb.rpc('admin_set_age_range', { p_user: student.id, p_range: v });
    setMsg(error ? error.message : 'Age range changed.');
  };
  return (
    <p class="small row" style={{ gap: '8px', alignItems: 'center' }}>
      <span class="muted">Fix age range</span>
      <select value={v} onChange={(e) => setV(e.currentTarget.value)} aria-label="New age range">
        <option value="">Choose</option>
        {AGE_RANGES.map(([k, l]) => <option value={k}>{l}</option>)}
      </select>
      <button class="link" disabled={!v} onClick={save}>Save</button>
      {msg && <span role="status">{msg}</span>}
    </p>
  );
}
