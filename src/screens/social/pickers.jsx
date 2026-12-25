// School search / add and flag picker. Used by Settings and by the setup screen ("Your school", optional).
import { useEffect, useState } from 'preact/hooks';
import { COUNTRIES, countryName, schoolAdd, schoolSearch, suggestCountry } from '../../api/social.js';
import { Btn, Sheet } from '../../ui.jsx';
import { Flag } from './common.jsx';
import './social.css';

// onPick({id, name, city, country}) or onPick(null) to leave it empty.
export function SchoolPicker({ open, onClose, onPick, country, city }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', city: city || '', country: country || suggestCountry() || 'PK' });
  const [err, setErr] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return undefined; }
    const t = setTimeout(() => schoolSearch(q.trim(), country || null).then(setRes).catch(setErr), 250);
    return () => clearTimeout(t);
  }, [q]);
  async function add() {
    setErr(null);
    try {
      const r = await schoolAdd(form.name, form.city, form.country);
      onPick({ id: r.id, name: form.name, city: form.city, country: form.country });
      setAdding(false);
    } catch (e) { setErr(e); }
  }
  return (
    <Sheet open={open} onClose={onClose} title={adding ? 'Add your school' : 'Your school'}>
      <div class="soc">
        {!adding && <>
          <input class="s-input" type="search" placeholder="School name or city" aria-label="Search schools" value={q} onInput={(e) => setQ(e.target.value)} />
          {res && res.map((s) => (
            <button class="row" style={{ width: '100%', background: 'none', border: 0, font: 'inherit', textAlign: 'left' }} onClick={() => onPick(s)}>
              <div class="grow"><b>{s.name}</b><small>{[s.city, countryName(s.country)].filter(Boolean).join(' · ')}{s.band ? ` · ${s.band} students` : ''}</small></div>
              <Flag cc={s.country} />
            </button>
          ))}
          {res && q.trim().length >= 2 && (
            <Btn kind="secondary" class="block" onClick={() => { setForm({ ...form, name: q.trim() }); setAdding(true); }}>Add "{q.trim()}"</Btn>
          )}
          <p class="tiny muted">School list © OpenStreetMap contributors</p>
        </>}
        {adding && <>
          <label>School name<input class="s-input" value={form.name} maxLength={120} onInput={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>City<input class="s-input" value={form.city} maxLength={40} onInput={(e) => setForm({ ...form, city: e.target.value })} /></label>
          <label>Country<select class="s-input" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })}>
            {COUNTRIES.map((c) => <option value={c}>{countryName(c)}</option>)}
          </select></label>
          <p class="small muted">Your school shows up for you straight away. We check new schools to keep names tidy.</p>
          <Btn class="block" onClick={add} disabled={form.name.trim().length < 4 || form.city.trim().length < 2}>Add school</Btn>
          <Btn kind="ghost" class="block" onClick={() => setAdding(false)}>Back to search</Btn>
        </>}
        {err && <p class="form-err">{err.message}</p>}
      </div>
    </Sheet>
  );
}

export function FlagPicker({ open, onClose, current, onPick }) {
  const [q, setQ] = useState('');
  const list = COUNTRIES.filter((c) => !q || countryName(c).toLowerCase().includes(q.toLowerCase()) || c.toLowerCase() === q.toLowerCase());
  return (
    <Sheet open={open} onClose={onClose} title="Pick your flag">
      <div class="soc">
        <input class="s-input" type="search" placeholder="Search countries" aria-label="Search countries" value={q} onInput={(e) => setQ(e.target.value)} />
        <div style={{ maxHeight: '50vh', overflow: 'auto' }}>
          {list.map((c) => (
            <button class="row" style={{ width: '100%', background: 'none', border: 0, font: 'inherit', textAlign: 'left' }} onClick={() => onPick(c)} aria-pressed={c === current}>
              <Flag cc={c} /><div class="grow"><b>{countryName(c)}</b></div>{c === current && <span class="tag">Yours</span>}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

// The onboarding row: "Flag: [PK] Pakistan · Change · Hide". Years 9 to 11 start hidden.
// Returns the choice through onChange({country, hidden}); the setup screen saves it with setFlag().
export function FlagRow({ value, onChange, minor, suggested }) {
  const [open, setOpen] = useState(false);
  const v = value || { country: suggested !== undefined ? suggested : suggestCountry(), hidden: !!minor };
  return (
    <div class="soc row flag-row">
      <div class="grow"><b>Flag</b><small>{v.country ? <><Flag cc={v.country} /> {countryName(v.country)}{v.hidden ? ' · hidden' : ''}</> : 'None'}</small></div>
      <Btn kind="ghost" onClick={() => setOpen(true)}>Change</Btn>
      {v.country && <Btn kind="ghost" onClick={() => onChange({ ...v, hidden: !v.hidden })}>{v.hidden ? 'Show' : 'Hide'}</Btn>}
      <FlagPicker open={open} current={v.country} onClose={() => setOpen(false)} onPick={(c) => { onChange({ ...v, country: c }); setOpen(false); }} />
    </div>
  );
}
