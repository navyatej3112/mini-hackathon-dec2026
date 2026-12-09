'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BarChart, CityTable, Histogram, LineChart, METRICS, downloadCsv, num, periodLabel, title, usd, useCityColors,
} from './charts.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pretty = (s) => (s ? `${MONTHS[Number(s.slice(5, 7)) - 1]} ${Number(s.slice(8, 10))}, ${s.slice(0, 4)}` : '');

const EXAMPLES = [
  'Compare Raleigh and Cary at or below $500K from January through November 2026.',
  'Which city had the highest median sale price in 2025?',
  'How did homes built since 2020 sell in Apex and Holly Springs in 2025?',
];

const VIEWS = [
  { id: 'bar', label: 'Bar · compare cities' },
  { id: 'line', label: 'Line · trend over time' },
  { id: 'hist', label: 'Column · price distribution' },
  { id: 'table', label: 'Table' },
];

const COMPARE_DEFAULT = 10; // cities shown when none are selected (matches lib/insights.js)
const FILTER_KEYS = ['startDate', 'endDate', 'minPrice', 'maxPrice', 'builtFrom', 'builtThrough'];

function yearOf(f) {
  if (!f.startDate && !f.endDate) return 'all';
  const y = f.startDate?.slice(0, 4);
  return f.startDate === `${y}-01-01` && f.endDate === `${y}-12-31` ? y : 'custom';
}

function toQuery(f) {
  const q = new URLSearchParams();
  if (f.cities.length) q.set('cities', f.cities.join(','));
  for (const k of FILTER_KEYS) if (f[k] != null) q.set(k, f[k]);
  return q.toString();
}

function fromQuery(search) {
  const q = new URLSearchParams(search);
  if (![...q.keys()].length) return null;
  const f = { cities: q.get('cities') ? q.get('cities').split(',') : [] };
  for (const k of FILTER_KEYS) {
    const v = q.get(k);
    f[k] = v == null ? null : /Date$/.test(k) ? v : Number(v);
  }
  return f;
}

// ------------------------------------------------------------ city dropdown
function CityPicker({ cities, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!root.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const shown = cities.filter((c) => c.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (c) => onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
  const summary = value.length === 0 ? 'All cities' : value.length <= 2 ? value.map(title).join(', ') : `${value.length} cities selected`;
  return (
    <div className="picker" ref={root}>
      <span className="field-label">Cities</span>
      <button type="button" className="picker-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{summary}</span><span aria-hidden="true" className="caret">▾</span>
      </button>
      {open && (
        <div className="picker-pop">
          <input type="search" placeholder="Search cities" value={query} autoFocus aria-label="Search cities"
            onChange={(e) => setQuery(e.target.value)} />
          <div className="picker-actions">
            <button type="button" className="link" onClick={() => onChange([...new Set([...value, ...shown])])}>Select {query ? 'shown' : 'all'}</button>
            <button type="button" className="link" onClick={() => onChange([])}>Clear</button>
          </div>
          <ul role="listbox" aria-multiselectable="true" aria-label="Cities">
            {shown.map((c) => (
              <li key={c}>
                <label className="check">
                  <input type="checkbox" checked={value.includes(c)} onChange={() => toggle(c)} />
                  {title(c)}
                </label>
              </li>
            ))}
            {!shown.length && <li className="muted">No match</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

// Applies only complete years (or empty), so typing "19…" doesn't trigger errors.
function YearInput({ value, onChange, placeholder, min, max }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => { setDraft(value ?? ''); }, [value]);
  return (
    <input type="number" inputMode="numeric" className="year" placeholder={placeholder} min={min} max={max} value={draft}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        if (v === '') onChange(null);
        else if (/^\d{4}$/.test(v)) onChange(Number(v));
      }} />
  );
}

function Insights({ items, label = 'What this shows' }) {
  if (!items?.length) return null;
  return (
    <div className="insights">
      <span className="insights-label">{label}</span>
      <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

// ------------------------------------------------------------ main
export default function Explorer({ meta, initialFilters, initialResult }) {
  const [filters, setFilters] = useState(initialFilters);
  const [result, setResult] = useState(initialResult);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState('medianPrice');
  const [views, setViews] = useState(['bar', 'line']);
  const [showOverall, setShowOverall] = useState(true);
  const [copied, setCopied] = useState(false);
  const skipNext = useRef(true); // the first render already has server-computed numbers
  const fromChat = useRef(false); // chat responses arrive with their own result

  // Restore filters from a shared link.
  useEffect(() => {
    const f = fromQuery(window.location.search);
    if (f) setFilters(f);
  }, []);

  useEffect(() => {
    // Leave the URL alone on the first render so a shared link can be read.
    if (skipNext.current) { skipNext.current = false; return; }
    const q = toQuery(filters);
    window.history.replaceState(null, '', q ? `?${q}` : window.location.pathname);
    if (fromChat.current) { fromChat.current = false; return; }
    const ctl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filters }),
          signal: ctl.signal,
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Could not compute results.');
        setResult(body.result);
        setError('');
      } catch (e) {
        if (e.name !== 'AbortError') setError(e.message);
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [filters]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const year = yearOf(filters);
  const setYear = (v) => {
    if (v === 'all') set({ startDate: null, endDate: null });
    else if (v !== 'custom') set({ startDate: `${v}-01-01`, endDate: `${v}-12-31` });
  };
  const defaults = { cities: [], startDate: `${meta.years[0]}-01-01`, endDate: `${meta.years[0]}-12-31`, minPrice: null, maxPrice: null, builtFrom: null, builtThrough: null };
  const reset = () => setFilters(defaults);
  const numberOrNull = (v) => (v === '' ? null : Number(v));
  const toggleView = (id) => setViews((v) => (v.includes(id) ? v.filter((x) => x !== id) : VIEWS.map((x) => x.id).filter((x) => v.includes(x) || x === id)));

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked: the URL bar already has the link */ }
  };

  // Active-filter chips
  const chips = [];
  for (const c of filters.cities) chips.push({ key: `c-${c}`, text: title(c), clear: () => set({ cities: filters.cities.filter((x) => x !== c) }) });
  if (filters.startDate || filters.endDate) chips.push({ key: 'sold', text: `Sold ${filters.startDate ? pretty(filters.startDate) : '…'} – ${filters.endDate ? pretty(filters.endDate) : '…'}`, clear: () => set({ startDate: null, endDate: null }) });
  if (filters.minPrice || filters.maxPrice) chips.push({ key: 'price', text: `${filters.minPrice ? usd(filters.minPrice) : '$0'} – ${filters.maxPrice ? usd(filters.maxPrice) : 'no max'}`, clear: () => set({ minPrice: null, maxPrice: null }) });
  if (filters.builtFrom || filters.builtThrough) chips.push({ key: 'built', text: `Built ${filters.builtFrom ?? '…'} – ${filters.builtThrough ?? '…'}`, clear: () => set({ builtFrom: null, builtThrough: null }) });

  // Chart data
  const barRows = filters.cities.length ? result.byCity : result.byCity.slice(0, COMPARE_DEFAULT);
  const lineCities = result.series.lines.map((l) => l.city);
  const colorOf = useCityColors(lineCities);
  const hiddenLines = lineCities.filter((c) => !colorOf(c)).length;
  const gran = result.series.granularity === 'month' ? 'month' : 'year';

  // ------------------------------------------------------------ chat
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [asking, setAsking] = useState(false);
  const [tokens, setTokens] = useState(0);
  const thread = useRef(null);
  useEffect(() => { thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: 'smooth' }); }, [messages, asking]);

  async function ask(q) {
    const text = (q ?? question).trim();
    if (!text || asking) return;
    setQuestion('');
    setAsking(true);
    setMessages((m) => [...m, { role: 'user', text }]);
    let reply;
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
      });
      const body = await res.json();
      if (!res.ok) {
        reply = { role: 'bot', error: body.error || 'Chat failed.' };
      } else {
        const used = body.usage?.total_tokens || 0;
        setTokens((t) => t + used);
        reply = { role: 'bot', text: body.answer, applied: body.answered && !!body.result, tokens: used };
        if (body.answered && body.result) {
          // Same filters + same result the dashboard would compute.
          fromChat.current = true;
          setFilters(body.filters);
          setResult(body.result);
          setError('');
        }
      }
    } catch {
      reply = { role: 'bot', error: 'Chat is unavailable right now. The filters still work.' };
    } finally {
      setMessages((m) => [...m, reply]);
      setAsking(false);
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <p className="eyebrow">Wake County, NC · public property records</p>
          <h1>Home Sales Explorer</h1>
        </div>
        <div className="topbar-actions">
          <button type="button" className="ghost" onClick={share}>{copied ? 'Link copied' : 'Copy share link'}</button>
          <button type="button" className="ghost" onClick={() => downloadCsv(result.byCity, 'wake-home-sales-by-city.csv')} disabled={!result.count}>Export CSV</button>
        </div>
      </header>

      <div className="layout">
        <main className="main">
          <section className="card filters-card" aria-label="Filters">
            <div className="filters">
              <CityPicker cities={meta.cities} value={filters.cities} onChange={(cities) => set({ cities })} />
              <label>
                Sale year
                <select value={year} onChange={(e) => setYear(e.target.value)}>
                  <option value="all">All years</option>
                  {meta.years.map((y) => <option key={y} value={y}>{y}</option>)}
                  {year === 'custom' && <option value="custom">Custom range</option>}
                </select>
              </label>
              <label>
                Sold from
                <input type="date" value={filters.startDate || ''} min={meta.minDate} max={meta.maxDate}
                  onChange={(e) => set({ startDate: e.target.value || null })} />
              </label>
              <label>
                Sold through
                <input type="date" value={filters.endDate || ''} min={meta.minDate}
                  onChange={(e) => set({ endDate: e.target.value || null })} />
              </label>
              {meta.hasYearBuilt && (
                <>
                  <label>
                    Built from
                    <YearInput placeholder={String(meta.builtMin)} min={meta.builtMin} max={meta.builtMax}
                      value={filters.builtFrom} onChange={(v) => set({ builtFrom: v })} />
                  </label>
                  <label>
                    Built through
                    <YearInput placeholder={String(meta.builtMax)} min={meta.builtMin} max={meta.builtMax}
                      value={filters.builtThrough} onChange={(v) => set({ builtThrough: v })} />
                  </label>
                </>
              )}
              <label>
                Min price ($)
                <input type="number" inputMode="numeric" min="0" step="10000" placeholder="No minimum"
                  value={filters.minPrice ?? ''} onChange={(e) => set({ minPrice: numberOrNull(e.target.value) })} />
              </label>
              <label>
                Max price ($)
                <input type="number" inputMode="numeric" min="0" step="10000" placeholder="No limit"
                  value={filters.maxPrice ?? ''} onChange={(e) => set({ maxPrice: numberOrNull(e.target.value) })} />
              </label>
              <button type="button" className="ghost reset" onClick={reset}>Reset</button>
            </div>
            {chips.length > 0 && (
              <div className="chips" aria-label="Active filters">
                {chips.map((c) => (
                  <span key={c.key} className="chip">
                    {c.text}
                    <button type="button" aria-label={`Remove ${c.text}`} onClick={c.clear}>×</button>
                  </span>
                ))}
              </div>
            )}
          </section>

          <section aria-label="Results" aria-busy={loading} className={loading ? 'results loading' : 'results'}>
            <p className="range">
              {result.count > 0
                ? <>Sales recorded <strong>{pretty(result.dateRange.first)}</strong> to <strong>{pretty(result.dateRange.last)}</strong></>
                : <>No recorded sales match these filters</>}
              <span> · data covers {pretty(result.dataRange.min)} to {pretty(result.dataRange.max)}</span>
            </p>
            {error && <p className="error" role="alert">{error}</p>}

            <div className="stats">
              <div className="stat"><span>Recorded sales</span><strong>{num(result.count)}</strong></div>
              <div className="stat"><span>Median sale price</span><strong>{usd(result.medianPrice)}</strong></div>
              <div className="stat"><span>Median price per sq ft</span><strong>{usd(result.medianPpsf)}</strong></div>
              <div className="stat"><span>Median heated area</span><strong>{result.medianSqft ? `${num(result.medianSqft)} sq ft` : '—'}</strong></div>
              {meta.hasYearBuilt && <div className="stat"><span>Median year built</span><strong>{result.medianYearBuilt ?? '—'}</strong></div>}
            </div>

            <div className="card toolbar">
              <div className="views" role="group" aria-label="Chart types">
                <span className="field-label">Charts</span>
                {VIEWS.map((v) => (
                  <label key={v.id} className="check pill">
                    <input type="checkbox" checked={views.includes(v.id)} onChange={() => toggleView(v.id)} />
                    {v.label}
                  </label>
                ))}
              </div>
              <div className="seg" role="group" aria-label="Measure">
                {Object.entries(METRICS).map(([k, m]) => (
                  <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)}>{m.label}</button>
                ))}
              </div>
            </div>

            {views.length === 0 && <p className="empty card">Pick at least one chart type above.</p>}

            {views.includes('bar') && (
              <div className="card chart">
                <div className="chart-head">
                  <h2>Compare cities · {METRICS[metric].label.toLowerCase()}</h2>
                  <span className="hint">{filters.cities.length ? 'Selected cities' : 'Ten cities with the most sales'}. Hover a bar for details.</span>
                </div>
                <BarChart rows={barRows} metric={metric} />
                <Insights items={result.insights.compare} />
              </div>
            )}

            {views.includes('line') && (
              <div className="card chart">
                <div className="chart-head">
                  <h2>Trend by {gran} · {METRICS[metric].label.toLowerCase()}</h2>
                  <label className="check small">
                    <input type="checkbox" checked={showOverall} onChange={(e) => setShowOverall(e.target.checked)} />
                    Show all matching sales
                  </label>
                </div>
                <p className="hint">
                  {filters.cities.length ? 'Selected cities' : 'The five cities with the most sales'}
                  {result.series.periods.length > 1 && <>, {periodLabel(result.series.periods[0])} to {periodLabel(result.series.periods.at(-1))}</>}.
                  {' '}Periods with fewer than 5 sales are left as gaps.
                  {hiddenLines > 0 && ` ${hiddenLines} more selected ${hiddenLines === 1 ? 'city is' : 'cities are'} in the table (8 lines max).`}
                </p>
                <LineChart series={result.series} metric={metric} colorOf={colorOf} showOverall={showOverall} />
                <Insights items={result.insights.trend} />
              </div>
            )}

            {views.includes('hist') && (
              <div className="card chart">
                <div className="chart-head"><h2>Price distribution</h2><span className="hint">Share of matching sales in each price band</span></div>
                <Histogram bins={result.distribution} />
                <Insights items={result.insights.distribution} />
              </div>
            )}

            {views.includes('table') && (
              <div className="card chart">
                <div className="chart-head">
                  <h2>City details</h2>
                  <button type="button" className="ghost small" onClick={() => downloadCsv(result.byCity, 'wake-home-sales-by-city.csv')} disabled={!result.count}>Download CSV</button>
                </div>
                <CityTable rows={result.byCity} />
              </div>
            )}
          </section>

          <footer className="foot">
            Source: Wake County real estate data, sheet {meta.sheet}. Qualified (flag A) one-family (type 01) sales with a positive price and heated area;
            {' '}{num(meta.count)} properties after cleaning, each with its most recent qualified sale. Prices are not adjusted for inflation.
            Owner names and mailing addresses are not used.
          </footer>
        </main>

        <aside className="chat" aria-label="Ask a question">
          <div className="chat-head">
            <h2>Ask the data</h2>
            <p className="hint">AI turns your question into filters; every number is calculated from the records, not written by the model.</p>
          </div>
          <div className="thread" ref={thread} aria-live="polite">
            {messages.length === 0 && (
              <div className="examples">
                <span className="field-label">Try</span>
                {EXAMPLES.map((ex) => <button key={ex} type="button" className="example" onClick={() => ask(ex)} disabled={asking}>{ex}</button>)}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.error ? <p className="error">{m.error}</p> : m.text.split('\n\n').map((p, j) => <p key={j}>{p}</p>)}
                {m.applied && <p className="msg-note">Dashboard updated to match.{m.tokens ? ` · ${num(m.tokens)} tokens` : ''}</p>}
              </div>
            ))}
            {asking && <div className="msg bot typing" aria-label="Thinking"><span /><span /><span /></div>}
          </div>
          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
            <textarea rows={2} value={question} maxLength={500} placeholder="e.g. Compare Apex and Cary for homes built after 2015"
              onChange={(e) => setQuestion(e.target.value)} aria-label="Your question"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
            <div className="chat-foot">
              <span className="hint">{tokens ? `${num(tokens)} tokens this session` : 'Enter to send · Shift+Enter for a new line'}</span>
              <button type="submit" disabled={asking || !question.trim()}>{asking ? 'Asking…' : 'Ask'}</button>
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
}
