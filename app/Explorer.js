'use client';

import { useEffect, useRef, useState } from 'react';

const usd = (n) => (n == null ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
const num = (n) => Math.round(n).toLocaleString('en-US');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pretty = (s) => (s ? `${MONTHS[Number(s.slice(5, 7)) - 1]} ${Number(s.slice(8, 10))}, ${s.slice(0, 4)}` : '');
const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

const EXAMPLES = [
  'Compare Raleigh and Cary at or below $500K from January through November 2026.',
  'Which city had the highest median sale price in 2025?',
  'How many homes sold in Apex in 2024 for under $600K?',
];

function yearOf(f) {
  if (!f.startDate && !f.endDate) return 'all';
  const y = f.startDate?.slice(0, 4);
  return f.startDate === `${y}-01-01` && f.endDate === `${y}-12-31` ? y : 'custom';
}

export default function Explorer({ meta, initialFilters, initialResult }) {
  const [filters, setFilters] = useState(initialFilters);
  const [result, setResult] = useState(initialResult);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState('medianPrice');
  const skipNext = useRef(true); // the first render already has server-computed numbers
  const fromChat = useRef(false); // chat responses arrive with their own result

  useEffect(() => {
    if (skipNext.current) { skipNext.current = false; return; }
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
  const toggleCity = (c) =>
    set({ cities: filters.cities.includes(c) ? filters.cities.filter((x) => x !== c) : [...filters.cities, c] });
  const year = yearOf(filters);
  const setYear = (v) => {
    if (v === 'all') set({ startDate: null, endDate: null });
    else if (v !== 'custom') set({ startDate: `${v}-01-01`, endDate: `${v}-12-31` });
  };
  const reset = () => set({ cities: [], startDate: `${meta.years[0]}-01-01`, endDate: `${meta.years[0]}-12-31`, minPrice: null, maxPrice: null });

  // ---- chat
  const [question, setQuestion] = useState('');
  const [chat, setChat] = useState(null);
  const [asking, setAsking] = useState(false);
  async function ask(q) {
    const text = (q ?? question).trim();
    if (!text) return;
    setQuestion(text);
    setAsking(true);
    setChat(null);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
      });
      const body = await res.json();
      if (!res.ok) {
        setChat({ error: body.error || 'Chat failed.', unavailable: !!body.unavailable });
      } else {
        setChat({ answer: body.answer, applied: body.answered && !!body.result });
        if (body.answered && body.result) {
          // Same filters + same result the dashboard would compute.
          fromChat.current = true;
          setFilters(body.filters);
          setResult(body.result);
          setError('');
        }
      }
    } catch {
      setChat({ error: 'Chat is unavailable right now. The manual filters above still work.', unavailable: true });
    } finally {
      setAsking(false);
    }
  }

  // ---- chart rows
  const chartCities = filters.cities.length ? result.byCity : result.byCity.slice(0, 10);
  const key = metric === 'count' ? 'count' : 'medianPrice';
  const max = Math.max(1, ...chartCities.map((r) => r[key] || 0));

  return (
    <main className="wrap">
      <header className="head">
        <p className="eyebrow">Wake County, NC · public property records</p>
        <h1>Home Sales Explorer</h1>
        <p className="lede">
          Recorded sales of one-family homes. Each property appears once, with its most recent qualified sale.
        </p>
      </header>

      <section className="panel" aria-label="Filters">
        <div className="filters">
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
          <label>
            Max price ($)
            <input type="number" inputMode="numeric" min="0" step="10000" placeholder="No limit"
              value={filters.maxPrice ?? ''}
              onChange={(e) => set({ maxPrice: e.target.value ? Number(e.target.value) : null })} />
          </label>
          <button type="button" className="ghost" onClick={reset}>Reset</button>
        </div>
        <div className="cities" role="group" aria-label="City">
          <span className="cities-label">City {filters.cities.length === 0 && <em>(all)</em>}</span>
          {meta.cities.map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={filters.cities.includes(c)} onClick={() => toggleCity(c)}>
              {title(c)}
            </button>
          ))}
        </div>
        {filters.minPrice && <p className="hint">Also filtering to sales of at least {usd(filters.minPrice)} (set by chat).</p>}
      </section>

      <section aria-label="Results" aria-busy={loading} className={loading ? 'results loading' : 'results'}>
        <p className="range">
          {result.count > 0
            ? <>Recorded sales dated <strong>{pretty(result.dateRange.first)}</strong> to <strong>{pretty(result.dateRange.last)}</strong></>
            : <>No recorded sales match these filters</>}
          <span> · data covers {pretty(result.dataRange.min)} to {pretty(result.dataRange.max)}</span>
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="stats">
          <div className="stat"><span>Recorded sales</span><strong>{num(result.count)}</strong></div>
          <div className="stat"><span>Median sale price</span><strong>{usd(result.medianPrice)}</strong></div>
          <div className="stat"><span>Median heated area</span><strong>{result.medianSqft ? `${num(result.medianSqft)} sq ft` : '—'}</strong></div>
        </div>

        <div className="chart panel">
          <div className="chart-head">
            <h2>Compare cities</h2>
            <div className="seg" role="group" aria-label="Chart metric">
              <button type="button" aria-pressed={metric === 'medianPrice'} onClick={() => setMetric('medianPrice')}>Median price</button>
              <button type="button" aria-pressed={metric === 'count'} onClick={() => setMetric('count')}>Sales count</button>
            </div>
          </div>
          <p className="hint">{filters.cities.length ? 'Selected cities' : 'Ten cities with the most recorded sales'}, using the filters above.</p>
          {chartCities.length === 0 ? <p className="empty">Nothing to chart.</p> : (
            <ul className="bars">
              {chartCities.map((r) => (
                <li key={r.city}>
                  <span className="bar-name">{title(r.city)}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${((r[key] || 0) / max) * 100}%` }} />
                  </span>
                  <span className="bar-val">
                    {metric === 'count' ? num(r.count) : usd(r.medianPrice)}
                    <small>{metric === 'count' ? `median ${usd(r.medianPrice)}` : `${num(r.count)} sales`}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="panel ask" aria-label="Ask a question">
        <h2>Ask about Wake County home sales</h2>
        <p className="hint">
          Questions are turned into the same filters as above and calculated from the data. Available: sale count, median price and median heated area by city, sale date and price.
        </p>
        <form onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input type="text" value={question} maxLength={500} placeholder="e.g. Compare Raleigh and Cary at or below $500K in 2026"
            onChange={(e) => setQuestion(e.target.value)} aria-label="Your question" />
          <button type="submit" disabled={asking || !question.trim()}>{asking ? 'Asking…' : 'Ask'}</button>
        </form>
        <div className="examples">
          {EXAMPLES.map((ex) => <button key={ex} type="button" className="ghost small" onClick={() => ask(ex)} disabled={asking}>{ex}</button>)}
        </div>
        {chat?.error && <p className="error" role="alert">{chat.error}</p>}
        {chat?.answer && (
          <div className="answer" role="status">
            {chat.answer.split('\n\n').map((p, i) => <p key={i}>{p}</p>)}
            {chat.applied && <p className="hint">The filters and results above now match this answer.</p>}
          </div>
        )}
      </section>

      <footer className="foot">
        Source: Wake County real estate data, sheet {meta.sheet}. Qualified (flag A) one-family (type 01) sales with a positive price and heated area;
        {' '}{num(meta.count)} properties after cleaning. Owner names and mailing addresses are not used.
      </footer>
    </main>
  );
}
