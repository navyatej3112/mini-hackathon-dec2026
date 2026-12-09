'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { title, usd } from './charts.js';

const money = (n) => {
  if (n >= 1_000_000) return `$${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000 && n % 1000 === 0) return `$${n / 1000}K`;
  return usd(n);
};

function priceSummary(min, max) {
  if (min && max) return `${money(min)} – ${money(max)}`;
  if (max) return `Up to ${money(max)}`;
  if (min) return `${money(min)}+`;
  return 'Any price';
}

const PRESETS = [
  { label: 'Up to $300K', min: null, max: 300000 },
  { label: '$300K – $500K', min: 300000, max: 500000 },
  { label: '$500K – $750K', min: 500000, max: 750000 },
  { label: '$750K+', min: 750000, max: null },
];

function yearOf(f) {
  if (!f.startDate && !f.endDate) return 'all';
  const y = f.startDate?.slice(0, 4);
  return f.startDate === `${y}-01-01` && f.endDate === `${y}-12-31` ? y : 'custom';
}

// Year field with its own validation message. Only valid years (or empty)
// reach the filters; while the text is invalid the previous value is kept and
// the search button stays disabled via onError.
function yearError(text, touched, min, max) {
  if (text === '') return '';
  if (!/^\d+$/.test(text)) return 'Enter the year as 4 digits, e.g. 2015.';
  if (text.length < 4) return touched ? 'Enter a 4-digit year, e.g. 2015.' : '';
  if (text.length > 4) return 'Enter a 4-digit year, e.g. 2015.';
  const n = Number(text);
  if (max != null && n > max) return `No homes in the data were built after ${max}. Enter ${min}–${max}.`;
  if (min != null && n < min) return `The oldest home in the data was built in ${min}. Enter ${min}–${max}.`;
  return '';
}

function YearInput({ value, onChange, onError, placeholder, min, max }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  const [touched, setTouched] = useState(false);
  const errId = useId();
  useEffect(() => { setText(value == null ? '' : String(value)); }, [value]);
  const error = yearError(text, touched, min, max);
  useEffect(() => { onError?.(error); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onError?.(''), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <input type="text" inputMode="numeric" maxLength={6} placeholder={placeholder} value={text}
        aria-invalid={!!error} aria-describedby={error ? errId : undefined}
        onBlur={() => setTouched(true)}
        onChange={(e) => {
          const v = e.target.value.trim();
          setText(v);
          if (v === '') onChange(null);
          else if (!yearError(v, true, min, max)) onChange(Number(v));
        }} />
      {error && (
        <span className="field-error" id={errId} role="alert">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><path d="M12 7v6" /><path d="M12 17h.01" />
          </svg>
          {error}
        </span>
      )}
    </>
  );
}

const numberOrNull = (v) => (v === '' ? null : Number(v));

// Today's date in the visitor's time zone, as YYYY-MM-DD.
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function Hero({ meta, draft, setDraft, onSearch, busy, defaults, onReset }) {
  const [open, setOpen] = useState(null); // 'city' | 'price' | null
  const [more, setMore] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const bar = useRef(null);
  const uid = useId();
  // Latest selectable sale date. Starts at the last recorded sale (same on server
  // and client, so no hydration mismatch), then moves to the visitor's today.
  const [today, setToday] = useState(meta.maxDate);
  useEffect(() => { setToday(localToday()); }, []);
  const noFuture = (v) => (v && v > today ? today : v || null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!bar.current?.contains(e.target)) setOpen(null); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const year = yearOf(draft);
  const setYear = (v) => {
    if (v === 'all') set({ startDate: null, endDate: null });
    else if (v !== 'custom') set({ startDate: `${v}-01-01`, endDate: `${v}-12-31` });
  };

  const shown = meta.cities.filter((c) => c.toLowerCase().includes(cityQuery.trim().toLowerCase()));
  const toggleCity = (c) =>
    set({ cities: draft.cities.includes(c) ? draft.cities.filter((x) => x !== c) : [...draft.cities, c] });
  const citySummary =
    draft.cities.length === 0 ? 'All cities' : draft.cities.length <= 2 ? draft.cities.map(title).join(', ') : `${draft.cities.length} cities`;

  let problem = '';
  if (draft.minPrice && draft.maxPrice && draft.minPrice > draft.maxPrice) problem = 'The minimum price is above the maximum price.';
  else if (draft.startDate && draft.endDate && draft.startDate > draft.endDate) problem = 'The start date is after the end date.';
  else if (draft.builtFrom && draft.builtThrough && draft.builtFrom > draft.builtThrough) problem = '“Built from” is after “Built through”.';

  const FIELDS = ['startDate', 'endDate', 'minPrice', 'maxPrice', 'builtFrom', 'builtThrough'];
  const changed = !!defaults && (draft.cities.length > 0 || FIELDS.some((k) => (draft[k] ?? null) !== (defaults[k] ?? null)));
  const [yearErr, setYearErr] = useState({ from: '', through: '' });
  const [resetCount, setResetCount] = useState(0); // remounts the year fields
  const reset = () => { setOpen(null); setCityQuery(''); setYearErr({ from: '', through: '' }); setResetCount((n) => n + 1); onReset?.(); };
  const blocked = !!problem || !!yearErr.from || !!yearErr.through;

  const moreCount = [draft.startDate && year === 'custom', draft.endDate && year === 'custom', draft.builtFrom, draft.builtThrough].filter(Boolean).length;

  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-inner">
        <p className="brand">Wake County Home Sales Explorer</p>
        <h1 id="hero-title">What does your budget buy in Wake County?</h1>
        <p className="hero-sub">Search recorded one-family home sales from Wake County public property records.</p>

        <form className="searchbar" ref={bar} onSubmit={(e) => { e.preventDefault(); if (!blocked && !busy) onSearch(); }} aria-label="Search recorded sales">
          <div className="seg-field">
            <span className="seg-label" id={`${uid}-city`}>City</span>
            <button type="button" className="seg-btn" aria-labelledby={`${uid}-city`} aria-haspopup="dialog" aria-expanded={open === 'city'}
              onClick={() => setOpen(open === 'city' ? null : 'city')}>
              <span className="seg-value">{citySummary}</span><span className="caret" aria-hidden="true">▾</span>
            </button>
            {open === 'city' && (
              <div className="pop" role="dialog" aria-label="Choose cities">
                <input type="search" placeholder="Search cities" value={cityQuery} autoFocus aria-label="Search cities"
                  onChange={(e) => setCityQuery(e.target.value)} />
                <div className="pop-actions">
                  <button type="button" className="link" onClick={() => set({ cities: [...new Set([...draft.cities, ...shown])] })}>Select {cityQuery ? 'shown' : 'all'}</button>
                  <button type="button" className="link" onClick={() => set({ cities: [] })}>Clear</button>
                </div>
                <ul aria-label="Cities">
                  {shown.map((c) => (
                    <li key={c}>
                      <label className="check">
                        <input type="checkbox" checked={draft.cities.includes(c)} onChange={() => toggleCity(c)} />
                        {title(c)}
                      </label>
                    </li>
                  ))}
                  {!shown.length && <li className="muted">No match</li>}
                </ul>
              </div>
            )}
          </div>

          <div className="seg-field">
            <label className="seg-label" htmlFor={`${uid}-year`}>Sale year</label>
            <div className="seg-btn selectwrap">
              <select id={`${uid}-year`} value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="all">All years</option>
                {meta.years.map((y) => <option key={y} value={y}>{y}</option>)}
                {year === 'custom' && <option value="custom">Custom dates</option>}
              </select>
              <span className="caret" aria-hidden="true">▾</span>
            </div>
          </div>

          <div className="seg-field">
            <span className="seg-label" id={`${uid}-price`}>Price range</span>
            <button type="button" className="seg-btn" aria-labelledby={`${uid}-price`} aria-haspopup="dialog" aria-expanded={open === 'price'}
              onClick={() => setOpen(open === 'price' ? null : 'price')}>
              <span className="seg-value">{priceSummary(draft.minPrice, draft.maxPrice)}</span><span className="caret" aria-hidden="true">▾</span>
            </button>
            {open === 'price' && (
              <div className="pop price-pop" role="dialog" aria-label="Choose a price range">
                <div className="pop-row">
                  <label>Min ($)
                    <input type="number" inputMode="numeric" min="0" step="10000" placeholder="No minimum" value={draft.minPrice ?? ''}
                      onChange={(e) => set({ minPrice: numberOrNull(e.target.value) })} />
                  </label>
                  <label>Max ($)
                    <input type="number" inputMode="numeric" min="0" step="10000" placeholder="No limit" value={draft.maxPrice ?? ''}
                      onChange={(e) => set({ maxPrice: numberOrNull(e.target.value) })} />
                  </label>
                </div>
                <div className="presets">
                  {PRESETS.map((p) => (
                    <button key={p.label} type="button" className="preset"
                      aria-pressed={(draft.minPrice ?? null) === p.min && (draft.maxPrice ?? null) === p.max}
                      onClick={() => set({ minPrice: p.min, maxPrice: p.max })}>{p.label}</button>
                  ))}
                  <button type="button" className="link" onClick={() => set({ minPrice: null, maxPrice: null })}>Any price</button>
                </div>
              </div>
            )}
          </div>

          <button type="submit" className="search-btn" disabled={blocked || busy}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
            </svg>
            <span>{busy ? 'Searching…' : 'Search'}</span>
          </button>
        </form>

        <div className="more-wrap">
          <button type="button" className="more-toggle" aria-expanded={more} aria-controls={`${uid}-more`} onClick={() => setMore((m) => !m)}>
            More filters{moreCount > 0 && <span className="badge">{moreCount}</span>}
            <span className="caret" aria-hidden="true">{more ? '▴' : '▾'}</span>
          </button>
          {changed && (
            <button type="button" className="more-toggle reset-filters" onClick={reset}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" />
              </svg>
              Reset filters
            </button>
          )}
          {more && (
            <div className="more-panel" id={`${uid}-more`}>
              <label>Sold from
                <input type="date" value={draft.startDate || ''} min={meta.minDate} max={today}
                  onChange={(e) => set({ startDate: noFuture(e.target.value) })} />
              </label>
              <label>Sold through
                <input type="date" value={draft.endDate || ''} min={meta.minDate} max={today}
                  onChange={(e) => set({ endDate: noFuture(e.target.value) })} />
              </label>
              {meta.hasYearBuilt && (
                <>
                  <label>Built from
                    <YearInput key={`from-${resetCount}`} placeholder={String(meta.builtMin)} min={meta.builtMin} max={meta.builtMax}
                      value={draft.builtFrom} onChange={(v) => set({ builtFrom: v })}
                      onError={(e) => setYearErr((x) => (x.from === e ? x : { ...x, from: e }))} />
                  </label>
                  <label>Built through
                    <YearInput key={`through-${resetCount}`} placeholder={String(meta.builtMax)} min={meta.builtMin} max={meta.builtMax}
                      value={draft.builtThrough} onChange={(v) => set({ builtThrough: v })}
                      onError={(e) => setYearErr((x) => (x.through === e ? x : { ...x, through: e }))} />
                  </label>
                </>
              )}
            </div>
          )}
        </div>
        {problem && <p className="hero-problem" role="alert">{problem}</p>}
      </div>
      <p className="hero-credit">Recorded sales, {meta.minDate.slice(0, 4)}–{meta.maxDate.slice(0, 4)} · Qualified one-family sales · Source: Wake County real estate data</p>
    </section>
  );
}
