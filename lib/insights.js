// Plain-language takeaways computed from an analysis result. Deterministic and
// free (no model call): the dashboard shows them under each chart and the chat
// reuses them, so every sentence is backed by the same numbers on screen.

// A city or period needs this many sales before we rank it or quote its median.
export const MIN_RANK_SALES = 20;

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n) => Math.round(n).toLocaleString('en-US');
const pct = (x) => `${Math.round(x * 100)}%`;
const signedPct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 100))}%`;
const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const periodLabel = (p) => (p.length === 4 ? p : `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`);

// With no city selected, the dashboard compares the busiest cities only.
export const COMPARE_DEFAULT = 10;

function compareInsights(result, filters) {
  const out = [];
  const scope = filters.cities.length ? result.byCity : result.byCity.slice(0, COMPARE_DEFAULT);
  const rows = scope.filter((r) => r.count >= MIN_RANK_SALES && r.medianPrice != null);
  const thin = scope.filter((r) => r.count > 0 && r.count < MIN_RANK_SALES).length;

  if (rows.length >= 2) {
    const byPrice = [...rows].sort((a, b) => b.medianPrice - a.medianPrice);
    const top = byPrice[0];
    const low = byPrice[byPrice.length - 1];
    const gap = top.medianPrice / low.medianPrice - 1;
    out.push(
      `${title(top.city)} has the highest median sale price (${usd(top.medianPrice)}), ${pct(gap)} more than ` +
        `${title(low.city)}, the lowest (${usd(low.medianPrice)}).`,
    );

    const byPpsf = [...rows].sort((a, b) => b.medianPpsf - a.medianPpsf);
    const ppsfTop = byPpsf[0];
    if (ppsfTop.city === top.city) {
      out.push(
        `${title(top.city)} also leads on price per square foot (${usd(top.medianPpsf)}/sq ft), so its premium is not just about bigger homes.`,
      );
    } else {
      out.push(
        `Per square foot, ${title(ppsfTop.city)} is the most expensive (${usd(ppsfTop.medianPpsf)}/sq ft); ` +
          `${title(top.city)}'s higher median partly reflects larger homes (median ${num(top.medianSqft)} sq ft vs ${num(ppsfTop.medianSqft)}).`,
      );
    }

    const lead = [...rows].sort((a, b) => b.count - a.count)[0];
    if (lead.share >= 0.3) {
      out.push(`${title(lead.city)} accounts for ${pct(lead.share)} of these sales (${num(lead.count)} of ${num(result.count)}), so it drives the overall median.`);
    }
  } else if (rows.length === 1) {
    const r = rows[0];
    out.push(
      `${title(r.city)}: ${num(r.count)} sales, median ${usd(r.medianPrice)} (${usd(r.medianPpsf)}/sq ft) for a typical ${num(r.medianSqft)} sq ft home` +
        (r.medianYearBuilt ? ` built around ${r.medianYearBuilt}.` : '.') +
        ' Pick another city to compare.',
    );
  }
  if (!filters.cities.length && result.byCity.length > COMPARE_DEFAULT && rows.length >= 2) {
    out.push(`These rankings cover the ${scope.length} cities with the most sales; pick cities to compare others.`);
  }
  if (thin) out.push(`${thin} ${thin === 1 ? 'city has' : 'cities have'} fewer than ${MIN_RANK_SALES} sales here and ${thin === 1 ? 'is' : 'are'} left out of these rankings.`);
  return out;
}

// First and last periods with a reliable median, and the change between them.
function span(points, periods) {
  const ok = points.map((p, i) => (p.count >= MIN_RANK_SALES && p.medianPrice != null ? i : -1)).filter((i) => i >= 0);
  if (ok.length < 2) return null;
  const a = ok[0];
  const b = ok[ok.length - 1];
  let peak = a;
  for (const i of ok) if (points[i].medianPrice > points[peak].medianPrice) peak = i;
  return {
    from: periods[a],
    to: periods[b],
    start: points[a].medianPrice,
    end: points[b].medianPrice,
    change: points[b].medianPrice / points[a].medianPrice - 1,
    peak: periods[peak],
    peakValue: points[peak].medianPrice,
    peakIsEnd: peak === b,
    peakIsStart: peak === a,
  };
}

function trendInsights(result) {
  const s = result.series;
  if (!s || s.periods.length < 2) return [];
  const out = [];
  const all = span(s.overall, s.periods);
  if (all) {
    const dir = all.change >= 0 ? 'rose' : 'fell';
    out.push(
      `The median sale price ${dir} from ${usd(all.start)} in ${periodLabel(all.from)} to ${usd(all.end)} in ${periodLabel(all.to)} ` +
        `(${signedPct(all.change)}, not adjusted for inflation).`,
    );
    const off = all.end / all.peakValue - 1;
    if (!all.peakIsEnd && !all.peakIsStart && off <= -0.01) {
      out.push(`It peaked at ${usd(all.peakValue)} in ${periodLabel(all.peak)}; the latest period is ${pct(Math.abs(off))} below that peak.`);
    }
  }
  const growth = s.lines
    .map((l) => ({ city: l.city, sp: span(l.points, s.periods) }))
    .filter((g) => g.sp)
    .sort((a, b) => b.sp.change - a.sp.change);
  if (growth.length >= 2) {
    const hi = growth[0];
    const lo = growth[growth.length - 1];
    out.push(
      `Among the charted cities, ${title(hi.city)} changed the most (${signedPct(hi.sp.change)} from ${periodLabel(hi.sp.from)}) ` +
        `and ${title(lo.city)} the least (${signedPct(lo.sp.change)} from ${periodLabel(lo.sp.from)}).`,
    );
  }
  let busiest = 0;
  s.overall.forEach((p, i) => { if (p.count > s.overall[busiest].count) busiest = i; });
  if (s.granularity === 'year') out.push(`Sales volume peaked in ${s.periods[busiest]} with ${num(s.overall[busiest].count)} recorded sales.`);
  return out;
}

function distributionInsights(result) {
  if (!result.count) return [];
  const top = [...result.distribution].sort((a, b) => b.count - a.count)[0];
  const lux = result.distribution.filter((b) => /^\$1(M|\.5M)/.test(b.label)).reduce((n, b) => n + b.count, 0);
  const out = [`The most common price band is ${top.label}, with ${pct(top.share)} of sales.`];
  if (lux) out.push(`${(lux / result.count * 100).toFixed(1)}% of these homes sold for $1M or more.`);
  return out;
}

export function buildInsights(result, filters) {
  return {
    compare: compareInsights(result, filters),
    trend: trendInsights(result),
    distribution: distributionInsights(result),
  };
}
