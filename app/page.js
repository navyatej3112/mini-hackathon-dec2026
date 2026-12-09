import Explorer from './Explorer.js';
import { getMeta } from '../lib/analysis.js';

export default function Page() {
  // A fresh visit shows only the hero; results are computed when the user searches.
  return <Explorer meta={getMeta()} />;
}
