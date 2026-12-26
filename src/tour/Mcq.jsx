// One multiple choice question in the walkthrough: tap, click or press A to D, and the answer shows at once.
import { useEffect } from 'preact/hooks';
import { Blocks } from '../ui.jsx';

const isScan = (q) => (q.stem_blocks || []).some((b) => b && b.type === 'image' && b.role === 'scan');
export const optionsOf = (q) => (Array.isArray(q.options) && q.options.length ? q.options : ['A', 'B', 'C', 'D'].map((id) => ({ id, blocks: [] })));

export function Mcq({ q, picked, onPick }) {
  const opts = optionsOf(q);
  const letters = isScan(q) || q.options_layout === 'image';
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || picked || /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '') || document.querySelector('.sheet-backdrop, .viewer')) return;
      const n = 'abcdefgh'.indexOf(e.key.toLowerCase()); const d = Number(e.key) - 1;
      const o = opts.find((x) => x.id === e.key.toUpperCase()) || (n < 0 && d >= 0 ? opts[d] : null);
      if (o) { e.preventDefault(); onPick(o.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const right = q.correct_answer?.option;
  return (
    <div class="tour-q">
      <div class="paper-sheet">
        {(q.context_blocks || []).length > 0 && <Blocks blocks={q.context_blocks} class="ctx" />}
        <Blocks blocks={q.stem_blocks} class="stem" />
      </div>
      {letters && <p class="hint small">Pick the letter of your answer.</p>}
      <div class={`options ${letters ? 'letters' : q.options_layout === 'grid' || q.options_layout === 'table' ? 'grid' : ''}`} role="group" aria-label="Answers">
        {opts.map((o) => {
          const on = picked === o.id; const ok = picked && o.id === right;
          return (
            <button type="button" class={`option ${on ? 'picked' : ''} ${ok ? 'right' : ''} ${on && !ok ? 'missed' : ''}`} disabled={!!picked} aria-pressed={on ? 'true' : 'false'} onClick={() => onPick(o.id)}>
              <span class="opt-id">{o.id}</span>{!letters && <Blocks blocks={o.blocks} class="opt-body" />}
              {ok && <span class="opt-glyph" aria-label="the answer">✓</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
