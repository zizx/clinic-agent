# clinic-agent: Arabic/English customer-service agent demo

**Status: in development. Not deployed. No live model has been run yet.** This is a demo for a **fictional** Riyadh dental clinic, "Ebtisama" (عيادة ابتسامة). It has no customers and no users. Plan: `/Users/aziza./Projects/projects-site/_work/arabic-agent-demo/PLAN.md`.

Build method: the owner specifies, reviews and tests; AI coding agents write the code.

## What works now (verified by `npm test`: 27 tests, all passing)
- **Tools run server-side** against each visitor's private sandbox calendar: `check_availability`, `book_appointment`, `change_or_cancel` and `request_human`.
- **Confirm button gate:** booking, cancelling and rescheduling run only through `POST /api/confirm`, and the model cannot trigger them itself. The confirmation message is a template, so it costs no model call.
- **Structural claim check:**
  - replies that claim an action is done are blocked and regenerated;
  - so are invented `EB-NNNN` references, times that did not come from a tool, and phone or ID numbers.
- **Input redaction:** phone and ID numbers are removed before the model or the logs see them.
- **Dates resolved in code,** in Riyadh time: بكرة, الأحد الجاي, next Sunday, ISO dates.
- **Lightweight Arabic RAG inside the Worker:**
  - symmetric normalisation, Saudi synonym map, BM25 on words and character 4-grams, and RRF fusion;
  - optional bge-m3 dense vectors (Workers AI);
  - a confidence gate.
- **Budget: $2 a month,** with a daily slice of $0.07, checked before every model call. The D1 version uses atomic reservations.
- **Traces** follow the OpenTelemetry GenAI span shape (`invoke_agent` > `retrieve` / `chat` / `execute_tool` / guardrails), recording tokens, cached tokens, cost and latency.
- **Public stats endpoint:** aggregates only, never transcripts.
- **Limits and privacy:**
  - 10 messages per session, 300 characters per message, 2 sessions per hashed IP per day, Turnstile and a kill switch;
  - no raw IPs are stored, and data is purged after 30 days.

## Retrieval evaluation (`npm run eval:rag`, 40 question→chunk pairs, recall@2)
| Config | recall@2 |
|---|---|
| A: raw words, no normalisation | 0.575 |
| B: normalised words + Saudi synonyms | 0.85 |
| C: B + character 4-grams, fused (default) | 0.925 |
| D: C + bge-m3 dense | not run yet (needs the owner's Cloudflare token) |

**Caveats, stated honestly:**
- The 40 pairs were written by the same agent that wrote the synonym map, so they are not a held-out test. A held-out set written by someone else is still to do.
- Both Arabizi items fail lexically (0/2).

## Not done yet
- **Live model bake-off:** a Saudi/Gulf slice of AISA-ArabicFC plus the 36 scenarios. This needs the owner's dev key, with a $5 hard limit.
- **Scenario runner** against staging, and the recorded runs.
- **Front end:** the front end is building it (`docs/UI_BRIEF.md`). `public/` is a placeholder.
- **Cloudflare resources:** D1, AI Gateway with the $2/month spend limit, Turnstile and deploy. The owner creates the accounts and keys himself.

## Run
```bash
npm test             # 27 tests, no network
npm run dev          # http://127.0.0.1:8787 with a rule-based mock model (labelled mock/dev-rules)
npm run eval:rag     # retrieval ablation
```

Real model (owner only; put the key in your own shell, never in chat or git):
```bash
LLM_API_KEY=... LLM_MODEL=<model-id> npm run dev
```

## Layout
```text
src/clinic.js     fictional clinic facts (one source for KB + tools)
src/kb.js         knowledge base chunks (AR + EN)
src/normalize.js  Arabic normalisation, tokeniser, synonyms
src/rag.js        hybrid retriever + confidence gate
src/dates.js      Riyadh date resolution
src/sandbox.js    per-visitor calendar
src/tools.js      tool schemas, execution, confirm gate
src/guards.js     input checks, redaction, claim check
src/prompt.js     system prompt (static, cacheable) + per-turn context
src/agent.js      the turn loop with tracing
src/trace.js      OTel-GenAI-shaped spans, cost
src/budget.js     $2/month budget (memory + D1)
src/store.js      sessions, turn logs, IP limits (memory + D1)
src/stats.js      public aggregates
src/app.js        HTTP API
src/worker.js     Cloudflare Worker entry
schema.sql        D1 schema
```
