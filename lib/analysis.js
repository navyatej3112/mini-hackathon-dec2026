// The one analysis function. The dashboard (/api/analyze) and the chat
// (/api/chat) both go through runAnalysis(), so their numbers cannot drift.
import { getData, dateInt } from './data.js';
import { buildInsights } from './insights.js';

const normalize = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

export const ALIASES = {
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
    ...builtRange(d),
  };
}

function builtRange(d) {
  if (!d.hasYearBuilt) return { hasYearBuilt: false, builtMin: null, builtMax: null };
  if (!d.builtRange) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < d.count; i++) {
      const y = d.yearBuilt[i];
      if (!y) continue;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    d.builtRange = { hasYearBuilt: true, builtMin: lo, builtMax: hi };
  }
  return d.builtRange;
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
  const filters = { cities: [], startDate: null, endDate: null, minPrice: null, maxPrice: null, builtFrom: null, builtThrough: null };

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

  const maxYear = new Date().getUTCFullYear() + 1;
  for (const key of ['builtFrom', 'builtThrough']) {
    const v = input[key];
    if (v == null || v === '') continue;
    const n = typeof v === 'string' ? Number(v.trim()) : v;
    if (Number.isInteger(n) && n >= 1700 && n <= maxYear) filters[key] = n;
    else issues.push(`${key} "${v}" is not a year between 1700 and ${maxYear}.`);
  }
  if (filters.builtFrom && filters.builtThrough && filters.builtFrom > filters.builtThrough) {
    issues.push('The "built from" year is after the "built through" year.');
    filters.builtFrom = filters.builtThrough = null;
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

// Price bands for the distribution chart (upper bounds, inclusive).
export const PRICE_BANDS = [
  { label: 'Under $200K', max: 199999 },
  { label: '$200K–300K', max: 299999 },
  { label: '$300K–400K', max: 399999 },
  { label: '$400K–500K', max: 499999 },
  { label: '$500K–650K', max: 649999 },
  { label: '$650K–800K', max: 799999 },
  { label: '$800K–1M', max: 999999 },
  { label: '$1M–1.5M', max: 1499999 },
  { label: '$1.5M+', max: Infinity },
];

// A trend point needs this many sales before its median is shown; thinner
// periods keep their count but plot as a gap rather than a noisy spike.
export const MIN_TREND_SALES = 5;
const SERIES_DEFAULT_CITIES = 5;

const r0 = (v) => (v == null ? null : Math.round(v));
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

// Core computation on already-validated filters.
export function analyze(filters) {
  const d = getData();
  const wanted = filters.cities.length ? new Set(filters.cities.map((c) => d.cities.indexOf(c))) : null;
  const lo = filters.startDate ? dateInt(filters.startDate) : 0;
  const hi = filters.endDate ? dateInt(filters.endDate) : 99999999;
  const minP = filters.minPrice ?? 0;
  const maxP = filters.maxPrice ?? Infinity;
  const builtLo = filters.builtFrom ?? 0;
  const builtHi = filters.builtThrough ?? Infinity;
  const builtOn = filters.builtFrom != null || filters.builtThrough != null;

  const hits = [];
  const prices = [];
  const sqfts = [];
  const ppsf = [];
  const years = [];
  const perCity = new Map();
  const bands = PRICE_BANDS.map(() => 0);
  let first = Infinity;
  let last = -Infinity;
  for (let i = 0; i < d.count; i++) {
    const dt = d.date[i];
    if (dt < lo || dt > hi) continue;
    const p = d.price[i];
    if (p < minP || p > maxP) continue;
    const c = d.city[i];
    if (wanted && !wanted.has(c)) continue;
    const yb = d.yearBuilt[i];
    if (builtOn && (!yb || yb < builtLo || yb > builtHi)) continue;
    hits.push(i);
    const sq = d.sqft[i];
    prices.push(p);
    sqfts.push(sq);
    ppsf.push(p / sq);
    if (yb) years.push(yb);
    if (dt < first) first = dt;
    if (dt > last) last = dt;
    let b = 0;
    while (p > PRICE_BANDS[b].max) b++;
    bands[b]++;
    let g = perCity.get(c);
    if (!g) perCity.set(c, (g = { p: [], s: [], pp: [], y: [] }));
    g.p.push(p);
    g.s.push(sq);
    g.pp.push(p / sq);
    if (yb) g.y.push(yb);
  }

  const total = prices.length;
  const byCity = [...perCity.entries()]
    .map(([c, g]) => ({
      city: d.cities[c],
      count: g.p.length,
      share: total ? g.p.length / total : 0,
      medianPrice: r0(median(g.p)),
      medianSqft: r0(median(g.s)),
      medianPpsf: r2(median(g.pp)),
      medianYearBuilt: r0(median(g.y)),
    }))
    .sort((a, b) => b.count - a.count);
  // Selected cities with zero matches still appear, so a comparison is complete.
  for (const c of filters.cities) {
    if (!byCity.some((r) => r.city === c)) {
      byCity.push({ city: c, count: 0, share: 0, medianPrice: null, medianSqft: null, medianPpsf: null, medianYearBuilt: null });
    }
  }

  const result = {
    count: total,
    medianPrice: r0(median(prices)),
    medianSqft: r0(median(sqfts)),
    medianPpsf: r2(median(ppsf)),
    medianYearBuilt: r0(median(years)),
    dateRange: total ? { first: fmtDate(first), last: fmtDate(last) } : null,
    byCity,
    distribution: PRICE_BANDS.map((b, i) => ({ label: b.label, count: bands[i], share: total ? bands[i] / total : 0 })),
    series: buildSeries(d, hits, first, last, filters, byCity),
    dataRange: { min: d.minDate, max: d.maxDate },
  };
  result.insights = buildInsights(result, filters);
  return result;
}

// Median price, $/sq ft and count per period (month when the matches span
// three years or less, otherwise year) for the charted cities plus everything.
function buildSeries(d, hits, first, last, filters, byCity) {
  if (!hits.length) return { granularity: 'year', periods: [], lines: [], overall: [] };
  const fy = Math.floor(first / 10000);
  const ly = Math.floor(last / 10000);
  const fm = Math.floor(first / 100) % 100;
  const lm = Math.floor(last / 100) % 100;
  const monthSpan = (ly - fy) * 12 + (lm - fm) + 1;
  const monthly = monthSpan <= 36;
  const periods = [];
  if (monthly) {
    for (let k = 0; k < monthSpan; k++) {
      const m0 = fm - 1 + k;
      periods.push(`${fy + Math.floor(m0 / 12)}-${String((m0 % 12) + 1).padStart(2, '0')}`);
    }
  } else {
    for (let y = fy; y <= ly; y++) periods.push(String(y));
  }
  const periodOf = monthly
    ? (dt) => (Math.floor(dt / 10000) - fy) * 12 + (Math.floor(dt / 100) % 100) - fm
    : (dt) => Math.floor(dt / 10000) - fy;

  const cityNames = filters.cities.length
    ? filters.cities
    : byCity.slice(0, SERIES_DEFAULT_CITIES).map((r) => r.city);
  const slot = new Map(cityNames.map((c, k) => [d.cities.indexOf(c), k]));
  const mk = () => periods.map(() => ({ p: [], pp: [] }));
  const buckets = cityNames.map(mk);
  const all = mk();
  for (const i of hits) {
    const k = periodOf(d.date[i]);
    const p = d.price[i];
    const pp = p / d.sqft[i];
    all[k].p.push(p);
    all[k].pp.push(pp);
    const s = slot.get(d.city[i]);
    if (s != null) {
      buckets[s][k].p.push(p);
      buckets[s][k].pp.push(pp);
    }
  }
  const pts = (arr) =>
    arr.map((b) => {
      const enough = b.p.length >= MIN_TREND_SALES;
      return { count: b.p.length, medianPrice: enough ? r0(median(b.p)) : null, medianPpsf: enough ? r2(median(b.pp)) : null };
    });
  return {
    granularity: monthly ? 'month' : 'year',
    periods,
    lines: cityNames.map((city, k) => ({ city, points: pts(buckets[k]) })),
    overall: pts(all),
  };
}

// Validate + analyze. Used by both entry points.
export function runAnalysis(rawFilters) {
  const { filters, issues } = validateFilters(rawFilters);
  return { filters, issues, result: analyze(filters) };
}
