import Explorer from './Explorer.js';
import { getMeta, runAnalysis } from '../lib/analysis.js';

export default function Page() {
  const meta = getMeta();
  const year = meta.years[0];
  const initialFilters = { cities: [], startDate: `${year}-01-01`, endDate: `${year}-12-31`, minPrice: null, maxPrice: null };
  const { filters, result } = runAnalysis(initialFilters);
  return <Explorer meta={meta} initialFilters={filters} initialResult={result} />;
}
