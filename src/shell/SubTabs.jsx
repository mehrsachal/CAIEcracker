// Icon sub-tabs under every main tab (design spec 11, section 11): 2 to 4 items, an icon and one word each, the last
// one used remembered per tab, and a small red count (or "!") when something waits there. Nothing nests deeper.
import { Icon } from '../icons.jsx'; // core only: Learn is in the main script; lazy screens register more icons

export function lastSub(tab, allowed, fallback) {
  try { const v = localStorage.getItem(`cc.tab.${tab}`); if (v && allowed.includes(v)) return v; } catch (_) { /* private mode */ }
  return fallback;
}
export function rememberSub(tab, id) { try { localStorage.setItem(`cc.tab.${tab}`, id); } catch (_) { /* private mode */ } }

export function SubTabs({ tab, items, value, onChange, label }) {
  return (
    <div class="subtabs" role="tablist" aria-label={label}>
      {items.map((it) => (
        <button role="tab" data-feature={`${tab}.${it.id === 'prefs' ? 'settings' : it.id}`} aria-selected={value === it.id} class={value === it.id ? 'on' : ''}
          aria-label={`${it.label}${it.count ? `, ${it.count === '!' ? 'waiting' : `${it.count} new`}` : ''}`}
          onClick={() => { rememberSub(tab, it.id); onChange(it.id); }}>
          <span class="st-ic"><Icon name={it.icon} size={20} />{it.count ? <span class="dotn" aria-hidden="true">{it.count}</span> : null}</span>
          <span class="st-label">{it.label}</span>
        </button>
      ))}
    </div>
  );
}
