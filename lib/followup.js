// Follow-up questions and relative dates, resolved on the server.
//
//  * The model says whether a question builds on the previous search (followUp)
//    and returns only what CHANGES. mergeFilters() applies that to the filters
//    currently on screen, so nothing else is touched.
//  * Relative dates ("this year", "last 12 months") are enums the model picks;
//    the server turns them into real dates from today's date, so they are never
//    stale and never the model's arithmetic.
//  * "Buying now" budget questions use a recent period of recorded sales.
import { prettyDate } from './answer.js';

export const PERIODS = ['this_year', 'last_year', 'year_to_date', 'last_12_months', 'last_6_months', 'last_3_months', 'recent'];
export const CLEAR_FIELDS = ['cities', 'dates', 'minPrice', 'maxPrice', 'price', 'builtFrom', 'builtThrough', 'builtYears'];
export const CITIES_MODES = ['replace', 'add'];

const BUY_NOW = /\b(?:afford\w*|budget|buy|buying|purchase|purchasing)\b/i;
export const asksAboutBuyingNow = (q) => BUY_NOW.test(String(q));

const iso = (d) => d.toISOString().slice(0, 10);
function addDays(s, n) {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
function shiftMonths(s, n) {
  const [y, m, day] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return iso(t);
}

// today: 'YYYY-MM-DD'. dataMax: the latest recorded sale date.
export function resolvePeriod(period, { today, dataMax }) {
  const y = Number(today.slice(0, 4));
  switch (period) {
    case 'this_year': return { startDate: `${y}-01-01`, endDate: `${y}-12-31`, label: '“This year”' };
    case 'last_year': return { startDate: `${y - 1}-01-01`, endDate: `${y - 1}-12-31`, label: '“Last year”' };
    case 'year_to_date': return { startDate: `${y}-01-01`, endDate: today, label: '“Year to date”' };
    case 'last_12_months':
    case 'last_6_months':
    case 'last_3_months': {
      const n = Number(period.split('_')[1]);
      return { startDate: addDays(shiftMonths(today, -n), 1), endDate: today, label: `“The last ${n} months”` };
    }
    case 'recent': return { startDate: addDays(shiftMonths(dataMax, -12), 1), endDate: dataMax, label: null, recent: true };
    default: throw new Error(`unknown period ${period}`);
  }
}

// One plain sentence saying which dates were used, and whether the data reaches them.
export function periodNote(p, { dataMax, auto = false }) {
  if (p.recent) {
    return `${auto ? 'Because you asked about buying now, I used' : 'I used'} the most recent 12 months of recorded sales (${prettyDate(p.startDate)} to ${prettyDate(p.endDate)}).`;
  }
  let s = `${p.label} is ${prettyDate(p.startDate)} to ${prettyDate(p.endDate)}.`;
  if (p.endDate > dataMax) s += ` The recorded sales run through ${prettyDate(dataMax)}, so later dates have no data yet.`;
  return s;
}

const EMPTY = { cities: [], startDate: null, endDate: null, minPrice: null, maxPrice: null, builtFrom: null, builtThrough: null };

// v: validated model reply (lib/scope.js). base: validated filters on screen, or null.
// Returns { clarify: true } when the question needs a previous search that doesn't exist,
// else { raw, note } where raw is ready for runAnalysis().
export function mergeFilters(v, { base, today, dataMax, question }) {
  const followUp = v.followUp === true;
  if (followUp && !base) return { clarify: true };

  const raw = followUp ? { ...base, cities: [...base.cities] } : { ...EMPTY };
  const c = v.raw;

  if (followUp) {
    const clear = new Set(v.clear);
    if (clear.has('cities')) raw.cities = [];
    if (clear.has('dates')) raw.startDate = raw.endDate = null;
    if (clear.has('price')) raw.minPrice = raw.maxPrice = null;
    if (clear.has('minPrice')) raw.minPrice = null;
    if (clear.has('maxPrice')) raw.maxPrice = null;
    if (clear.has('builtYears')) raw.builtFrom = raw.builtThrough = null;
    if (clear.has('builtFrom')) raw.builtFrom = null;
    if (clear.has('builtThrough')) raw.builtThrough = null;
  }

  if (c.cities.length) raw.cities = followUp && v.citiesMode === 'add' ? [...raw.cities, ...c.cities] : [...c.cities];
  // A new date range replaces the whole previous one.
  if (c.startDate != null || c.endDate != null) {
    raw.startDate = c.startDate;
    raw.endDate = c.endDate;
  }
  for (const k of ['minPrice', 'maxPrice', 'builtFrom', 'builtThrough']) if (c[k] != null) raw[k] = c[k];

  let note = null;
  if (v.period) {
    const p = resolvePeriod(v.period, { today, dataMax });
    raw.startDate = p.startDate;
    raw.endDate = p.endDate;
    // Same wording whether the model or the server chose "recent": say why when it is a buying-now question.
    note = periodNote(p, { dataMax, auto: asksAboutBuyingNow(question) });
  } else if (!raw.startDate && !raw.endDate && asksAboutBuyingNow(question)) {
    // Budget question about buying now, no period given: use recent recorded sales and say so.
    const p = resolvePeriod('recent', { today, dataMax });
    raw.startDate = p.startDate;
    raw.endDate = p.endDate;
    note = periodNote(p, { dataMax, auto: true });
  } else if (raw.endDate && raw.endDate > dataMax) {
    note = `The recorded sales run through ${prettyDate(dataMax)}, so the results stop there.`;
  }
  return { raw, note };
}
