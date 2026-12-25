// "Explain like I'm exhausted" (B11) and "Ask about this question" (G11). Lazy-loaded; shown only after a
// part is checked or in review, never while a question is being answered. Answers are cached per question and
// language on the server, so a cached answer is free and arrives at once.
import { useState } from 'preact/hooks';
import { aiHelp } from '../api.js';
import { Btn, Md, Sheet } from '../ui.jsx';

const PRESETS = [
  ['ask_what', 'What is it asking?'],
  ['ask_start', 'How do I start?'],
  ['ask_why', 'Why is this the answer?'],
  ['ask_mistake', 'Common mistakes'],
];

export function HelpSheet({ open, onClose, q, settings = {}, onCredits, startKind = 'explain' }) {
  const [lang, setLang] = useState(() => { try { return localStorage.getItem('cc.helpLang') || 'en'; } catch (_) { return 'en'; } });
  const [kind, setKind] = useState(startKind);
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState({});   // `${kind}|${lang}|${ask}` -> { body, cached }
  const [err, setErr] = useState(null);
  if (!open) return null;
  const cost = Number(settings.ai_help_cost ?? 1);
  const key = (k = kind) => `${k}|${lang}|${k === 'ask_own' ? ask.trim().toLowerCase() : ''}`;
  const shown = answers[key()];
  const pickLang = (l) => { setLang(l); try { localStorage.setItem('cc.helpLang', l); } catch (_) { /* ignore */ } };

  async function run(k = kind) {
    setKind(k); setErr(null);
    if (answers[key(k)]) return;
    setBusy(true);
    try {
      const r = await aiHelp({ past_question_id: q.past_question_id, kind: k, lang, ask: k === 'ask_own' ? ask.trim() : undefined });
      if (r.credits != null) onCredits?.(r.credits);
      setAnswers((a) => ({ ...a, [key(k)]: { body: r.body, cached: r.cached } }));
    } catch (e) {
      if (e.credits != null) onCredits?.(e.credits);
      setErr(e.message);
    }
    setBusy(false);
  }

  return (
    <Sheet open={open} onClose={onClose} title="Help with this question">
      <div class="seg" role="tablist" aria-label="Language">
        <button class={`seg-btn ${lang === 'en' ? 'on' : ''}`} onClick={() => pickLang('en')}>English</button>
        <button class={`seg-btn ${lang === 'ur' ? 'on' : ''}`} onClick={() => pickLang('ur')}>Roman Urdu</button>
      </div>
      <Btn kind={kind === 'explain' ? 'primary' : 'secondary'} class="block" disabled={busy} onClick={() => run('explain')}>Explain like I'm exhausted</Btn>
      <div class="chips help-chips">
        {PRESETS.map(([id, label]) => <button type="button" class={`chip small ${kind === id ? 'on' : ''}`} disabled={busy} onClick={() => run(id)}>{label}</button>)}
      </div>
      <form class="help-ask" onSubmit={(e) => { e.preventDefault(); if (ask.trim().length >= 3) run('ask_own'); }}>
        <input type="text" maxLength={300} placeholder="Or ask your own question about it" value={ask} onInput={(e) => setAsk(e.target.value)} aria-label="Your question about this question" />
        <Btn kind="secondary" type="submit" disabled={busy || ask.trim().length < 3}>Ask</Btn>
      </form>
      <p class="muted tiny">{cost > 0 ? `Free if another student asked the same before, otherwise ${cost} credit${cost === 1 ? '' : 's'}.` : 'Free.'} Ask about this question only. Leave out names, numbers and links.</p>
      {busy && <p class="muted small">Thinking…</p>}
      {err && <p class="form-error small">{err}</p>}
      {shown && !busy && (
        <div class="help-answer">
          <Md text={shown.body} />
          <p class="muted tiny">{shown.cached ? 'Saved answer, free.' : 'New answer.'} AI help can make mistakes. The mark scheme is the final word.</p>
        </div>
      )}
    </Sheet>
  );
}
