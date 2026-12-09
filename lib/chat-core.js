// Chat pipeline: question -> (OpenRouter) filters -> validate -> runAnalysis -> answer.
import { getMeta, runAnalysis } from './analysis.js';
import { buildAnswer } from './answer.js';

const MODEL = process.env.OPENROUTER_MODEL || 'anthropic/claude-haiku-5.5';
const MAX_QUESTION = 500;

export class ChatUnavailable extends Error {}

function systemPrompt() {
  const meta = getMeta();
  return `You translate questions about Wake County NC home sales into JSON filters. Reply with one JSON object only, no prose.

Data: qualified one-family sales, ${meta.minDate} to ${meta.maxDate}. Today is ${new Date().toISOString().slice(0, 10)}.
Cities: ${meta.cities.join(', ')}.
Fields per sale: city, sale date, sale price, heated square feet, year built (${meta.builtMin}-${meta.builtMax}). Nothing else exists (no bedrooms, bathrooms, lot size, ZIP, neighborhood, owner, condos/townhomes, listings, forecasts).

JSON shape:
{"answerable":true|false,
 "cities":[city names from the list, [] for all],
 "startDate":"YYYY-MM-DD"|null,"endDate":"YYYY-MM-DD"|null,
 "minPrice":dollars|null,"maxPrice":dollars|null,
 "builtFrom":year|null,"builtThrough":year|null,
 "rankBy":"count"|"median_price"|"median_sqft"|null,
 "unsupported":[short reasons for anything asked that the data cannot filter or report]}

Rules:
- Prices are whole dollars: "$500K"=500000. "at or below/up to X" -> maxPrice X. "under X" -> maxPrice X-1. "at or above X" -> minPrice X. "over X" -> minPrice X+1.
- Year built is inclusive: "built after 2000" -> builtFrom 2001. "new construction"/"built since 2020" -> builtFrom 2020. "homes from the 1990s" -> builtFrom 1990, builtThrough 1999. Sale dates and build years are different filters.
- Dates are inclusive: "January through November 2026" -> 2026-01-01 to 2026-11-30. "in 2025" -> 2025-01-01 to 2025-12-31. "since 2023" -> startDate 2023-01-01 only.
- "compare" or "which city" questions: list the cities named ([] if none named) and set rankBy when a ranking is asked.
- If part of the question needs unavailable data, still fill the supported filters and describe the rest in "unsupported". If nothing is about these sales, set answerable false.
- Never include numbers about results; you do not know them.`;
}

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON in model reply');
  return JSON.parse(text.slice(start, end + 1));
}

export async function parseQuestion(question, { fetchImpl = fetch } = {}) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new ChatUnavailable('OPENROUTER_API_KEY is not set on the server.');
  let res;
  try {
    res = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'X-Title': 'Wake County Home Sales Explorer',
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        max_tokens: 400,
        messages: [
          { role: 'system', content: systemPrompt() },
          { role: 'user', content: question },
        ],
      }),
    });
  } catch (e) {
    throw new ChatUnavailable(`Could not reach OpenRouter (${e.name}).`);
  }
  if (!res.ok) throw new ChatUnavailable(`OpenRouter returned HTTP ${res.status}.`);
  const body = await res.json();
  const text = body?.choices?.[0]?.message?.content;
  if (!text) throw new ChatUnavailable('OpenRouter returned an empty reply.');
  try {
    return { parsed: extractJson(text), usage: body.usage || null, model: body.model || MODEL };
  } catch {
    throw new ChatUnavailable('The model reply was not valid JSON.');
  }
}

// Turns a parsed model reply into a validated analysis + answer. Pure, so the
// eval harness can exercise it without calling the model.
export function answerFromParsed(parsed) {
  const unsupported = Array.isArray(parsed.unsupported) ? parsed.unsupported.filter((s) => typeof s === 'string').slice(0, 5) : [];
  const rankBy = ['count', 'median_price', 'median_sqft'].includes(parsed.rankBy) ? parsed.rankBy : null;
  if (parsed.answerable === false) {
    return {
      answered: false,
      answer:
        'I can only answer questions about Wake County one-family sales: sale count, median sale price and median heated square feet, by city, sale date and price.' +
        (unsupported.length ? ` Not available: ${unsupported.join('; ')}.` : ''),
      unsupported,
    };
  }
  const { filters, issues, result } = runAnalysis({
    cities: parsed.cities,
    startDate: parsed.startDate,
    endDate: parsed.endDate,
    minPrice: parsed.minPrice,
    maxPrice: parsed.maxPrice,
    builtFrom: parsed.builtFrom,
    builtThrough: parsed.builtThrough,
  });
  return {
    answered: true,
    filters,
    result,
    unsupported,
    issues,
    answer: buildAnswer({ filters, result, unsupported, issues, rankBy }),
  };
}

export async function askQuestion(question, opts) {
  const q = String(question || '').trim().slice(0, MAX_QUESTION);
  if (!q) throw new Error('Ask a question first.');
  const { parsed, usage, model } = await parseQuestion(q, opts);
  return { ...answerFromParsed(parsed), parsed, usage, model };
}
