'use client';

import { useMemo, useRef, useState } from 'react';

export const usd = (n) => (n == null ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
export const num = (n) => (n == null ? '—' : Math.round(n).toLocaleString('en-US'));
export const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const periodLabel = (p) => (p.length === 4 ? p : `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`);

export const METRICS = {
  medianPrice: { label: 'Median price', short: 'Median price', fmt: usd, axis: (v) => compactUsd(v) },
  medianPpsf: { label: 'Price per sq ft', short: '$/sq ft', fmt: (v) => (v == null ? '—' : `${usd(v)}/sq ft`), axis: (v) => `$${Math.round(v)}` },
  count: { label: 'Sales count', short: 'Sales', fmt: num, axis: (v) => compactNum(v) },
};

function compactUsd(v) {
  if (v >= 1e6) return `$${+(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}
function compactNum(v) {
  return v >= 1e4 ? `${+(v / 1e3).toFixed(1)}K` : Math.round(v).toLocaleString('en-US');
}

// Clean ticks covering [lo, hi].
function niceTicks(lo, hi, count = 5) {
  if (hi <= lo) hi = lo + 1;
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const start = Math.floor(lo / step) * step;
  const ticks = [];
  for (let v = start; v <= hi + step * 0.001; v += step) ticks.push(+v.toFixed(6));
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

// Categorical slots (reference palette, light). Color follows the city, not its
// rank: a city keeps its slot while it stays on the chart.
const SLOTS = 8;
export function useCityColors(cities) {
  const map = useRef(new Map());
  return useMemo(() => {
    const m = map.current;
    for (const c of [...m.keys()]) if (!cities.includes(c)) m.delete(c);
    for (const c of cities) {
      if (m.has(c)) continue;
      const used = new Set(m.values());
      let s = 0;
      while (used.has(s) && s < SLOTS) s++;
      if (s < SLOTS) m.set(c, s);
    }
    return (c) => (m.has(c) ? `var(--s${m.get(c) + 1})` : null);
  }, [cities.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------------------------------------------------------------- bar chart
export function BarChart({ rows, metric }) {
  const m = METRICS[metric];
  const sorted = [...rows].sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1));
  const max = Math.max(1, ...sorted.map((r) => r[metric] || 0));
  if (!sorted.length) return <p className="empty">Nothing to chart.</p>;
  return (
    <ul className="bars" aria-label={`${m.label} by city`}>
      {sorted.map((r) => (
        <li key={r.city} tabIndex={0}>
          <span className="bar-name">{title(r.city)}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${((r[metric] || 0) / max) * 100}%` }} />
          </span>
          <span className="bar-val">{r.count === 0 ? 'No sales' : m.fmt(r[metric])}</span>
          <span className="tip" role="tooltip">
            <strong>{title(r.city)}</strong>
            <span>{num(r.count)} sales · {(r.share * 100).toFixed(1)}% of total</span>
            <span>Median {usd(r.medianPrice)} · {usd(r.medianPpsf)}/sq ft</span>
            <span>{num(r.medianSqft)} sq ft · built ~{r.medianYearBuilt ?? '—'}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- line chart
const W = 760;
const H = 300;
const PAD = { l: 64, r: 16, t: 12, b: 32 };

export function LineChart({ series, metric, colorOf, showOverall }) {
  const [hover, setHover] = useState(null);
  const wrap = useRef(null);
  const m = METRICS[metric];
  const { periods } = series;
  const lines = series.lines
    .filter((l) => colorOf(l.city))
    .map((l) => ({ key: l.city, name: title(l.city), color: colorOf(l.city), points: l.points }));
  if (showOverall) lines.push({ key: '__all', name: 'All matching sales', color: 'var(--overall)', points: series.overall });

  const val = (p) => (metric === 'count' ? p.count : p[metric]);
  const all = lines.flatMap((l) => l.points.map(val)).filter((v) => v != null);
  if (periods.length < 2 || !all.length) {
    return <p className="empty">Not enough periods to draw a trend. Widen the sale dates.</p>;
  }
  const lo = metric === 'count' ? 0 : Math.min(...all);
  const hi = Math.max(...all);
  const ticks = niceTicks(metric === 'count' ? 0 : lo - (hi - lo) * 0.05, hi);
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i) => PAD.l + (periods.length === 1 ? iw / 2 : (i / (periods.length - 1)) * iw);
  const y = (v) => PAD.t + ih - ((v - y0) / (y1 - y0)) * ih;

  const path = (pts) => {
    let d = '';
    let pen = false;
    pts.forEach((p, i) => {
      const v = val(p);
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const step = Math.max(1, Math.ceil(periods.length / 8));
  const xTicks = periods.map((p, i) => i).filter((i) => i % step === 0 || i === periods.length - 1);
  if (xTicks.length > 1 && xTicks[xTicks.length - 1] - xTicks[xTicks.length - 2] < step / 2) xTicks.splice(xTicks.length - 2, 1);

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((sx - PAD.l) / iw) * (periods.length - 1));
    setHover(Math.max(0, Math.min(periods.length - 1, i)));
  };

  const tipRows = hover == null ? [] : lines
    .map((l) => ({ ...l, v: val(l.points[hover]), n: l.points[hover].count }))
    .sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
  const tipLeft = hover == null ? 0 : (x(hover) / W) * 100;

  return (
    <div className="line-wrap" ref={wrap}>
      <svg viewBox={`0 0 ${W} ${H}`} className="line-svg" role="img"
        aria-label={`${m.label} over time for ${lines.map((l) => l.name).join(', ')}`}
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={PAD.l - 8} y={y(t)} className="axis" textAnchor="end" dominantBaseline="middle">{m.axis(t)}</text>
          </g>
        ))}
        {xTicks.map((i) => (
          <text key={i} x={x(i)} y={H - 10} className="axis" textAnchor="middle">{periodLabel(periods[i])}</text>
        ))}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} className="crosshair" />}
        {lines.map((l) => (
          <path key={l.key} d={path(l.points)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {lines.map((l) => {
          // end dot on the last plotted point
          let i = l.points.length - 1;
          while (i >= 0 && val(l.points[i]) == null) i--;
          return i < 0 ? null : <circle key={l.key} cx={x(i)} cy={y(val(l.points[i]))} r="4" fill={l.color} className="dot" />;
        })}
        {hover != null && lines.map((l) => {
          const v = val(l.points[hover]);
          return v == null ? null : <circle key={l.key} cx={x(hover)} cy={y(v)} r="5" fill={l.color} className="dot" />;
        })}
        <rect x={PAD.l} y={PAD.t} width={iw} height={ih} fill="transparent" />
      </svg>
      {hover != null && (
        <div className="line-tip" style={{ left: `${tipLeft}%`, transform: `translateX(${tipLeft > 60 ? '-105%' : '5%'})` }}>
          <strong>{periodLabel(periods[hover])}</strong>
          {tipRows.map((r) => (
            <span key={r.key} className="tip-row">
              <i style={{ background: r.color }} />{r.name}
              <b>{r.v == null ? (r.n ? `${r.n} sales (too few)` : '—') : m.fmt(r.v)}</b>
            </span>
          ))}
        </div>
      )}
      {lines.length > 1 && (
        <ul className="legend">
          {lines.map((l) => <li key={l.key}><i style={{ background: l.color }} />{l.name}</li>)}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- histogram
export function Histogram({ bins }) {
  const max = Math.max(1, ...bins.map((b) => b.count));
  const peak = bins.findIndex((b) => b.count === max);
  return (
    <div className="hist" role="img" aria-label="Number of sales by price band">
      {bins.map((b, i) => (
        <div key={b.label} className="hist-col" tabIndex={0}>
          <div className="hist-bar-area">
            {i === peak && <span className="hist-cap">{Math.round(b.share * 100)}%</span>}
            <span className="hist-bar" style={{ height: `${(b.count / max) * 100}%` }} />
          </div>
          <span className="hist-label">{b.label}</span>
          <span className="tip" role="tooltip">
            <strong>{b.label}</strong>
            <span>{num(b.count)} sales · {(b.share * 100).toFixed(1)}%</span>
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- table
const COLS = [
  { key: 'city', label: 'City', fmt: title },
  { key: 'count', label: 'Sales', fmt: num },
  { key: 'share', label: 'Share', fmt: (v) => `${(v * 100).toFixed(1)}%` },
  { key: 'medianPrice', label: 'Median price', fmt: usd },
  { key: 'medianPpsf', label: '$/sq ft', fmt: usd },
  { key: 'medianSqft', label: 'Median sq ft', fmt: num },
  { key: 'medianYearBuilt', label: 'Median year built', fmt: (v) => v ?? '—' },
];

export function CityTable({ rows }) {
  const [sort, setSort] = useState({ key: 'count', dir: -1 });
  const sorted = [...rows].sort((a, b) => {
    const va = a[sort.key];
    const vb = b[sort.key];
    if (typeof va === 'string') return va.localeCompare(vb) * sort.dir;
    return ((va ?? -Infinity) - (vb ?? -Infinity)) * sort.dir;
  });
  return (
    <div className="table-scroll">
      <table className="data">
        <thead>
          <tr>
            {COLS.map((c) => (
              <th key={c.key} aria-sort={sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                <button type="button" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : c.key === 'city' ? 1 : -1 }))}>
                  {c.label}{sort.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.city}>{COLS.map((c) => <td key={c.key}>{c.fmt(r[c.key])}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function downloadCsv(rows, name) {
  const head = COLS.map((c) => c.label);
  const body = rows.map((r) => COLS.map((c) => {
    const v = r[c.key];
    if (c.key === 'city') return `"${title(v)}"`;
    if (c.key === 'share') return (v * 100).toFixed(2);
    return v ?? '';
  }));
  const csv = [head, ...body].map((row) => row.join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
