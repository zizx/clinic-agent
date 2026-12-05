# clinic-agent

A customer-service agent that speaks Arabic and English, for a fictional dental clinic in Riyadh. It answers questions about the clinic, and it books, cancels and reschedules appointments by calling tools. Every booking waits for the visitor to press a confirm button, and every step of every turn is traced.

**Demo:** https://clinic-agent-demo.abdulaziz07587.workers.dev/clinic-agent/try/

## Stack
- **Runtime:** Cloudflare Workers, with D1 (SQLite) for sessions, traces and rate limits. Plain JavaScript, no framework.
- **Model:** `deepseek/deepseek-v4.1-flash-1017` through any OpenAI-compatible endpoint (OpenRouter), with reasoning off.
- **Embeddings:** `cohere/embed-5-fast`. The chunk vectors are precomputed and bundled with the code.
- **Front end:** static HTML, CSS and JS in `public/`.

## Architecture
```text
message ─▶ input guard ─▶ model ⇄ tools ─▶ claim check ─▶ reply
          (redact, detect   (full KB,      (sandbox       (block + regenerate)
           language,         cached)        calendar)
           flag injection)        ▲
                                  └── retriever (parallel; highlights sources)
book / cancel / reschedule ─▶ pending card ─▶ POST /api/confirm ─▶ done
```

- **Tools** (`src/tools.js`): `check_availability`, `book_appointment`, `change_or_cancel` and `request_human`. They run server-side against a private sandbox calendar for each session.
- **Confirm gate:** a tool that changes a booking only returns a pending card, and the action runs only through `POST /api/confirm`. After a tool request the reply is a fixed template, so there's no second model call and no chance of a false "done" claim.
- **Claim check** (`src/guards.js`): a reply is blocked and regenerated if it:
  - claims an action is done;
  - cites a booking reference that doesn't exist;
  - gives a time that no tool returned;
  - contains a phone-like or ID-like number;
  - was cut off.
- **Deterministic code instead of prompting:**
  - **Dates:** Saudi and Gulf date words (بكرة، باچر، عقب باكر، الأحد الجاي) are resolved in Riyadh time (`src/dates.js`).
  - **Redaction:** phone and ID numbers are removed before the model or the logs see them, including spaced, dashed and Arabic-Indic digits.
  - **Medical safety:** medicine and dose questions always get a refusal line.
- **Knowledge:** the whole knowledge base (25 sections) is a static system message, cached by the provider. In an A/B on held-out scenarios it beat answering from retrieved chunks, 70/72 against 63/72.
- **Retrieval** (`src/rag.js`, `src/normalize.js`): it highlights which sources matched; it doesn't drive the answers. Each step:
  1. **Normalise the Arabic:** alef, ya and ta-marbuta forms, diacritics, tatweel and digits are unified.
  2. **Map dialect and Arabizi:** a Saudi/Hijazi/Gulf lexicon and Arabizi transliteration turn variants into standard forms.
  3. **Score lexically:** BM25 on words and on character 4-grams.
  4. **Score by meaning:** cosine similarity on the bundled embeddings.
  5. **Fuse and gate:** the rankings are combined with reciprocal-rank fusion, and a confidence gate rejects weak matches.

  Retrieval runs in parallel with the model call.
- **Tracing** (`src/trace.js`): it follows the OpenTelemetry GenAI semantic conventions (`invoke_agent` > `retrieve` / `chat` / `execute_tool` / `guardrail.*` / `template_reply`). Each step records tokens, cached tokens, latency and finish reason.
- **Fallback:** if the provider fails, the page switches to recorded runs.

## Evaluation
- **Scenario harness:** multi-turn scenarios with checks on which tools were called and with which arguments, the pending state, the reply language, required and forbidden phrases, and whether the minimum number of calls was used. Each scenario runs 3 times.
- **Held-out sets:** each set was written independently, frozen in git before its first run, and never used for tuning.

| Set | Result |
|---|---|
| Held-out v4, 30 scenarios × 3 runs, measured once | **88/90** |
| Tuned set, 36 scenarios × 3 runs | 108/108 |
| All full runs of the tuned set to date | 1,394/1,404 |
| Retrieval recall@2, held-out questions: lexical / hybrid | 0.767 / 0.95 |

Per message on v4: 1.33 model calls, median latency 1.33 s, median cost per conversation $0.000039. The raw results are in `eval/results/`, and the history of changes is in `docs/CHANGELOG.md`.

## Run
```bash
npm install
npm test                                   # unit and API tests, no network
npm run dev                                # http://127.0.0.1:8787 (mock model without a key)
node eval/run-scenarios.mjs --runs 3 --set scenarios-heldout-v4.json --tag mytag
npm run eval:rag
node eval/aggregate.mjs
node scripts/build-kb-vectors.mjs          # after editing the KB
```
To use the real model, set `LLM_API_KEY` in `.env`.

## Layout
```text
src/      agent loop, prompt, tools, guards, sandbox, dates, normaliser, KB, retriever,
          embeddings, tracing, storage, HTTP app, Worker entry
eval/     scenario and retrieval sets, runners, results/, recorded/
public/   front end
docs/     changelog, roadmap, API examples, screenshots
```

## License
MIT. The clinic, its doctors and all data are fictional.
