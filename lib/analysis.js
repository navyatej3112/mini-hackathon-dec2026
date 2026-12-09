// The one analysis function. The dashboard (/api/analyze) and the chat
// (/api/chat) both go through runAnalysis(), so their numbers cannot drift.
import { getData, dateInt } from './data.js';

const normalize = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

const ALIASES = {
  'FUQUAY VARINA': 'FUQUAY VARINA',
  'FUQUAY': 'FUQUAY VARINA',
  'HOLLY SPRINGS': 'HOLLY SPRINGS',
  'WAKE FOREST': 'WAKE FOREST',
  'WILLOW SPRINGS': 'WILLOW SPRING',
  'WILLOWSPRING': 'WILLOW SPRING',
  'NEW HILL': 'NEW HILL',
};

export function titleCase(s) {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function getMeta() {
  const d = getData();
  const firstYear = Number(d.minDate.slice(0, 4));
  const lastYear = Number(d.maxDate.slice(0, 4));
  const years = [];
  for (let y = lastYear; y >= firstYear; y--) years.push(y);
  return {
    count: d.count,
    minDate: d.minDate,
    maxDate: d.maxDate,
    years,
    source: d.source,
    sheet: d.sheet,
    cities: d.cities.filter((c) => c !== 'UNKNOWN'),
  };
}

export function resolveCity(name) {
  const d = getData();
  const key = normalize(name);
  const hit = ALIASES[key] || key;
  return d.cities.includes(hit) ? hit : null;
}

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

function validPrice(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e10;
}

// Normalises and validates raw filters (from the UI or from the LLM).
// Returns { filters, issues }; issues is empty when everything is usable.
export function validateFilters(input = {}) {
  const issues = [];
  const filters = { cities: [], startDate: null, endDate: null, minPrice: null, maxPrice: null };

  const cities = Array.isArray(input.cities) ? input.cities : input.cities ? [input.cities] : [];
  for (const c of cities) {
    const hit = typeof c === 'string' ? resolveCity(c) : null;
    if (hit) {
      if (!filters.cities.includes(hit)) filters.cities.push(hit);
    } else {
      issues.push(`"${c}" is not a city in the Wake County data.`);
    }
  }

  for (const key of ['startDate', 'endDate']) {
    const v = input[key];
    if (v == null || v === '') continue;
    if (validDate(v)) filters[key] = v;
    else issues.push(`${key} "${v}" is not a valid YYYY-MM-DD date.`);
  }
  if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
    issues.push('The start date is after the end date.');
    filters.startDate = filters.endDate = null;
  }

  for (const key of ['minPrice', 'maxPrice']) {
    const v = input[key];
    if (v == null || v === '') continue;
    const n = typeof v === 'string' ? Number(v.replace(/[$,\s]/g, '')) : v;
    if (validPrice(n)) filters[key] = Math.round(n);
    else issues.push(`${key} "${v}" is not a positive dollar amount.`);
  }
  if (filters.minPrice && filters.maxPrice && filters.minPrice > filters.maxPrice) {
    issues.push('The minimum price is above the maximum price.');
    filters.minPrice = filters.maxPrice = null;
  }
  return { filters, issues };
}

function median(values) {
  const n = values.length;
  if (!n) return null;
  const a = Float64Array.from(values).sort();
  const mid = n >> 1;
  return n % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

const fmtDate = (n) => {
  const s = String(n);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
};

// Core computation on already-validated filters.
export function analyze(filters) {
  const d = getData();
  const wanted = filters.cities.length ? new Set(filters.cities.map((c) => d.cities.indexOf(c))) : null;
  const lo = filters.startDate ? dateInt(filters.startDate) : 0;
  const hi = filters.endDate ? dateInt(filters.endDate) : 99999999;
  const minP = filters.minPrice ?? 0;
  const maxP = filters.maxPrice ?? Infinity;

  const prices = [];
  const sqfts = [];
  const perCity = new Map();
  let first = Infinity;
  let last = -Infinity;
  for (let i = 0; i < d.count; i++) {
    const dt = d.date[i];
    if (dt < lo || dt > hi) continue;
    const p = d.price[i];
    if (p < minP || p > maxP) continue;
    const c = d.city[i];
    if (wanted && !wanted.has(c)) continue;
    prices.push(p);
    sqfts.push(d.sqft[i]);
    if (dt < first) first = dt;
    if (dt > last) last = dt;
    let g = perCity.get(c);
    if (!g) perCity.set(c, (g = { p: [], s: [] }));
    g.p.push(p);
    g.s.push(d.sqft[i]);
  }

  const byCity = [...perCity.entries()]
    .map(([c, g]) => ({
      city: d.cities[c],
      count: g.p.length,
      medianPrice: Math.round(median(g.p)),
      medianSqft: Math.round(median(g.s)),
    }))
    .sort((a, b) => b.count - a.count);
  // Selected cities with zero matches still appear, so a comparison is complete.
  for (const c of filters.cities) {
    if (!byCity.some((r) => r.city === c)) byCity.push({ city: c, count: 0, medianPrice: null, medianSqft: null });
  }

  return {
    count: prices.length,
    medianPrice: prices.length ? Math.round(median(prices)) : null,
    medianSqft: sqfts.length ? Math.round(median(sqfts)) : null,
    dateRange: prices.length ? { first: fmtDate(first), last: fmtDate(last) } : null,
    byCity,
    dataRange: { min: d.minDate, max: d.maxDate },
  };
}

// Validate + analyze. Used by both entry points.
export function runAnalysis(rawFilters) {
  const { filters, issues } = validateFilters(rawFilters);
  return { filters, issues, result: analyze(filters) };
}
