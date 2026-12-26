// Help and support (#/help): help topics that cost nothing to read, one button to ask, and the student's own
// conversations. The first answer comes from an AI and says so; "Send to a person" is always there.
import { lazyScreen } from '../shell/lazy.jsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { askPerson, closeConversation, loadConversation, loadHelp, newId, sendSupport } from '../api/support.js';
import { Btn, ErrorBox, ListRow, Sheet, Skeleton } from '../kit.jsx';
import './support.css';
import { setPitchBlocked } from '../marketing/pitch.js';

const tel = (n) => `tel:${String(n).replace(/[^0-9+]/g, '')}`;
// "2 h ago" for a day, then the date.
const when = (t) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(t)) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
const MAX = 2000;
const WHO = { student: 'You', ai: 'Help assistant (AI)', auto: 'Help assistant (automatic reply)', person: 'CAIE Cracker team' };
const STATE = { ai: 'With the help assistant', waiting: 'With our team', answered: 'Our team replied', closed: 'Closed' };

export function Numbers({ help }) {
  const lines = help?.lines || [];
  return (
    <div class="sup-numbers">
      {lines.map((l) => (
        <a class="sup-number" href={tel(l.number)}><b>{l.number}</b><span>{l.label}{l.note ? ` · ${l.note}` : ''}</span></a>
      ))}
      {!lines.length && <p>Call your local emergency number.</p>}
      <p class="small">More numbers for every country: <a href="https://findahelpline.com" target="_blank" rel="noopener noreferrer">findahelpline.com</a></p>
    </div>
  );
}

const HelpExtras = lazyScreen(() => import('../tips/HelpExtras.jsx'), 'HelpExtras', 'none');

export function Help({ subpage = '', go, uid = null, profile = null, subject = null }) {
  const [first, id] = String(subpage || '').split('/');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = () => { setError(null); loadHelp().then(setData).catch(setError); };
  useEffect(load, [first === 'c' || first === 'new']);
  useEffect(() => { setPitchBlocked(true); return () => setPitchBlocked(false); }, []);
  if (first === 'new' || (first === 'c' && id)) return <Conversation key={id || 'new'} id={first === 'c' ? id : null} articles={data?.articles} go={go} />;
  return <HelpHome data={data} error={error} reload={load} open={first === 't' ? id : null} go={go} showNumbers={first === 'numbers'} extras={uid && profile ? <HelpExtras uid={uid} profile={profile} subject={subject} go={go} /> : null} />;
}

function HelpHome({ data, error, reload, open, go, showNumbers = false, extras = null }) {
  const [numbers, setNumbers] = useState(showNumbers);
  if (error) return <div class="screen support"><h2>Help and support</h2><ErrorBox error={error} onRetry={reload} /></div>;
  if (!data) return <div class="screen support"><h2>Help and support</h2><Skeleton lines={5} button /></div>;
  const topics = [...new Set((data.articles || []).map((a) => a.topic))];
  const art = (data.articles || []).find((a) => a.slug === open);
  return (
    <div class="screen support">
      <h2>Help and support</h2>
      {!data.enabled ? <section class="card"><p>Support isn't open yet. The contact email is on the <a href="#/contact">Contact page</a>.</p></section> : (
        <>
          <section class="card sup-ask">
            <p>Ask anything about using the app. An AI answers first, from our help pages. A person can take over whenever you want.</p>
            <Btn class="block" onClick={() => go('help/new')}>Ask for help</Btn>
          </section>
          {data.conversations.length > 0 && (
            <>
              <h3 class="section-title">Your messages</h3>
              <section class="card list-card list-rows">
                {data.conversations.map((c) => (
                  <ListRow title={c.first || 'Private conversation'} sub={`${STATE[c.status]} · ${when(c.at)}`} onClick={() => go(`help/c/${c.id}`)}
                    trail={c.unread ? <span class="sup-new">New reply</span> : undefined} class={c.unread ? 'sup-unread' : ''} />
                ))}
              </section>
            </>
          )}
          {topics.map((t) => (
            <>
              <h3 class="section-title">{t}</h3>
              <section class="card list-card list-rows">
                {data.articles.filter((a) => a.topic === t).map((a) => <ListRow title={a.title} onClick={() => go(`help/t/${a.slug}`)} />)}
              </section>
            </>
          ))}
        </>
      )}
      {extras}
      <section class="card list-card list-rows sup-urgent">
        <ListRow title="Not safe, or not okay?" sub="Numbers you can call right now" onClick={() => setNumbers(true)} />
      </section>
      <Sheet open={!!art} onClose={() => go('help')} title={art?.title}>
        <p>{art?.body}</p>
        <Btn kind="secondary" class="block" onClick={() => go('help/new')}>Still stuck? Ask for help</Btn>
      </Sheet>
      <Sheet open={numbers} onClose={() => setNumbers(false)} title="Talk to someone now">
        <p>You don't have to handle this alone. These lines are run by people outside CAIE Cracker.</p>
        <Numbers help={data.help} />
      </Sheet>
    </div>
  );
}

function StatusLine({ v }) {
  const t = { ai: 'An AI is answering. It can make mistakes.', waiting: 'With our team. Usually answered within 2 working days, sometimes longer.', answered: 'Our team replied. Write back if you need more.', closed: 'This conversation is closed. Writing again starts a new one.' }[v?.status || 'ai'];
  return <p class="sup-status small" role="status">{v?.safety ? 'Our team will read this, but it may take hours. Please talk to someone now.' : t}</p>;
}

// The numbers open every safety conversation in full. Once they scroll away, one line of them stays in reach.
function SafetyNumbers({ help }) {
  const card = useRef(null); const [away, setAway] = useState(false);
  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => setAway(!e.isIntersecting), { rootMargin: '-120px 0px 0px 0px' });
    io.observe(card.current); return () => io.disconnect();
  }, []);
  return (
    <>
      <section ref={card} class="card sup-safety" aria-label="Numbers you can call now"><b>Talk to someone now</b><Numbers help={help} /></section>
      {away && (
        <div class="sup-bar"><div role="region" aria-label="Talk to someone now"><b>Talk to someone now</b>
          {(help?.lines || []).slice(0, 2).map((l) => <a href={tel(l.number)} aria-label={`Call ${l.number}, ${l.label}`}>{l.number}</a>)}
          <button type="button" onClick={() => card.current?.scrollIntoView({ block: 'center' })}>More</button></div></div>
      )}
    </>
  );
}

function Conversation({ id, articles, go }) {
  const [v, setV] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(null);     // the words on their way
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [art, setArt] = useState(null);
  const cid = useRef(null); const end = useRef(null);
  const load = () => { setError(null); loadConversation(id).then(setV).catch(setError); };
  useEffect(() => { if (id) load(); }, [id]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [v?.messages?.length, sending]);

  async function send(e) {
    e?.preventDefault?.();
    const t = text.trim();
    if (!t || sending) return;
    if (!cid.current) cid.current = newId();      // kept for a retry, so a dropped connection can't send it twice
    setError(null); setSending(t); setText('');
    try {
      const r = await sendSupport({ text: t, conversationId: v?.id || id, clientId: cid.current });
      cid.current = null;
      if (r.action === 'safety_only') setV((o) => ({ ...(o || {}), safety: true, help: r.help, status: 'waiting', messages: [...(o?.messages || []), { author: 'student', body: t, at: new Date().toISOString() }, { author: 'auto', body: r.body, at: new Date().toISOString() }] }));
      else if (r.view) { setV(r.view); if (r.view.id !== id) { try { history.replaceState(history.state, '', `#/help/c/${r.view.id}`); } catch (_) { /* ignore */ } } }
    } catch (x) { setError(x); setText(t); }
    setSending(null);
  }
  const act = async (fn) => { setBusy(true); setError(null); try { setV(await fn(v.id)); } catch (x) { setError(x); } setBusy(false); };

  const msgs = v?.messages || [];
  const last = msgs[msgs.length - 1];
  const offer = !sending && v?.status === 'ai' && last && last.author !== 'student' && !v.safety;
  return (
    <div class="screen support sup-chat">
      <Btn kind="quiet" onClick={() => go('help')}>Back to Help</Btn>
      {v?.safety && <SafetyNumbers help={v.help} />}
      {(v || !id) && <StatusLine v={v} />}
      {id && !v && !error && <Skeleton lines={4} />}
      <div class="sup-thread" role="log" aria-live="polite">
        {!id && !msgs.length && !sending && <p class="sup-msg auto"><small>{WHO.auto}</small>Hi! What do you need help with? I'm an AI, and I answer from the app's help pages.</p>}
        {msgs.map((m) => (
          <div class={`sup-msg ${m.author}`}>
            <small>{WHO[m.author]}{m.at ? ` · ${when(m.at)}` : ''}</small>
            <p>{m.body}</p>
            {m.corrected && <p class="sup-corrected small">Our team corrected this answer below.</p>}
            {m.articles?.length > 0 && <p class="small sup-from">From: {m.articles.map((a, i) => <>{i > 0 && ', '}<button type="button" class="link-btn" onClick={() => setArt((articles || []).find((x) => x.slug === a.slug) || null)}>{a.title}</button></>)}</p>}
          </div>
        ))}
        {sending && <><div class="sup-msg student"><small>You</small><p>{sending}</p></div><p class="muted small sup-wait">Writing…</p></>}
        {offer && (
          <div class="sup-offer">
            <Btn kind="secondary" loading={busy} onClick={() => act(askPerson)}>Send to a person</Btn>
            {last.author === 'ai' && <Btn kind="quiet" disabled={busy} onClick={() => act(closeConversation)}>That solved it</Btn>}
          </div>
        )}
        <div ref={end} />
      </div>
      {error && <p class="form-error" role="alert">{error.message}</p>}
      {error && id && !v && <Btn kind="secondary" onClick={load}>Try again</Btn>}
      <form class="sup-form" onSubmit={send}>
        <textarea aria-label="Your message" rows={3} maxLength={MAX} placeholder="Say what happened" value={text} onInput={(e) => setText(e.target.value)} />
        <Btn type="submit" disabled={!text.trim() || !!sending}>Send</Btn>
      </form>
      {text.length > MAX - 200 && <p class="muted tiny num" role="status">{text.length} of {MAX} characters</p>}
      <p class="muted tiny">Don't send passwords, card numbers or ID numbers. Only you and our team can read this.</p>
      <Sheet open={!!art} onClose={() => setArt(null)} title={art?.title}><p>{art?.body}</p></Sheet>
    </div>
  );
}

