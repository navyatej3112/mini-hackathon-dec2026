// Builds the chat answer from computed numbers only. The model never writes
// figures: it translates the question into filters, this module reports them.
import { titleCase } from './analysis.js';

const usd = (n) => (n == null ? 'n/a' : `$${Math.round(n).toLocaleString('en-US')}`);
const num = (n) => Math.round(n).toLocaleString('en-US');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const prettyDate = (s) => `${MONTHS[Number(s.slice(5, 7)) - 1]} ${Number(s.slice(8, 10))}, ${s.slice(0, 4)}`;

export function describeFilters(f) {
  const parts = [];
  if (f.cities.length) parts.push(f.cities.map(titleCase).join(', '));
  else parts.push('all Wake County cities');
  if (f.startDate && f.endDate) parts.push(`sold ${prettyDate(f.startDate)} to ${prettyDate(f.endDate)}`);
  else if (f.startDate) parts.push(`sold on or after ${prettyDate(f.startDate)}`);
  else if (f.endDate) parts.push(`sold on or before ${prettyDate(f.endDate)}`);
  if (f.minPrice && f.maxPrice) parts.push(`priced ${usd(f.minPrice)} to ${usd(f.maxPrice)}`);
  else if (f.maxPrice) parts.push(`priced at or below ${usd(f.maxPrice)}`);
  else if (f.minPrice) parts.push(`priced at or above ${usd(f.minPrice)}`);
  if (f.builtFrom && f.builtThrough) parts.push(`built ${f.builtFrom}–${f.builtThrough}`);
  else if (f.builtFrom) parts.push(`built in or after ${f.builtFrom}`);
  else if (f.builtThrough) parts.push(`built in or before ${f.builtThrough}`);
  return parts.join(', ');
}

// periodNote: a server-written sentence saying which dates were used (relative dates, "buying now" periods).
export function buildAnswer({ filters, result, rankBy = null, periodNote = null }) {
  const lines = [];

  if (result.count === 0) {
    lines.push(`No recorded sales match: ${describeFilters(filters)}.`);
    lines.push(
      `The data covers qualified one-family sales from ${prettyDate(result.dataRange.min)} to ${prettyDate(result.dataRange.max)}. Try a wider date range, a higher price cap, or other cities.`,
    );
  } else {
    lines.push(
      `${num(result.count)} recorded ${result.count === 1 ? 'sale' : 'sales'} match (${describeFilters(filters)}). ` +
        `Median sale price ${usd(result.medianPrice)}, median heated area ${num(result.medianSqft)} sq ft, ` +
        `sales dated ${prettyDate(result.dateRange.first)} to ${prettyDate(result.dateRange.last)}.`,
    );
    if (result.byCity.length > 1) {
      const rows = [...result.byCity];
      const key = { median_price: 'medianPrice', median_sqft: 'medianSqft' }[rankBy];
      rows.sort((a, b) => (key ? (b[key] ?? -1) - (a[key] ?? -1) : b.count - a.count));
      const shown = filters.cities.length ? rows : rows.slice(0, 5);
      lines.push(
        (filters.cities.length ? 'By city: ' : `Top ${shown.length} cities${key ? ` by ${rankBy.replace('_', ' ')}` : ' by sales'}: `) +
          shown.map((r) => `${titleCase(r.city)} ${num(r.count)} sales, median ${usd(r.medianPrice)}`).join('; ') +
          '.',
      );
    }
    // Computed takeaways (same sentences the dashboard shows), not model text.
    const takeaway = result.insights?.compare?.[0];
    if (takeaway && result.byCity.length > 1) lines.push(`Takeaway: ${takeaway}`);
    const trend = result.insights?.trend?.[0];
    if (trend && result.series?.periods.length >= 6) lines.push(`Trend: ${trend}`);
  }
  // Which dates were used comes right after the headline numbers.
  if (periodNote) lines.splice(1, 0, periodNote);
  return lines.join('\n\n');
}
