// "Summarize these results": answers questions about the results currently on
// screen. No model call. It reuses runAnalysis() (the dashboard's own analysis)
// and the dashboard's "What this shows" sentences (lib/insights.js, carried on
// the analysis result), so the summary can only say what the page shows.
//
// The browser sends the filters that PRODUCED the visible results (not unsaved
// edits in the search bar) and which charts are showing.
import { getMeta, runAnalysis } from './analysis.js';
import { describeFilters, prettyDate } from './answer.js';
import { fixedReply } from './replies.js';
import { hasOutOfScopeSignal } from './scope.js';

export const CHARTS = {
  bar: { label: 'Bar chart (compare cities)', short: 'bar chart', insights: 'compare' },
  line: { label: 'Line chart (trend over time)', short: 'line chart', insights: 'trend' },
  hist: { label: 'Column chart (price distribution)', short: 'column chart', insights: 'distribution' },
  table: { label: 'City table', short: 'table', insights: null },
};
const DASHBOARD_ORDER = ['bar', 'line', 'hist', 'table'];
const DEFAULT_CHARTS = ['bar', 'line'];
const PER_CHART = 2; // bullets per chart in the whole-search summary
const MAX_BULLETS = 5;

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n) => Math.round(n).toLocaleString('en-US');

// ---- recognising a summary request ----
const SUMMARY_VERB = /\b(?:summari[sz]e|summary|recap|sum up|overview)\b/i;
const INSIGHT_WORD = /\b(?:insights?|takeaways?|key findings?|highlights|main points)\b/i;
const SCREEN_TARGET = /\b(?:search|results?|dashboard|charts?|graphs?|screen)\b/i;
const REFERENCE = /\b(?:this|these|my|the|current|visible|on[- ]screen)\b/i;
const BARE_INSIGHTS = /^\s*(?:so,?\s+)?(?:what (?:are|is) (?:the )?)?(?:main |key |top )?(?:insights?|takeaways?|key findings?)[\s?.!]*$/i;
const CHART_REF = /\b(?:this|that|the current|the)\s+(?:chart|graph|plot)\b/i;
const CHART_ASK = /\b(?:what|how|explain|describe|summari[sz]e|tell me|show|mean|say)\b/i;
const MONTH = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

// A question that names a city, year, month or price is a NEW question, not a request to summarize the screen.
function namesNewFilter(q) {
  if (/\b(?:19|20)\d{2}\b|\$\s?\d/.test(q) || MONTH.test(q)) return true;
  const lower = q.toLowerCase();
  return getMeta().cities.some((c) => new RegExp(`\\b${c.toLowerCase().replace(/ /g, '\\s+')}\\b`).test(lower));
}

function namedChart(q) {
  if (/\b(?:bar|comparison|compare cities)\b/i.test(q)) return 'bar';
  if (/\b(?:line|trend)\b/i.test(q)) return 'line';
  if (/\b(?:column|histogram|distribution)\b/i.test(q)) return 'hist';
  if (/\btable\b/i.test(q)) return 'table';
  return null;
}

export function summaryIntent(question) {
  const q = String(question);
  if (hasOutOfScopeSignal(q) || namesNewFilter(q)) return null;
  const chartRef = CHART_REF.test(q) && CHART_ASK.test(q);
  const whole =
    (SUMMARY_VERB.test(q) && SCREEN_TARGET.test(q) && REFERENCE.test(q)) ||
    (INSIGHT_WORD.test(q) && SCREEN_TARGET.test(q) && REFERENCE.test(q)) ||
    BARE_INSIGHTS.test(q);
  if (!chartRef && !whole) return null;
  return { chartRef, named: namedChart(q) };
}

// ---- reading the context the browser sent ----
function readContext(context) {
  if (!context || typeof context !== 'object') return { filters: null, charts: DEFAULT_CHARTS };
  // Only `filters` and `charts` are read. Anything else (e.g. unsaved search-bar edits) is ignored.
  const charts = Array.isArray(context.charts)
    ? DASHBOARD_ORDER.filter((id) => context.charts.includes(id))
    : DEFAULT_CHARTS;
  return { filters: context.filters ?? null, charts };
}

const reply = (kind, answer) => ({ answered: false, kind, answer, decidedBy: 'summary', usage: null });

function statsParagraph(r, filters) {
  const bits = [`${num(r.count)} recorded ${r.count === 1 ? 'sale' : 'sales'}`, `median sale price ${usd(r.medianPrice)}`];
  if (r.medianPpsf != null) bits.push(`median ${usd(r.medianPpsf)}/sq ft`);
  if (r.medianSqft) bits.push(`median heated area ${num(r.medianSqft)} sq ft`);
  if (r.medianYearBuilt) bits.push(`median year built ${r.medianYearBuilt}`);
  return `Summary of your current search (${describeFilters(filters)}): ${bits.join(', ')}. Sales dated ${prettyDate(r.dateRange.first)} to ${prettyDate(r.dateRange.last)}.`;
}

// context: { filters, charts } as sent by the browser. Returns a reply object, or null if the
// question is not a request about the results on screen.
export function summarize(question, context) {
  const intent = summaryIntent(question);
  if (!intent) return null;

  const { filters: sent, charts } = readContext(context);
  if (sent == null) return reply('no_results_yet', fixedReply('no_results_yet'));

  // Validate the applied filters and recompute with the dashboard's own analysis.
  if (typeof sent !== 'object' || Array.isArray(sent)) return reply('invalid_context', fixedReply('invalid_context'));
  const { filters, issues, result } = runAnalysis(sent);
  if (issues.length) return reply('invalid_context', fixedReply('invalid_context'));

  if (result.count === 0) {
    return reply(
      'summary_no_matches',
      `Your current search has no matching sales (${describeFilters(filters)}), so there is nothing to summarize. ` +
        'Try widening the price range, picking more cities or years, or removing the built-year limits.',
    );
  }

  // Which chart(s) does the question mean?
  let chosen = charts;
  if (intent.named) {
    if (!charts.includes(intent.named)) {
      const showing = charts.map((id) => CHARTS[id].short).join(', ');
      return reply(
        'which_chart',
        `The ${CHARTS[intent.named].short} isn’t showing right now. ` +
          (showing ? `The charts on screen are: ${showing}. Ask about one of those, or ask me to summarize the whole search.` : 'No chart is showing; turn one on, or ask me to summarize the whole search.'),
      );
    }
    chosen = [intent.named];
  } else if (intent.chartRef) {
    if (charts.length === 0) return reply('no_chart', fixedReply('no_chart'));
    if (charts.length > 1) {
      const names = charts.map((id) => CHARTS[id].short);
      const list = names.length === 2 ? names.join(' or ') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
      return reply('which_chart', `Which chart do you mean: the ${list}? Ask again with its name, for example “summarize the ${names[0]}”.`);
    }
    chosen = charts; // exactly one chart showing: "this chart" is unambiguous
  }

  const single = chosen.length === 1 && (intent.chartRef || intent.named);
  const bullets = [];
  for (const id of chosen) {
    const key = CHARTS[id].insights;
    const items = key ? result.insights[key] || [] : [];
    bullets.push(...items.slice(0, single ? 4 : PER_CHART));
  }
  const parts = [statsParagraph(result, filters)];
  for (const b of bullets.slice(0, single ? 4 : MAX_BULLETS)) parts.push(`• ${b}`);
  if (!bullets.length) {
    parts.push(
      chosen.length
        ? `The ${chosen.map((id) => CHARTS[id].short).join(' and ')} has no written takeaways; its figures are on screen.`
        : 'No charts are showing, so there are no chart takeaways to add.',
    );
  }
  return reply('summary', parts.join('\n\n'));
}
