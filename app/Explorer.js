'use client';

import { useEffect, useRef, useState } from 'react';
import Hero from './Hero.js';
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
function ResultsSkeleton() {
  return (
    <div className="skeleton" role="status" aria-live="polite">
      <span className="sr-only">Searching recorded sales…</span>
      <div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="stat sk"><span /><strong /></div>)}</div>
      <div className="card sk-chart" />
      <div className="card sk-chart short" />
    </div>
  );
}

export default function Explorer({ meta }) {
  // No sale-date limits by default: "All years", empty date fields.
  const defaults = {
    cities: [], startDate: null, endDate: null,
    minPrice: null, maxPrice: null, builtFrom: null, builtThrough: null,
  };
  const [draft, setDraft] = useState(defaults); // what the search bar shows; applied on Search
  const [filters, setFilters] = useState(defaults); // what the results show
  const [result, setResult] = useState(null);
  // The filters that produced the visible `result`. Emma summarizes these, never the unsaved edits in `draft`.
  const [resultFilters, setResultFilters] = useState(null);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState('medianPrice');
  const [views, setViews] = useState(['bar', 'line']);
  const [showOverall, setShowOverall] = useState(true);
  const [copied, setCopied] = useState(false);
  const [scrollTick, setScrollTick] = useState(0);
  const reqId = useRef(0);
  const instant = useRef(false);
  const resultsRef = useRef(null);
  const heroRef = useRef(null);

  const syncUrl = (f) => {
    const q = toQuery(f);
    window.history.replaceState(null, '', q ? `?${q}` : window.location.pathname);
  };

  async function search(f, { jump = 'smooth' } = {}) {
    const id = ++reqId.current;
    setFilters(f);
    setSearched(true);
    setLoading(true);
    setError('');
    syncUrl(f);
    instant.current = jump !== 'smooth';
    setScrollTick((t) => t + 1);
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: f }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not compute results.');
      if (id === reqId.current) { setResult(body.result); setResultFilters(f); }
    } catch (e) {
      if (id === reqId.current) setError(e.message || 'Could not compute results.');
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }

  // Existing share links open their saved results directly.
  useEffect(() => {
    const f = fromQuery(window.location.search);
    if (f) { setDraft(f); search(f, { jump: 'auto' }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll once the results section has rendered.
  useEffect(() => {
    if (!scrollTick) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resultsRef.current?.scrollIntoView({ behavior: instant.current || reduce ? 'auto' : 'smooth', block: 'start' });
  }, [scrollTick]);

  const toTop = () => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    heroRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };
  const toggleView = (id) => setViews((v) => (v.includes(id) ? v.filter((x) => x !== id) : VIEWS.map((x) => x.id).filter((x) => v.includes(x) || x === id)));

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked: the URL bar already has the link */ }
  };

  // Read-only summary of the applied search
  const chips = [];
  if (filters.cities.length) chips.push({ key: 'cities', text: filters.cities.length <= 3 ? filters.cities.map(title).join(', ') : `${filters.cities.length} cities` });
  else chips.push({ key: 'cities', text: 'All cities' });
  if (filters.startDate || filters.endDate) chips.push({ key: 'sold', text: `Sold ${filters.startDate ? pretty(filters.startDate) : '…'} – ${filters.endDate ? pretty(filters.endDate) : '…'}` });
  if (filters.minPrice || filters.maxPrice) chips.push({ key: 'price', text: filters.minPrice && filters.maxPrice ? `${usd(filters.minPrice)} – ${usd(filters.maxPrice)}` : filters.maxPrice ? `Up to ${usd(filters.maxPrice)}` : `${usd(filters.minPrice)}+` });
  if (filters.builtFrom || filters.builtThrough) chips.push({ key: 'built', text: `Built ${filters.builtFrom ?? '…'} – ${filters.builtThrough ?? '…'}` });

  // Chart data (only meaningful once a result exists)
  const barRows = result ? (filters.cities.length ? result.byCity : result.byCity.slice(0, COMPARE_DEFAULT)) : [];
  const lineCities = result ? result.series.lines.map((l) => l.city) : [];
  const colorOf = useCityColors(lineCities);
  const hiddenLines = lineCities.filter((c) => !colorOf(c)).length;
  const gran = result?.series.granularity === 'month' ? 'month' : 'year';

  // ------------------------------------------------------------ chat
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [asking, setAsking] = useState(false);
  const [tokens, setTokens] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const thread = useRef(null);
  const chatInput = useRef(null);
  const openRef = useRef(false);
  useEffect(() => { openRef.current = chatOpen; }, [chatOpen]);
  useEffect(() => {
    if (!chatOpen) return;
    setUnread(false);
    chatInput.current?.focus();
    const esc = (e) => { if (e.key === 'Escape') setChatOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [chatOpen]);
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
        body: JSON.stringify({
          question: text,
          // What is on screen right now, so "summarize these results" can be answered without a model call.
          context: result && resultFilters ? { filters: resultFilters, charts: views } : null,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        reply = { role: 'bot', error: body.error || 'Chat failed.' };
      } else {
        const used = body.usage?.total_tokens || 0;
        setTokens((t) => t + used);
        reply = { role: 'bot', text: body.answer, applied: body.answered && !!body.result, tokens: used };
        if (body.answered && body.result) {
          // Same filters + same result the dashboard would compute; reveal it like Search does.
          reqId.current++; // drop any search still in flight
          setFilters(body.filters);
          setDraft(body.filters);
          setResult(body.result);
          setResultFilters(body.filters);
          setSearched(true);
          setLoading(false);
          setError('');
          syncUrl(body.filters);
          instant.current = false;
          setScrollTick((t) => t + 1);
          // On phones the bottom sheet would hide the dashboard; the answer stays in the history.
          if (window.matchMedia('(max-width: 760px)').matches) setChatOpen(false);
        }
      }
    } catch {
      reply = { role: 'bot', error: 'Chat is unavailable right now. The filters still work.' };
    } finally {
      setMessages((m) => [...m, reply]);
      if (!openRef.current) setUnread(true);
      setAsking(false);
    }
  }

  const noMatch = !!result && result.count === 0;

  return (
    <div className="app">
      <div ref={heroRef}>
        <Hero meta={meta} draft={draft} setDraft={setDraft} busy={loading} onSearch={() => search(draft)}
          defaults={defaults} onReset={() => setDraft(defaults)} />
      </div>

      {searched && (
        <div className="layout" ref={resultsRef} id="results">
          <main className="main">
            <div className="results-head">
              <div>
                <p className="eyebrow">Results · recorded sales</p>
                <div className="chips" aria-label="Searched filters">
                  {chips.map((c) => <span key={c.key} className="chip">{c.text}</span>)}
                </div>
              </div>
              <div className="topbar-actions">
                <button type="button" className="ghost" onClick={toTop}>Edit search</button>
                <button type="button" className="ghost" onClick={share} disabled={!result}>{copied ? 'Link copied' : 'Copy share link'}</button>
                <button type="button" className="ghost" onClick={() => downloadCsv(result.byCity, 'wake-home-sales-by-city.csv')} disabled={!result?.count}>Export CSV</button>
              </div>
            </div>

            {error && (
              <div className="error" role="alert">
                {error}{' '}
                <button type="button" className="link" onClick={() => search(filters, { jump: 'none' })}>Try again</button>
              </div>
            )}

            {!result && loading && <ResultsSkeleton />}

            {result && (
              <section aria-label="Results" aria-busy={loading} className={loading ? 'results loading' : 'results'}>
                {loading && <p className="searching" role="status">Searching recorded sales…</p>}
                <p className="range">
                  {result.count > 0
                    ? <>Sales recorded <strong>{pretty(result.dateRange.first)}</strong> to <strong>{pretty(result.dateRange.last)}</strong></>
                    : <>No recorded sales match this search</>}
                  <span> · data covers {pretty(result.dataRange.min)} to {pretty(result.dataRange.max)}</span>
                </p>

                {noMatch ? (
                  <div className="card nomatch" role="status">
                    <h2>No recorded sales match</h2>
                    <p>Nothing in the Wake County records fits every filter you chose. Try widening the price range, picking more cities or years, or removing the built-year limits.</p>
                    <button type="button" onClick={toTop}>Edit search</button>
                  </div>
                ) : (
                  <>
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
                  </>
                )}
              </section>
            )}

          <footer className="foot">
            Source: Wake County real estate data, sheet {meta.sheet}. Qualified (flag A) one-family (type 01) sales with a positive price and heated area;
            {' '}{num(meta.count)} properties after cleaning, each with its most recent qualified sale. Prices are not adjusted for inflation.
            Owner names and mailing addresses are not used.
          </footer>
        </main>

        </div>
      )}

      <div className={`chat-widget${chatOpen ? ' open' : ''}`}>
        {chatOpen && <button type="button" className="chat-scrim" aria-label="Close chat" onClick={() => setChatOpen(false)} tabIndex={-1} />}
        <section id="chat-panel" className="chat-panel" role="dialog" aria-label="Emma" hidden={!chatOpen}>
          <div className="chat-head">
            <div>
              <h2>Emma</h2>
              <p className="hint">AI turns your question into filters; every number is calculated from the records, not written by the model.</p>
            </div>
            <button type="button" className="chat-close" aria-label="Close chat" onClick={() => setChatOpen(false)}>×</button>
          </div>
          <div className="thread" ref={thread} aria-live="polite">
            {messages.length === 0 && (
              <div className="examples">
                <div className="msg bot welcome"><p>Hi, I’m Emma. Ask me about Wake County home sales.</p></div>
                <span className="field-label">Try</span>
                {EXAMPLES.map((ex) => <button key={ex} type="button" className="example" onClick={() => ask(ex)} disabled={asking}>{ex}</button>)}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.error ? <p className="error">{m.error}</p> : m.text.split('\n\n').map((p, j) => <p key={j}>{p}</p>)}
                {m.applied && <p className="msg-note">{searched ? 'Dashboard updated to match.' : 'Results are on the dashboard below.'}{m.tokens ? ` · ${num(m.tokens)} tokens` : ''}</p>}
              </div>
            ))}
            {asking && <div className="msg bot typing" aria-label="Thinking"><span /><span /><span /></div>}
          </div>
          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
            <textarea ref={chatInput} rows={2} value={question} maxLength={500} placeholder="e.g. Compare Apex and Cary for homes built after 2015"
              onChange={(e) => setQuestion(e.target.value)} aria-label="Your question"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
            <div className="chat-foot">
              <span className="hint">{tokens ? `${num(tokens)} tokens this session` : 'Enter to send · Shift+Enter for a new line'}</span>
              <button type="submit" disabled={asking || !question.trim()}>{asking ? 'Asking…' : 'Ask'}</button>
            </div>
          </form>
        </section>
        <button type="button" className="chat-fab" aria-expanded={chatOpen} aria-controls="chat-panel" onClick={() => setChatOpen((o) => !o)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
          </svg>
          {chatOpen
            ? <span className="fab-text"><strong>Close</strong></span>
            : <span className="fab-text"><strong>Ask Emma</strong><small>Need help with the sales data?</small></span>}
          {unread && !chatOpen && <span className="fab-dot" aria-label="New answer" />}
        </button>
      </div>
    </div>
  );
}
