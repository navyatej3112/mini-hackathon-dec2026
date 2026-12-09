// Fixed replies. Emma never shows model-written text: every reply is either
// computed from the data (lib/answer.js) or one of these server-owned messages.

export const KINDS = ['greeting', 'clarify', 'listings', 'summary', 'no_results_yet', 'summary_no_matches', 'which_chart', 'no_chart', 'invalid_context', 'answer', 'no_matches', 'out_of_scope', 'field_unavailable', 'mixed', 'invalid_filters', 'malformed'];

export const FIELD_LABELS = {
  bedrooms: 'bedroom counts',
  bathrooms: 'bathroom counts',
  lot_size: 'lot size or yard details',
  location_detail: 'ZIP, neighborhood or street-level location',
  property_type: 'property type (condos, townhomes and similar)',
  owner_info: 'owner, buyer or agent information',
  schools: 'school information',
  other: 'that detail',
};
export const FIELD_KEYS = Object.keys(FIELD_LABELS);

const CAN_DO = 'It has city, sale date, sale price, heated square feet and year built, so I can filter and compare on those.';
const EXAMPLE = 'Try: “Compare Raleigh and Cary at or below $500K in 2026.”';

// asOf: the date the sales data runs through, spelled out ("Nov 30, 2026"), for the listings reply.
export function fixedReply(kind, { fields = [], asOf = '' } = {}) {
  switch (kind) {
    case 'clarify':
      return 'Which search do you mean? Tell me a city, a time period or a budget, for example “How many homes sold in Cary in 2025?”';
    case 'listings':
      return `I don’t have active listings. The Wake County data is a record of completed one-family sales${asOf ? ` (qualified sales through ${asOf})` : ''}, so I can’t say what is for sale right now. I can show what homes recently sold for. Try: “What could I buy for $450K in Apex?”`;
    case 'greeting':
      return 'Hey, I’m Emma! I can help you compare Wake County home sales. Try asking about a city, a budget, or a year.';
    case 'no_results_yet':
      return 'Run a search first and I can summarize the results.';
    case 'invalid_context':
      return 'I couldn’t read the filters behind your current results, so I can’t summarize them. Run your search again and ask once more.';
    case 'no_chart':
      return 'No chart is showing right now. Turn on a chart in the results and ask again, or ask me to summarize the whole search.';
    case 'out_of_scope':
      return `I can only answer questions about Wake County one-family home sales: how many sold, median sale price and median heated area, by city, sale date, price and year built. ${EXAMPLE}`;
    case 'field_unavailable': {
      const labels = [...new Set(fields.filter((f) => FIELD_LABELS[f]).map((f) => FIELD_LABELS[f]))];
      const what = labels.length ? labels.join(' and ') : FIELD_LABELS.other;
      return `The Wake County sales data I use doesn’t include ${what}. ${CAN_DO}`;
    }
    case 'mixed':
      return `Your message mixes a sales question with something else. Please stick to the Wake County sales question and ask it on its own. ${EXAMPLE}`;
    case 'invalid_filters':
      return `I couldn’t match that to the sales data. I can filter by Wake County cities, sale dates, prices and year built that exist in the records. I haven’t changed your filters. ${EXAMPLE}`;
    case 'malformed':
      return 'I couldn’t read that request reliably, so I haven’t changed anything. Your dashboard filters are as they were. Please try rephrasing your question.';
    default:
      throw new Error(`No fixed reply for kind "${kind}"`);
  }
}
