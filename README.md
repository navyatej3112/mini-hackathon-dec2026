# Anewgo mini hackathon, December 2026

Welcome to the anewgo.com mini hackathon for December 2026!

## Your project

**Goal:** Tell a story with the public real estate data from the Wake County website.

A copy of the data is available [here](https://storage.googleapis.com/anewgo-bacon/bacon/test/real-estate-data/RealEstData12072026.xlsx). It is one large Excel file (`.xlsx`).

## Prepare the data

The data comes from the real world. Thus, some of it can be:

- Inaccurate
- Missing

Before you tell your story, do these steps:

1. Extract the data from its raw form.
2. Transform the data into a format that supports your story.
3. Load the data into your app.

## Build your app

1. Fork this repo.
2. Build a functional web application that tells your data story.

## Rubrics

1. **Use AI.** Your story should use AI in at least one of these parts: the data pipeline, the backend, or the web application.
2. **Use tokens carefully.** You get a token budget. Divide it between development and the demonstration of the AI features in your app. Show that you use the tokens in a clever way.
3. **Evaluate your agent.** If you build an AI agent, show the eval harness for it.
4. **Add other data (optional).** You can add other data to tell a better story, for example demographic data or geospatial data.
5. **Assessment.** We assess your project on these criteria:
   - Originality
   - Creativity
   - System design
   - How well your team works together

Good luck!

---

## Wake County Home Sales Explorer (the app in this repo)

A one-page Next.js app over the cleaned REALINFO sheet: city / sale-year / max-price filters, sale count, median price, median heated area, a city comparison chart, and an "Ask about Wake County home sales" box.

### Run locally

```bash
npm install
npm run data        # only if data/sales.json is missing or the workbook changed (~90 s)
echo 'OPENROUTER_API_KEY=your-key' > .env.local   # optional; without it chat is off, filters still work
npm run dev         # http://localhost:3000
npm run build && npm start   # production
npm run test:chat   # chat eval (offline layer always; live model layer when the key is set)
```

### Data

`npm run data` streams `RealEstData12072026.xlsx` (sheet `REALINFO`, git-ignored) and keeps qualified (`Disq_and_Qual_flag` A) one-family (`TYPE_AND_USE` 01) rows with `NUMBER_OF_CARDS` 01, a valid sale date, positive price and heated area, deduplicated by `REAL_ESTATE_ID` (latest sale kept). It writes `data/sales.json` (city, date, price, sq ft only; no owner or mailing data) and `data/build-report.json` (filter funnel and test-query diagnostics). City is `PHYSICAL_CITY`.

### Chat

Emma stays inside the sales data, enforced on the server (`lib/scope.js`, `lib/chat-core.js`):

1. A deterministic **gate** refuses clearly out-of-scope, mixed, forecast and unavailable-field questions before any model call (zero tokens).
2. The model (OpenRouter, default `anthropic/claude-haiku-5.5`, override with `OPENROUTER_MODEL`) returns JSON only: an intent plus supported filters and metrics. Unknown keys, wrong types or unsupported metrics count as malformed.
3. Valid filters run through the same `runAnalysis()` the dashboard uses. Replies are either computed from the results or one of the fixed messages in `lib/replies.js`; no model-written text reaches the user. Rejected and malformed requests send no filters, so the dashboard is left as it was.

Questions about the results on screen ("Summarize these results", "What are the main insights from my search?", "What does this chart show?") are answered with no model call. The browser sends the filters that produced the visible results (never unsaved search-bar edits) and which charts are showing; `lib/summary.js` recomputes them with `runAnalysis()` and quotes the same "What this shows" lines (`lib/insights.js`) as the dashboard. With nothing searched it says to run a search first, with zero matches it says so, and with several charts showing it asks which one you mean.

**Follow-ups.** The filters behind the visible results go to the model as the previous search, so "What about last year?", "For that, how many sold?" or "Same but in Cary" change only what was asked and keep the rest (`lib/followup.js`). The model returns just the changed fields, `clearFields` to drop filters, and whether new cities replace or add to the current ones. A clearly new search starts fresh. A follow-up with nothing on screen to refer to gets a short question asking which search is meant.

- **Relative dates** ("this year", "last 6 months") are an enum the model picks and the server resolves from today's date and the data's latest sale date, never from the model's arithmetic. Replies state the range used, and say so when a range runs past the data ("recorded sales run through Nov 30, 2026").
- **Budget questions about buying now** ("What could I afford with $600K in Holly Springs?") with no dates use the most recent 12 months of recorded sales, and the reply names that period.
- **Active listings** are not in the data (it is completed sales), so Emma says so, gives the date the sales run through, and suggests a sales question instead.
- Unrelated questions in the middle of a conversation still get the usual out-of-scope reply.
- Model calls turn off reasoning and cap output at 600 tokens, because hidden reasoning tokens used to truncate the JSON reply.

Tests: `npm run test:chat` runs `tests/chat-cases.json` offline (simulated model, including hostile and malformed model replies) and, when `OPENROUTER_API_KEY` is set in `.env.local`, live through OpenRouter. Offline and live pass counts are reported separately.

### System design

**Core principle: the AI turns a question into filters, and code computes every number.** The dashboard and the chat call the same `runAnalysis()` function, so their figures always agree, and the model never writes text that reaches the user.

```mermaid
flowchart TB
  subgraph OFF["Offline data pipeline (npm run data)"]
    X["RealEstData12072026.xlsx<br/>474,545 rows, 170 MB"] --> B["scripts/build-data.mjs<br/>stream rows, filter, dedupe"]
    B --> S["data/sales.json<br/>328,427 sales, columnar"]
    B --> R["data/build-report.json<br/>filter funnel + diagnostics"]
  end

  subgraph SRV["Next.js server (Node)"]
    D["lib/data.js<br/>load once into typed arrays"] --> A["lib/analysis.js<br/>runAnalysis(): counts, medians,<br/>$/sq ft, trends, price bands"]
    A --> I["lib/insights.js<br/>plain-English takeaways (no AI)"]
    AN["POST /api/analyze"] --> A
    CH["POST /api/chat"] --> P["chat pipeline<br/>lib/chat-core.js"]
    P --> A
  end

  subgraph WEB["Browser"]
    H["Hero search bar"] --> AN
    DB["Dashboard: tiles, bar / line /<br/>distribution / table, CSV, share link"]
    E["Emma chat widget"] --> CH
  end

  S --> D
  AN --> DB
  CH --> E
  CH -. "same filters + result" .-> DB
```

#### Components

| Layer | Files | Responsibility |
|---|---|---|
| Extract / transform / load | `scripts/build-data.mjs` | Streams the workbook row by row (never loads 170 MB at once). Keeps qualified (flag A), one-family (type 01), single-card sales with a valid date, positive price and heated area. Keeps the latest sale per property. Drops owner names and mailing addresses at read time. |
| Data access | `lib/data.js` | Loads `data/sales.json` once per server process into typed arrays (city, date, price, sq ft, year built). |
| Analysis | `lib/analysis.js` | `validateFilters()` + `analyze()`: the only place numbers are computed. Returns totals, per-city rows, a monthly or yearly trend series and price bands. |
| Insights | `lib/insights.js` | Turns a result into "What this shows" sentences (highest vs lowest city, $/sq ft leader, trend, busiest year). Deterministic and free. |
| Chat | `lib/chat-core.js`, `lib/scope.js`, `lib/followup.js`, `lib/summary.js`, `lib/replies.js`, `lib/answer.js` | Scope enforcement, model call, reply validation, follow-ups, relative dates and answer text (see below). |
| API | `app/api/analyze`, `app/api/chat` | Thin route handlers; validation lives in `lib/`. |
| UI | `app/Hero.js`, `app/Explorer.js`, `app/charts.js` | Search bar with inline validation, dashboard, hand-built SVG/HTML charts (no chart library), Emma chat widget. |

#### Chat request flow

Each step can end the request. Only step 4 spends tokens.

| # | Step | Where | Tokens |
|---|---|---|---|
| 1 | Bare greeting gets a fixed reply | `scope.js` `isGreeting` | 0 |
| 2 | "Summarize these results" / "what does this chart show" is answered from the page's own filters by rerunning `runAnalysis()` and quoting `insights.js` | `summary.js` | 0 |
| 3 | Keyword gate: off-topic, mixed, forecast and missing-field questions (bedrooms, ZIP…) get a fixed reply. A Wake County city name or a market word counts as on-topic. | `scope.js` `gateQuestion` | 0 |
| 4 | Model call (OpenRouter, default `anthropic/claude-haiku-5.5`): temperature 0, reasoning off, 600-token cap. Returns **JSON only**: intent, filters, relative-period enum, follow-up flags. Context is the current search filters, not the chat history. | `chat-core.js` `parseQuestion` | ~1–1.4K |
| 5 | Strict schema check: unknown keys, wrong types, values outside the allowed lists → `malformed`. | `scope.js` `validateModelReply` | 0 |
| 6 | Follow-ups merge into the on-screen filters. Relative periods ("last 6 months") become dates using today's date and the data's last sale date, never the model's arithmetic. | `followup.js` | 0 |
| 7 | Filter validation: unknown city, bad date or year rejects the whole request (nothing is silently dropped). | `analysis.js` `validateFilters` | 0 |
| 8 | `runAnalysis()`, then a templated answer filled with computed numbers, plus a takeaway and a trend line. | `analysis.js`, `answer.js` | 0 |
| 9 | `publicReply()` sends filters + result only for answered questions, so a rejected reply can't change the dashboard. | `chat-core.js` | 0 |

#### Design decisions and trade-offs

- **One source of truth.** Chat answers and charts come from the same function and the same result object; an answer that updates the dashboard shows exactly the numbers in the reply.
- **Model output is limited to fixed options, not free text.** The model picks intents, cities, dates and enums; every sentence the user reads is server-owned (`answer.js`, `replies.js`). This removes a whole class of made-up numbers and prompt-injection output.
- **Token budget.** Greetings, result summaries, gated questions, chart insights and all dashboard searches use zero tokens. A real question costs one model call of about 1,000–1,400 tokens, and the chat widget shows tokens per answer and per session. Sending the current filters instead of the conversation keeps every call the same small size.
- **JSON file instead of a database.** The dataset is read-only and 10.7 MB, so it is kept in memory with no infrastructure. Warm queries take about 5 ms for one city and one year, and about 0.25 s for all 328K sales. A refreshed or much larger dataset would move to SQLite or Postgres with indexes on city and date.
- **Honest statistics.** Trend medians need at least 5 sales per period (otherwise a gap). City rankings need at least 20 sales. Prices are not adjusted for inflation, and the UI says so. `build-report.json` records how many rows each cleaning step removed.
- **Deterministic gate before the model.** Cheap and resistant to injection, but a keyword list can wrongly block real questions ("How's the market in Fuquay?" did). Fixed with a city-name check, and the case is now in the eval.
- **Privacy.** Owner and mailing fields never enter the app data. The API key is server-side only (`.env` / `.env.local`, git-ignored).

#### Evaluation

`npm run test:chat` runs `tests/chat-cases.json` in three groups:

| Group | What it checks | Cost |
|---|---|---|
| Offline (simulated model) | Every case through the real pipeline with a fake model. It checks the decision path (greeting / summary / gate / model), exact counts and medians computed from the data, exact fixed-reply text, and 25 hostile or malformed model replies (prose, code, extra keys, wrong types, injected text) that must never reach the screen. **74/74 checks pass.** | 0 tokens, so it runs on every change |
| Live pipeline | The same cases through OpenRouter, exactly as the app runs | Real tokens |
| Live model only | The gate is bypassed, so the model alone must also refuse out-of-scope questions | Real tokens |

Expected values are computed from the data (for example, Apex 2024 under $600K = 1,014 sales, median $471,000), so the eval checks that numbers are correct, not that replies sound plausible.

### Deploy on Vercel

Import the repo (framework: Next.js), commit `data/sales.json`, and set `OPENROUTER_API_KEY` (and optionally `OPENROUTER_MODEL`) as environment variables. No other config is needed; `next.config.mjs` bundles the dataset with the functions.
