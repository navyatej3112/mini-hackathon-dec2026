// Chat eval harness.  npm run test:chat
//
// Layer 1 (always runs, no key needed): for each case, push the expected
// filters through the real validate + analyze + answer code and check the
// computed numbers against tests/chat-cases.json. This guards the data, the
// shared analysis function and the answer text.
//
// Layer 2 (runs when OPENROUTER_API_KEY is set, e.g. in .env.local): send each
// question to the model through the real pipeline and check the filters it
// produced (and the unsupported / no-match handling) against the same file.

import fs from 'node:fs';
import { runAnalysis } from '../lib/analysis.js';
import { buildAnswer } from '../lib/answer.js';
import { askQuestion, ChatUnavailable } from '../lib/chat-core.js';

const cases = JSON.parse(fs.readFileSync(new URL('../tests/chat-cases.json', import.meta.url), 'utf8')).cases;
let failures = 0;
const fail = (id, msg) => { failures++; console.log(`  FAIL ${id}: ${msg}`); };

function checkNumbers(c, out) {
  const e = c.expect;
  if (e.count !== undefined && out.result.count !== e.count) fail(c.id, `count ${out.result.count} != ${e.count}`);
  for (const [city, n] of Object.entries(e.byCityCount || {})) {
    const row = out.result.byCity.find((r) => r.city === city);
    if ((row?.count ?? 0) !== n) fail(c.id, `${city} count ${row?.count ?? 0} != ${n}`);
  }
  if (e.medianPrice !== undefined && out.result.medianPrice !== e.medianPrice) fail(c.id, `median ${out.result.medianPrice} != ${e.medianPrice}`);
  for (const frag of e.answerIncludes || []) if (!out.answer.includes(frag)) fail(c.id, `answer missing "${frag}"`);
}

console.log('Layer 1: expected filters -> computed numbers');
for (const c of cases) {
  if (!c.filters) continue;
  const { filters, issues, result } = runAnalysis(c.filters);
  const answer = buildAnswer({ filters, result, unsupported: c.unsupported || [], issues, rankBy: c.rankBy || null });
  const before = failures;
  checkNumbers(c, { result, answer });
  console.log(`${failures === before ? 'ok  ' : 'FAIL'} ${c.id}`);
}

if (!process.env.OPENROUTER_API_KEY) {
  console.log('\nLayer 2 skipped: OPENROUTER_API_KEY is not set (put it in .env.local to run the live model checks).');
} else {
  console.log('\nLayer 2: question -> model -> filters -> numbers');
  let tokens = 0;
  for (const c of cases) {
    const before = failures;
    try {
      const out = await askQuestion(c.question);
      tokens += out.usage?.total_tokens || 0;
      if (c.expectUnanswerable) {
        if (out.answered) fail(c.id, 'expected a refusal but the question was answered');
      } else {
        if (!out.answered) { fail(c.id, 'question was not answered'); continue; }
        const f = out.filters;
        const want = c.filters;
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        if (!same([...f.cities].sort(), [...(want.cities || [])].map((x) => x.toUpperCase()).sort())) fail(c.id, `cities ${f.cities}`);
        for (const k of ['startDate', 'endDate', 'minPrice', 'maxPrice', 'builtFrom', 'builtThrough']) if ((f[k] ?? null) !== (want[k] ?? null)) fail(c.id, `${k} ${f[k]} != ${want[k] ?? null}`);
        if (c.unsupported?.length && !out.unsupported.length) fail(c.id, 'did not flag unavailable data');
        checkNumbers(c, out);
      }
    } catch (e) {
      if (e instanceof ChatUnavailable) { console.log(`  unavailable: ${e.message}`); failures++; break; }
      fail(c.id, e.message);
    }
    console.log(`${failures === before ? 'ok  ' : 'FAIL'} ${c.id}`);
  }
  console.log(`Total tokens used by live checks: ${tokens}`);
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
