// Cleans the Wake County REALINFO sheet into a compact dataset for the app.
//
//   npm run data                  (reads ./RealEstData12072026.xlsx)
//   npm run data -- path/to/file.xlsx
//
// Streams the workbook row by row (ExcelJS WorkbookReader), so the 170 MB file
// is never loaded whole. Writes:
//   data/sales.json         columnar records the server loads
//   data/build-report.json  filter funnel, field profiles, test-query checks
//
// Owner names and mailing addresses are never read into the output.

import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2] || 'RealEstData12072026.xlsx';
const SHEET = 'REALINFO';
const OUT_DIR = 'data';

if (!fs.existsSync(SRC)) {
  console.error(`Workbook not found: ${SRC}`);
  process.exit(1);
}

const str = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('').trim();
    if (v.result != null) return String(v.result).trim();
    if (v.text != null) return String(v.text).trim();
    if (v instanceof Date) return v.toISOString();
  }
  return String(v).trim();
};
const num = (v) => {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v.result != null) return Number(v.result);
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
// Codes such as "01" can arrive as text or as the number 1.
const code = (v) => {
  const s = str(v);
  return /^\d+$/.test(s) ? String(Number(s)).padStart(2, '0') : s.toUpperCase();
};

// Excel serial day number (1900 date system) -> YYYY-MM-DD, or null.
const MIN_DATE = '1900-01-02';
function saleDate(v) {
  let ms;
  if (v instanceof Date) ms = v.getTime();
  else {
    const n = num(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    ms = Math.round((Math.floor(n) - 25569) * 86400000);
  }
  if (!Number.isFinite(ms)) return null;
  const iso = new Date(ms).toISOString().slice(0, 10);
  return iso;
}

const reader = new ExcelJS.stream.xlsx.WorkbookReader(SRC, {
  sharedStrings: 'cache',
  worksheets: 'emit',
  hyperlinks: 'ignore',
  styles: 'ignore',
  entries: 'ignore',
});

const funnel = {
  rows: 0,
  qualifiedFlagA: 0,
  type01: 0,
  oneCard: 0,
  validDate: 0,
  positivePrice: 0,
  positiveHeatedArea: 0,
  afterDedupe: 0,
};
const profile = { Disq_and_Qual_flag: {}, TYPE_AND_USE: {}, NUMBER_OF_CARDS: {} };
const bump = (o, k) => (o[k] = (o[k] || 0) + 1);
const rejectedDates = { missing: 0, unparseable: 0, beforeMin: 0, inFuture: 0 };
const yearBuiltProfile = { valid: 0, missingOrInvalid: 0 };
const THIS_YEAR = new Date().getUTCFullYear();
// Year_Built: 0 / blank / outside 1700..next year -> 0 ("unknown").
const builtYear = (v) => {
  const n = Math.round(num(v));
  return Number.isFinite(n) && n >= 1700 && n <= THIS_YEAR + 1 ? n : 0;
};

// Loose candidates (before the one-card and dedupe steps) kept only for the
// test-query diagnostics in the build report.
const loose = [];
const byId = new Map();
const today = new Date().toISOString().slice(0, 10);
let col = null;
let sawSheet = false;

for await (const ws of reader) {
  if (ws.name !== SHEET) {
    for await (const _ of ws) { /* drain other sheets */ }
    continue;
  }
  sawSheet = true;
  for await (const row of ws) {
    const vals = row.values;
    if (!col) {
      col = {};
      vals.forEach((h, i) => { if (h != null) col[str(h)] = i; });
      for (const need of ['REAL_ESTATE_ID', 'NUMBER_OF_CARDS', 'Total_sale_Price', 'Total_Sale_Date',
        'HEATED_AREA', 'Disq_and_Qual_flag', 'TYPE_AND_USE', 'PHYSICAL_CITY', 'CITY', 'Year_Built']) {
        if (col[need] == null) throw new Error(`Missing column ${need}`);
      }
      continue;
    }
    funnel.rows++;
    const get = (name) => vals[col[name]];
    const flag = code(get('Disq_and_Qual_flag'));
    const type = code(get('TYPE_AND_USE'));
    const cards = code(get('NUMBER_OF_CARDS'));
    bump(profile.Disq_and_Qual_flag, flag || '(blank)');
    bump(profile.TYPE_AND_USE, type || '(blank)');

    if (flag !== 'A') continue;
    funnel.qualifiedFlagA++;
    if (type !== '01') continue;
    funnel.type01++;
    bump(profile.NUMBER_OF_CARDS, cards || '(blank)');

    const rawDate = get('Total_Sale_Date');
    const date = saleDate(rawDate);
    const price = num(get('Total_sale_Price'));
    const sqft = num(get('HEATED_AREA'));
    const id = str(get('REAL_ESTATE_ID'));
    const city = str(get('PHYSICAL_CITY')).toUpperCase();
    const cityCode = str(get('CITY')).toUpperCase();
    let dateOk = false;
    if (rawDate == null || rawDate === '') rejectedDates.missing++;
    else if (!date) rejectedDates.unparseable++;
    else if (date < MIN_DATE) rejectedDates.beforeMin++;
    else if (date > today) rejectedDates.inFuture++;
    else dateOk = true;

    if (dateOk && price > 0 && sqft > 0) {
      loose.push({ id, cards, city, cityCode, date, price });
    }

    if (cards !== '01') continue;
    funnel.oneCard++;
    if (!dateOk) continue;
    funnel.validDate++;
    if (!(price > 0)) continue;
    funnel.positivePrice++;
    if (!(sqft > 0)) continue;
    funnel.positiveHeatedArea++;

    const rec = {
      id,
      city: city || 'UNKNOWN',
      date,
      price: Math.round(price),
      sqft: Math.round(sqft),
      yearBuilt: builtYear(get('Year_Built')),
      cityCode,
    };
    // Deduplicate by property ID: keep the most recent sale.
    const prev = byId.get(id);
    if (!prev || rec.date > prev.date) byId.set(id, rec);
  }
}

if (!sawSheet) throw new Error(`Sheet ${SHEET} not found in ${SRC}`);
funnel.afterDedupe = byId.size;
for (const r of byId.values()) yearBuiltProfile[r.yearBuilt ? 'valid' : 'missingOrInvalid']++;

const records = [...byId.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
const cities = [...new Set(records.map((r) => r.city))].sort();
const cityIdx = new Map(cities.map((c, i) => [c, i]));
const dates = records.map((r) => r.date);

// Columnar layout keeps the file small; the server rebuilds row objects.
const dataset = {
  source: path.basename(SRC),
  sheet: SHEET,
  builtAt: new Date().toISOString(),
  count: records.length,
  minDate: dates[0],
  maxDate: dates[dates.length - 1],
  cities,
  columns: {
    city: records.map((r) => cityIdx.get(r.city)),
    date: records.map((r) => r.date),
    price: records.map((r) => r.price),
    sqft: records.map((r) => r.sqft),
    yearBuilt: records.map((r) => r.yearBuilt),
  },
};

// ---- Test-query diagnostics: Raleigh vs Cary, <= $500K, 2026-01-01..2026-11-30
const inRange = (d) => d >= '2026-01-01' && d <= '2026-11-30';
const countBy = (rows, key, pricePred) => {
  const out = { RALEIGH: 0, CARY: 0 };
  for (const r of rows) {
    if (!inRange(r.date) || !pricePred(r.price)) continue;
    const k = key(r);
    if (k in out) out[k]++;
  }
  return out;
};
const le500 = (p) => p <= 500000;
const lt500 = (p) => p < 500000;
const codeToCity = { RAL: 'RALEIGH', CAR: 'CARY' };
const oneCardLoose = loose.filter((r) => r.cards === '01');
const uniq = (rows) => {
  const m = new Map();
  for (const r of rows) if (!m.has(r.id) || r.date > m.get(r.id).date) m.set(r.id, r);
  return [...m.values()];
};
const cityCodeProfile = {};
for (const r of records) if (inRange(r.date)) {
  const k = `${r.cityCode || '(blank)'} -> ${r.city}`;
  if (r.city === 'RALEIGH' || r.city === 'CARY' || r.cityCode === 'RAL' || r.cityCode === 'CAR') bump(cityCodeProfile, k);
}

const report = {
  source: SRC,
  builtAt: dataset.builtAt,
  funnel,
  rejectedDatesAmongFlagAType01: rejectedDates,
  yearBuilt: yearBuiltProfile,
  profile,
  output: { count: records.length, minDate: dataset.minDate, maxDate: dataset.maxDate, cities: cities.length },
  testQuery: {
    question: 'Raleigh vs Cary, price <= $500,000, sale dates 2026-01-01 through 2026-11-30',
    app_PHYSICAL_CITY_le500: countBy(records, (r) => r.city, le500),
    variant_PHYSICAL_CITY_lt500: countBy(records, (r) => r.city, lt500),
    variant_CITY_code_le500: countBy(records, (r) => codeToCity[r.cityCode], le500),
    variant_noOneCardFilter_noDedupe: countBy(loose, (r) => r.city, le500),
    variant_noOneCardFilter_deduped: countBy(uniq(loose), (r) => r.city, le500),
    variant_oneCard_noDedupe: countBy(oneCardLoose, (r) => r.city, le500),
    cityCodeVsPhysicalCity2026: cityCodeProfile,
  },
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'sales.json'), JSON.stringify(dataset));
fs.writeFileSync(path.join(OUT_DIR, 'build-report.json'), JSON.stringify(report, null, 2));
const kb = (fs.statSync(path.join(OUT_DIR, 'sales.json')).size / 1024).toFixed(0);
console.log(JSON.stringify(report.funnel, null, 2));
console.log(`Wrote ${records.length} sales (${dataset.minDate} to ${dataset.maxDate}), ${kb} KB -> data/sales.json`);
console.log('Test query:', JSON.stringify(report.testQuery, null, 2));
