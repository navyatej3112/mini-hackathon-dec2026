// Loads the cleaned dataset (data/sales.json, built by scripts/build-data.mjs)
// once per server process and exposes it as typed arrays.
import fs from 'node:fs';
import path from 'node:path';

const dateInt = (s) => Number(s.slice(0, 4)) * 10000 + Number(s.slice(5, 7)) * 100 + Number(s.slice(8, 10));

export function getData() {
  if (globalThis.__wakeSales) return globalThis.__wakeSales;
  const file = path.join(process.cwd(), 'data', 'sales.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const n = raw.count;
  const date = new Int32Array(n);
  for (let i = 0; i < n; i++) date[i] = dateInt(raw.columns.date[i]);
  globalThis.__wakeSales = {
    count: n,
    source: raw.source,
    sheet: raw.sheet,
    builtAt: raw.builtAt,
    minDate: raw.minDate,
    maxDate: raw.maxDate,
    cities: raw.cities,
    city: Uint8Array.from(raw.columns.city),
    date,
    price: Int32Array.from(raw.columns.price),
    sqft: Int32Array.from(raw.columns.sqft),
  };
  return globalThis.__wakeSales;
}

export { dateInt };
