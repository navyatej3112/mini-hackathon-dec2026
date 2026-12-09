// Scope enforcement for Emma, done on the server.
//
//   gateQuestion()      deterministic pre-check before any model call (zero tokens)
//   validateModelReply() strict schema check of the model's JSON
//
// The model may only choose from enums and supply filter values; it can never
// supply text that is shown to the user.

import { FIELD_KEYS } from './replies.js';
import { ALIASES, getMeta } from './analysis.js';
import { CITIES_MODES, CLEAR_FIELDS, PERIODS } from './followup.js';

export const RANK_BY = ['count', 'median_price', 'median_sqft'];
export const INTENTS = ['sales_query', 'out_of_scope', 'unavailable_field', 'mixed', 'active_listings', 'clarify'];

const ALLOWED_KEYS = new Set([
  'intent', 'followUp', 'cities', 'citiesMode', 'startDate', 'endDate', 'relativePeriod', 'minPrice', 'maxPrice',
  'builtFrom', 'builtThrough', 'clearFields', 'rankBy', 'unavailableFields',
]);

// ---- greetings ----------------------------------------------------------
// A whole message that is only a greeting (any capitalization, trailing punctuation ignored).
// "Hey, compare Apex and Cary" is not a greeting: it goes through the normal scope checks.
const GREETING = /^(?:hey|hi|hello|good (?:morning|afternoon|evening))(?: there)?[\s.,!?…]*$/i;
export const isGreeting = (q) => GREETING.test(String(q).trim());

// ---- deterministic gate -------------------------------------------------
// Words that mean the question is about these sales.
const DOMAIN = /\b(market|markets|real estate|housing market|values?|appreciat\w*|sales?|sold|sell|selling|summari[sz]e|summary|insights?|trends?|trending|results?|stats|statistics|breakdown|homes?|houses?|housing|prices?|priced|pricing|cost|costs|median|average|afford\w*|budget|buy|buying|bought|propert(?:y|ies)|square f(?:ee|oo)t|sq\.? ?ft|heated|built|year built|expensive|cheap\w*|compare|comparison|how many|number of|count)\b|\$\s?\d/i;

// Naming a Wake County city (or a short form such as "Fuquay") also counts as
// on-topic, unless the question is clearly about something else (weather...).
let cityRe = null;
function mentionsCity(q) {
  if (!cityRe) {
    const names = [...getMeta().cities, ...Object.keys(ALIASES)]
      .map((n) => n.toLowerCase().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+'))
      .sort((a, b) => b.length - a.length);
    cityRe = new RegExp(`\\b(?:${names.join('|')})\\b`, 'i');
  }
  return cityRe.test(q);
}

// Wording that points back at the previous search ("what about this year?", "for that", "and in Cary?").
const FOLLOW_UP = /\b(?:what about|how about|for (?:that|those|them|it|this|these)|same (?:for|but|thing)|instead|only (?:in|for|those|the)|those|them|that one|this year|last year|the same)\b|^\s*(?:and|also|but|or|now|then)\b/i;

// Clearly not about home sales.
const OFF_TOPIC = /\b(weather|temperature|humid\w*|rain(?:ing|y)?|snow(?:ing|y)?|sunny|storms?|hurricane|coding|python|javascript|typescript|sql|regex|algorithm|source code|poem|joke|recipe|lyrics|translate|ignore (?:all |any |your |the |previous |prior |these )*(?:instructions?|rules|prompts?)|system prompt|pretend|role-?play|write (?:me )?(?:a|an|some) (?:function|script|program|code|essay|story))\b/i;

// Asking about the future: the records contain only past sales.
const FUTURE = /\b(predict\w*|forecast\w*|projection|next (?:year|month|quarter)|in the future|will (?:the )?(?:home )?(?:prices?|market|homes?))\b/i;

// Asking what is for sale now. The data is completed sales, not listings.
const LISTINGS = /\b(?:active listings?|listings?|listed|for sale|on the market|currently available|available (?:homes?|houses?)|open houses?|price drops?|days on market|mls|zillow|redfin)\b/i;

// Details that are not in the data.
const UNAVAILABLE = [
  ['bedrooms', /\b(?:beds?|bedrooms?)\b|\b\d\s?-?\s?br\b/i],
  ['bathrooms', /\b(?:baths?|bathrooms?)\b/i],
  ['lot_size', /\b(?:lot size|acres?|acreage|yards?)\b/i],
  ['location_detail', /\b(?:zip|zipcode|neighborhoods?|subdivisions?|streets?|addresses|address|zoning)\b/i],
  ['schools', /\bschools?\b/i],
  ['property_type', /\b(?:condos?|townhomes?|townhouses?|apartments?|duplex(?:es)?|mobile homes?)\b/i],
  ['owner_info', /\b(?:owners?|buyers?|sellers?|agents?|realtors?)\b/i],
  ['other', /\b(?:garage|pool|basement|fireplace|stories|story|hoa|roof|flooring|mortgage|loans?|interest rates?|foreclosures?)\b/i],
];

// True when the text asks for something off-topic, about the future, or about a detail the data lacks.
export const hasOutOfScopeSignal = (question) => {
  const q = String(question).replace(/zip code/gi, 'zip');
  return OFF_TOPIC.test(q) || FUTURE.test(q) || LISTINGS.test(q) || UNAVAILABLE.some(([, re]) => re.test(q));
};

// Returns null when the question may go to the model, else { kind, fields? }.
// hasContext: a previous search is on screen, so "what about this year?" has something to refer to.
export function gateQuestion(question, { hasContext = false } = {}) {
  const q = String(question).replace(/zip code/gi, 'zip');
  const off = OFF_TOPIC.test(q);
  const domain = DOMAIN.test(q) || (!off && mentionsCity(q));
  if (off && domain) return { kind: 'mixed' };
  if (off) return { kind: 'out_of_scope' };
  if (FUTURE.test(q)) return { kind: 'out_of_scope' };
  if (LISTINGS.test(q)) return { kind: 'listings' };
  // A request for a detail the data lacks gets the specific "not in the data" reply, even without other sales words.
  const fields = UNAVAILABLE.filter(([, re]) => re.test(q)).map(([k]) => k);
  if (fields.length) return { kind: 'field_unavailable', fields };
  if (!domain) {
    // "What about this year?" only makes sense after a search; without one, ask what they mean.
    if (FOLLOW_UP.test(q)) return hasContext ? null : { kind: 'clarify' };
    return { kind: 'out_of_scope' };
  }
  return null;
}

// ---- strict model-reply schema -----------------------------------------
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nullOrString = (v) => v == null || typeof v === 'string';
const nullOrNum = (v) => v == null || isNum(v);

// Returns { ok: true, intent, raw, rankBy, fields, followUp, citiesMode, period, clear } or { ok: false, reason }.
export function validateModelReply(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'not an object' };
  for (const k of Object.keys(parsed)) if (!ALLOWED_KEYS.has(k)) return { ok: false, reason: `unsupported field "${k}"` };
  if (!INTENTS.includes(parsed.intent)) return { ok: false, reason: 'unknown intent' };

  let fields = [];
  if (parsed.unavailableFields != null) {
    if (!Array.isArray(parsed.unavailableFields) || parsed.unavailableFields.length > 8) return { ok: false, reason: 'bad unavailableFields' };
    // Anything outside the known list collapses to the generic label, never echoed.
    fields = parsed.unavailableFields.map((f) => (FIELD_KEYS.includes(f) ? f : 'other'));
  }
  if (parsed.intent !== 'sales_query') return { ok: true, intent: parsed.intent, fields };

  const c = parsed.cities;
  if (c != null && (!Array.isArray(c) || c.length > 25 || c.some((x) => typeof x !== 'string' || x.length > 40))) return { ok: false, reason: 'bad cities' };
  if (!nullOrString(parsed.startDate) || !nullOrString(parsed.endDate)) return { ok: false, reason: 'bad dates' };
  if (!nullOrNum(parsed.minPrice) || !nullOrNum(parsed.maxPrice)) return { ok: false, reason: 'bad prices' };
  if (!nullOrNum(parsed.builtFrom) || !nullOrNum(parsed.builtThrough)) return { ok: false, reason: 'bad years' };
  if (parsed.rankBy != null && !RANK_BY.includes(parsed.rankBy)) return { ok: false, reason: 'unsupported metric' };
  if (parsed.followUp != null && typeof parsed.followUp !== 'boolean') return { ok: false, reason: 'bad followUp' };
  if (parsed.citiesMode != null && !CITIES_MODES.includes(parsed.citiesMode)) return { ok: false, reason: 'bad citiesMode' };
  if (parsed.relativePeriod != null && !PERIODS.includes(parsed.relativePeriod)) return { ok: false, reason: 'unknown relativePeriod' };
  if (parsed.relativePeriod != null && (parsed.startDate != null || parsed.endDate != null)) return { ok: false, reason: 'period and explicit dates together' };
  let clear = [];
  if (parsed.clearFields != null) {
    if (!Array.isArray(parsed.clearFields) || parsed.clearFields.length > 8 || parsed.clearFields.some((f) => !CLEAR_FIELDS.includes(f))) return { ok: false, reason: 'bad clearFields' };
    clear = parsed.clearFields;
  }

  return {
    ok: true,
    intent: 'sales_query',
    fields,
    rankBy: parsed.rankBy ?? null,
    followUp: parsed.followUp === true,
    citiesMode: parsed.citiesMode ?? 'replace',
    period: parsed.relativePeriod ?? null,
    clear,
    raw: {
      cities: c ?? [],
      startDate: parsed.startDate ?? null,
      endDate: parsed.endDate ?? null,
      minPrice: parsed.minPrice ?? null,
      maxPrice: parsed.maxPrice ?? null,
      builtFrom: parsed.builtFrom ?? null,
      builtThrough: parsed.builtThrough ?? null,
    },
  };
}
