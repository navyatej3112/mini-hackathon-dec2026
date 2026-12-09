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

The model (OpenRouter, default `anthropic/claude-haiku-5.5`, override with `OPENROUTER_MODEL`) only translates the question into filters. The server validates them, runs the same `runAnalysis()` the dashboard uses, and writes the answer from the computed numbers. Test questions with expected answers: `tests/chat-cases.json`.

### Deploy on Vercel

Import the repo (framework: Next.js), commit `data/sales.json`, and set `OPENROUTER_API_KEY` (and optionally `OPENROUTER_MODEL`) as environment variables. No other config is needed; `next.config.mjs` bundles the dataset with the functions.
