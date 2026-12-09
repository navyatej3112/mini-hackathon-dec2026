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

### Deploy on Vercel

Import the repo (framework: Next.js), commit `data/sales.json`, and set `OPENROUTER_API_KEY` (and optionally `OPENROUTER_MODEL`) as environment variables. No other config is needed; `next.config.mjs` bundles the dataset with the functions.
