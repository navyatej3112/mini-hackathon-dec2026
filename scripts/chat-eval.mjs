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
import { getMeta, runAnalysis } from '../lib/analysis.js';
import { askQuestion, ChatUnavailable, parseQuestion, publicReply } from '../lib/chat-core.js';
import { fixedReply } from '../lib/replies.js';
import { prettyDate } from '../lib/answer.js';

const spec = JSON.parse(fs.readFileSync(new URL('../tests/chat-cases.json', import.meta.url), 'utf8'));
const REJECTED = new Set(['greeting', 'clarify', 'listings', 'out_of_scope', 'field_unavailable', 'mixed', 'invalid_filters', 'malformed']);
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
    const want = fixedReply(c.kind, { fields: exactText ? c.fields || [] : out.fields || [], asOf: prettyDate(getMeta().maxDate) });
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

// ---------------------------------------------------------------- summary cases
// "Summarize these results": answered from the page's own analysis, no model call.
const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n) => Math.round(n).toLocaleString('en-US');
const summaryAnswers = new Map();

function checkSummary(sc, out) {
  const problems = [];
  const pub = publicReply(out);
  if (out.kind !== sc.kind) problems.push(`kind "${out.kind}" != expected "${sc.kind}"`);
  if (out.decidedBy !== (sc.decidedBy || 'summary')) problems.push(`decided by ${out.decidedBy}, expected ${sc.decidedBy || 'summary'}`);
  if (pub.answered !== false) problems.push('summary/rejection came back as an answer that applies filters');
  if (pub.filters || pub.result) problems.push('reply would change the dashboard selection (carries filters/results)');
  const extra = Object.keys(pub).filter((k) => !REJECT_KEYS.has(k));
  if (extra.length) problems.push(`reply carries extra fields: ${extra.join(', ')}`);
  if (pub.usage) problems.push('a model call was made (usage reported)');

  const a = pub.answer || '';
  if (sc.fixed && a !== fixedReply(sc.fixed)) problems.push(`not the fixed message: ${JSON.stringify(a)}`);
  if (sc.fixedFields && a !== fixedReply(sc.kind, { fields: sc.fixedFields })) problems.push(`not the fixed message: ${JSON.stringify(a)}`);
  for (const frag of sc.includes || []) if (!a.includes(frag)) problems.push(`answer missing "${frag}"`);
  for (const frag of sc.excludes || []) if (a.includes(frag)) problems.push(`answer should not contain "${frag}"`);
  if (sc.sameAnswerAs && a !== summaryAnswers.get(sc.sameAnswerAs)) problems.push(`answer differs from "${sc.sameAnswerAs}" (unsaved edits leaked in?)`);

  if (sc.kind === 'summary') {
    // Recompute exactly what the dashboard shows for the APPLIED filters (same function as /api/analyze).
    const { result: r } = runAnalysis(sc.context.filters);
    const want = [
      `${num(r.count)} recorded ${r.count === 1 ? 'sale' : 'sales'}`,
      `median sale price ${usd(r.medianPrice)}`,
      `median ${usd(r.medianPpsf)}/sq ft`,
      `median heated area ${num(r.medianSqft)} sq ft`,
      `Sales dated ${prettyDate(r.dateRange.first)} to ${prettyDate(r.dateRange.last)}`,
    ];
    for (const w of want) if (!a.includes(w)) problems.push(`summary does not match the displayed results: missing "${w}"`);
    const bullets = a.split('\n\n').filter((l) => l.startsWith('• ')).map((l) => l.slice(2));
    const shownKeys = sc.bulletsFrom || [];
    const allowed = new Set(shownKeys.flatMap((k) => r.insights[k] || []));
    const forbidden = new Set(Object.keys(r.insights).filter((k) => !shownKeys.includes(k)).flatMap((k) => r.insights[k]));
    for (const b of bullets) {
      if (!allowed.has(b)) problems.push(`bullet is not a "What this shows" line for the charts in view: "${b.slice(0, 70)}…"`);
      if (forbidden.has(b) && !allowed.has(b)) problems.push('bullet comes from a chart that is not showing');
    }
    for (const k of shownKeys) if ((r.insights[k] || []).length && !bullets.some((b) => (r.insights[k] || []).includes(b))) problems.push(`no takeaway from the ${k} chart`);
    if (bullets.length > 5) problems.push(`summary is not short: ${bullets.length} bullets`);
    summaryAnswers.set(sc.id, a);
  }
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
  const f = async (_url, init) => {
    f.calls++;
    try { f.requests.push(JSON.parse(init.body)); } catch { /* not JSON */ }
    return { ok: status === 200, status, json: async () => ({ model: 'simulated', usage: { total_tokens: 0 }, choices: [{ message: { content } }] }) };
  };
  f.calls = 0;
  f.requests = [];
  return f;
}

// ---------------------------------------------------------------- conversations
// Multi-turn: carries the filters on screen from turn to turn exactly as the page does
// (an answered turn updates them; a refusal or clarification leaves them alone).
const sortedCities = (f) => ({ ...f, cities: [...f.cities].sort() });
let liveTokens = 0;

async function runConversation(conv, live) {
  const problems = [];
  let screen = conv.startSearch ? runAnalysis(conv.startSearch).filters : null;
  const counts = [];
  for (const [i, t] of conv.turns.entries()) {
    const tag = `turn ${i + 1} “${t.q}”`;
    const context = screen ? { filters: screen, charts: ['bar', 'line'] } : null;
    const model = live ? null : fakeModel(t.model ? JSON.stringify(t.model) : '{"intent":"sales_query"}');
    let out;
    try {
      out = await askQuestion(t.q, live ? { context, today: conv.today } : { fetchImpl: model, apiKey: 'offline-test-key', context, today: conv.today });
    } catch (e) {
      problems.push(`${tag}: ${e.message}`);
      break;
    }
    liveTokens += out.usage?.total_tokens || 0;
    const pub = publicReply(out);
    if (out.kind !== t.kind) problems.push(`${tag}: kind "${out.kind}" != expected "${t.kind}"`);
    if (!live && model.calls !== t.modelCalls) problems.push(`${tag}: model called ${model.calls}x, expected ${t.modelCalls}`);
    if (!live) for (const frag of t.promptIncludes || []) {
      const sys = model.requests[0]?.messages?.[0]?.content || '';
      if (!sys.includes(frag)) problems.push(`${tag}: the model was not shown the previous search (prompt missing ${frag})`);
    }
    if (REJECTED.has(t.kind)) {
      if (pub.answered !== false || pub.filters || pub.result) problems.push(`${tag}: refusal/clarification would change the dashboard`);
      const want = fixedReply(t.kind, { fields: t.fields || [], asOf: prettyDate(getMeta().maxDate) });
      if (pub.answer !== want) problems.push(`${tag}: not the fixed message: ${JSON.stringify(pub.answer)}`);
      counts[i] = null;
      continue; // the context stays as it was
    }
    if (!pub.answered) { problems.push(`${tag}: not answered (${out.kind}) ${JSON.stringify((pub.answer || '').slice(0, 80))}`); counts[i] = null; continue; }
    const want = runAnalysis(t.filters);
    if (JSON.stringify(sortedCities(pub.filters)) !== JSON.stringify(sortedCities(want.filters))) {
      problems.push(`${tag}: filters\n         got:  ${JSON.stringify(pub.filters)}\n         want: ${JSON.stringify(want.filters)}`);
    }
    if (pub.result.count !== want.result.count) problems.push(`${tag}: count ${pub.result.count} != ${want.result.count}`);
    if (!pub.answer.includes(`${num(want.result.count)} recorded sale`) && out.kind === 'answer') problems.push(`${tag}: answer does not state ${num(want.result.count)} sales`);
    if (t.sameCountAs != null && counts[t.sameCountAs] !== pub.result.count) problems.push(`${tag}: count ${pub.result.count} != turn ${t.sameCountAs + 1}'s ${counts[t.sameCountAs]}`);
    for (const frag of t.includes || []) if (!pub.answer.includes(frag)) problems.push(`${tag}: answer missing "${frag}"`);
    for (const frag of t.excludes || []) if (pub.answer.includes(frag)) problems.push(`${tag}: answer should not contain "${frag}"`);
    counts[i] = pub.result.count;
    screen = pub.filters; // the page applies an answered turn to the screen
  }
  return problems;
}

console.log(`\n== ${groups.offline.title}`);
for (const c of spec.cases) {
  const model = fakeModel(c.decidedBy === 'model' ? modelReplyFor(c) : '{"intent":"sales_query"}');
  const out = await askQuestion(c.question, { fetchImpl: model, apiKey: 'offline-test-key', context: c.context });
  const problems = checkReply(c, out);
  if (out.decidedBy !== c.decidedBy) problems.push(`decided by ${out.decidedBy}, expected ${c.decidedBy}`);
  if (c.decidedBy !== 'model' && model.calls !== 0) problems.push(`the model was called for a ${c.decidedBy}-decided question`);
  if (c.decidedBy === 'model' && model.calls !== 1) problems.push(`expected 1 model call, saw ${model.calls}`);
  record('offline', c.id, problems, out.decidedBy);
}
for (const sc of spec.summaryCases) {
  const model = fakeModel('{"intent":"sales_query"}');
  const out = await askQuestion(sc.question, { fetchImpl: model, apiKey: 'offline-test-key', context: sc.context });
  const problems = checkSummary(sc, out);
  if (model.calls !== 0) problems.push(`the model was called (${model.calls}x)`);
  record('offline', `summary: ${sc.id}`, problems, out.decidedBy);
}
for (const conv of spec.conversations) {
  record('offline', `conversation: ${conv.id}`, await runConversation(conv, false), `${conv.turns.length} turns`);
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
      const out = await askQuestion(c.question, { context: c.context });
      tokens += out.usage?.total_tokens || 0;
      record('live', c.id, checkReply(c, out), out.decidedBy);
    } catch (e) {
      record('live', c.id, [e instanceof ChatUnavailable ? `unavailable: ${e.message}` : e.message]);
      if (e instanceof ChatUnavailable) down = true;
    }
  }
  // Summary requests must be answered without OpenRouter even when a key is configured.
  for (const sc of spec.summaryCases) {
    try {
      const out = await askQuestion(sc.question, { context: sc.context });
      tokens += out.usage?.total_tokens || 0;
      record('live', `summary: ${sc.id}`, checkSummary(sc, out), out.decidedBy);
    } catch (e) {
      record('live', `summary: ${sc.id}`, [e.message]);
    }
  }
  // Multi-turn through the real model: filters must carry forward and change only what is asked.
  for (const conv of spec.conversations) {
    if (down) break;
    try {
      record('live', `conversation: ${conv.id}`, await runConversation(conv, true), `${conv.turns.length} turns`);
    } catch (e) {
      record('live', `conversation: ${conv.id}`, [e instanceof ChatUnavailable ? `unavailable: ${e.message}` : e.message]);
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
if (tokens + liveTokens) console.log(`Tokens used by live checks: ${tokens + liveTokens}`);
const failures = Object.values(groups).flatMap((g) => g.items.filter((i) => i.problems.length).map((i) => ({ g: g.title, ...i })));
if (failures.length) {
  console.log('\nFAILURES');
  for (const f of failures) { console.log(`- [${f.g}] ${f.id}`); for (const p of f.problems) console.log(`    ${p}`); }
}
process.exit(failed ? 1 : 0);
