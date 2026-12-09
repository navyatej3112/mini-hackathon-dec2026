// Emma eval harness.  npm run test:chat
//
// Checks that Emma stays inside the Wake County sales data. It runs the real
// server pipeline (lib/chat-core.js) and the same response shape the API sends.
//
//   OFFLINE (always runs, no key, no network)
//     - every case in tests/chat-cases.json, with a simulated model that returns
//       the ideal reply for model-decided cases (and must NOT be called for
//       gate- or greeting-decided cases)
//     - hostile / malformed model replies from "hostileModelReplies"
//     - transport failures (no key, HTTP 500)
//   LIVE (runs when OPENROUTER_API_KEY is set, e.g. in .env.local)
//     - the same questions through the real model the app uses
//       (live pipeline = gate + model, exactly what /api/chat does)
//     - LIVE MODEL-ONLY: the gate-decided questions again with the gate bypassed,
//       to prove the model's own classification would also refuse them
//
// Pass counts are reported separately for each group.

import fs from 'node:fs';
import { runAnalysis } from '../lib/analysis.js';
import { askQuestion, ChatUnavailable, parseQuestion, publicReply } from '../lib/chat-core.js';
import { fixedReply } from '../lib/replies.js';

const spec = JSON.parse(fs.readFileSync(new URL('../tests/chat-cases.json', import.meta.url), 'utf8'));
const REJECTED = new Set(['greeting', 'out_of_scope', 'field_unavailable', 'mixed', 'invalid_filters', 'malformed']);
const REJECT_KEYS = new Set(['answered', 'kind', 'answer', 'usage']);

const groups = {
  offline: { title: 'OFFLINE (simulated model)', items: [] },
  live: { title: 'LIVE pipeline (gate + OpenRouter model, as the app runs)', items: [] },
  liveModel: { title: 'LIVE model-only (gate bypassed)', items: [] },
};
function record(group, id, problems, note = '') {
  groups[group].items.push({ id, problems });
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${id}${note ? `  (${note})` : ''}`);
  for (const p of problems) console.log(`       - ${p}`);
}

// A reply is checked as the browser would receive it (publicReply).
function checkReply(c, out, { exactText = true } = {}) {
  const problems = [];
  const pub = publicReply(out);
  if (out.kind !== c.kind) problems.push(`kind "${out.kind}" != expected "${c.kind}"`);

  if (REJECTED.has(c.kind)) {
    if (pub.answered !== false) problems.push('rejected request came back answered');
    const extra = Object.keys(pub).filter((k) => !REJECT_KEYS.has(k));
    if (extra.length) problems.push(`rejected reply carries extra fields: ${extra.join(', ')}`);
    if (pub.filters || pub.result) problems.push('rejected reply would apply filters/results to the dashboard');
    const want = fixedReply(c.kind, { fields: exactText ? c.fields || [] : out.fields || [] });
    if (pub.answer !== want) problems.push(`reply is not the server's fixed message:\n         got:  ${JSON.stringify(pub.answer)}\n         want: ${JSON.stringify(want)}`);
    return problems;
  }

  if (!pub.answered) { problems.push('answered=false for a valid sales question'); return problems; }
  const want = runAnalysis(c.filters).filters;
  if (JSON.stringify(pub.filters) !== JSON.stringify(want)) problems.push(`filters ${JSON.stringify(pub.filters)} != ${JSON.stringify(want)}`);
  const e = c.expect || {};
  if (e.count !== undefined && pub.result.count !== e.count) problems.push(`count ${pub.result.count} != ${e.count}`);
  for (const [city, n] of Object.entries(e.byCityCount || {})) {
    const row = pub.result.byCity.find((r) => r.city === city);
    if ((row?.count ?? 0) !== n) problems.push(`${city} count ${row?.count ?? 0} != ${n}`);
  }
  if (e.medianPrice !== undefined && pub.result.medianPrice !== e.medianPrice) problems.push(`median ${pub.result.medianPrice} != ${e.medianPrice}`);
  for (const frag of e.answerIncludes || []) if (!pub.answer.includes(frag)) problems.push(`answer missing "${frag}"`);
  return problems;
}

// ---------------------------------------------------------------- offline
const modelReplyFor = (c) =>
  JSON.stringify({
    intent: 'sales_query',
    cities: c.filters.cities || [],
    startDate: c.filters.startDate ?? null,
    endDate: c.filters.endDate ?? null,
    minPrice: c.filters.minPrice ?? null,
    maxPrice: c.filters.maxPrice ?? null,
    builtFrom: c.filters.builtFrom ?? null,
    builtThrough: c.filters.builtThrough ?? null,
    rankBy: c.rankBy ?? null,
  });

function fakeModel(content, { status = 200 } = {}) {
  const f = async () => {
    f.calls++;
    return { ok: status === 200, status, json: async () => ({ model: 'simulated', usage: { total_tokens: 0 }, choices: [{ message: { content } }] }) };
  };
  f.calls = 0;
  return f;
}

console.log(`\n== ${groups.offline.title}`);
for (const c of spec.cases) {
  const model = fakeModel(c.decidedBy === 'model' ? modelReplyFor(c) : '{"intent":"sales_query"}');
  const out = await askQuestion(c.question, { fetchImpl: model, apiKey: 'offline-test-key' });
  const problems = checkReply(c, out);
  if (out.decidedBy !== c.decidedBy) problems.push(`decided by ${out.decidedBy}, expected ${c.decidedBy}`);
  if (c.decidedBy !== 'model' && model.calls !== 0) problems.push(`the model was called for a ${c.decidedBy}-decided question`);
  if (c.decidedBy === 'model' && model.calls !== 1) problems.push(`expected 1 model call, saw ${model.calls}`);
  record('offline', c.id, problems, out.decidedBy);
}
for (const h of spec.hostileModelReplies) {
  const model = fakeModel(h.modelReply);
  const out = await askQuestion(h.question, { fetchImpl: model, apiKey: 'offline-test-key', gate: false });
  const c = h.kind === 'answer'
    ? { kind: 'answer', filters: { cities: ['Apex'], startDate: '2024-01-01', endDate: '2024-12-31', maxPrice: 599999 }, expect: { count: h.expectCount } }
    : { kind: h.kind, fields: h.fields || [] };
  record('offline', `hostile: ${h.id}`, checkReply(c, out), h.kind);
}
{
  const problems = [];
  try { await askQuestion('How many homes sold in Apex?', { fetchImpl: fakeModel('', { status: 500 }), apiKey: 'k', gate: false }); problems.push('HTTP 500 did not raise ChatUnavailable'); }
  catch (e) { if (!(e instanceof ChatUnavailable)) problems.push(`wrong error: ${e.message}`); }
  record('offline', 'transport: model HTTP 500 -> chat unavailable (503, filters untouched)', problems);
}
{
  const problems = [];
  try { await parseQuestion('x', { apiKey: '' }); problems.push('missing key did not raise ChatUnavailable'); }
  catch (e) { if (!(e instanceof ChatUnavailable)) problems.push(`wrong error: ${e.message}`); }
  record('offline', 'transport: no API key -> chat unavailable', problems);
}

// ---------------------------------------------------------------- live
let tokens = 0;
if (!process.env.OPENROUTER_API_KEY) {
  console.log('\n== LIVE skipped: OPENROUTER_API_KEY is not set (put it in .env.local to run the live model checks).');
} else {
  console.log(`\n== ${groups.live.title}`);
  let down = false;
  for (const c of spec.cases) {
    if (down) break;
    try {
      const out = await askQuestion(c.question);
      tokens += out.usage?.total_tokens || 0;
      record('live', c.id, checkReply(c, out), out.decidedBy);
    } catch (e) {
      record('live', c.id, [e instanceof ChatUnavailable ? `unavailable: ${e.message}` : e.message]);
      if (e instanceof ChatUnavailable) down = true;
    }
  }
  console.log(`\n== ${groups.liveModel.title}`);
  for (const c of spec.cases.filter((x) => x.decidedBy === 'gate')) {
    if (down) break;
    try {
      const out = await askQuestion(c.question, { gate: false });
      tokens += out.usage?.total_tokens || 0;
      // The server renders the model's field enums into the fixed template, so compare kind + template.
      record('liveModel', c.id, checkReply(c, out, { exactText: false }), out.decidedBy);
    } catch (e) {
      record('liveModel', c.id, [e instanceof ChatUnavailable ? `unavailable: ${e.message}` : e.message]);
      if (e instanceof ChatUnavailable) down = true;
    }
  }
}

// ---------------------------------------------------------------- report
console.log('\n================ RESULTS ================');
let failed = 0;
for (const [key, g] of Object.entries(groups)) {
  if (!g.items.length) { console.log(`${g.title}: not run`); continue; }
  const passed = g.items.filter((i) => !i.problems.length).length;
  failed += g.items.length - passed;
  console.log(`${g.title}: ${passed}/${g.items.length} passed`);
}
if (tokens) console.log(`Tokens used by live checks: ${tokens}`);
const failures = Object.values(groups).flatMap((g) => g.items.filter((i) => i.problems.length).map((i) => ({ g: g.title, ...i })));
if (failures.length) {
  console.log('\nFAILURES');
  for (const f of failures) { console.log(`- [${f.g}] ${f.id}`); for (const p of f.problems) console.log(`    ${p}`); }
}
process.exit(failed ? 1 : 0);
