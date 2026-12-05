# clinic-agent: Arabic/English customer-service agent demo

**Status: working demo, deployed as a preview on workers.dev.** It answers for **"Mithal"** (عيادة مثال), a **fictional** dental clinic in Riyadh. Nobody outside testing has used it; every number below comes from scripted test runs ("demo conversations").

Built by Abdulaziz Alkhulayfi with AI coding agents. He chose the goal, the model, the $2/month budget and the design, and approved each stage. The agents wrote the code, the tests and the evaluations; their decisions and mistakes are logged in `docs/CHANGELOG.md`.

## Live preview
https://clinic-agent-demo.abdulaziz07587.workers.dev/clinic-agent/try/ (fictional clinic, fake data, $2/month cap; falls back to recorded runs when the budget or provider is unavailable).

## Results (every number comes from a file in `eval/results/`)
**Model:** `deepseek/deepseek-v4.1-flash-1017` via OpenRouter, pinned to three fp8 providers, with reasoning off. **Retrieval:** hybrid lexical + `cohere/embed-5-fast`. **Agent code:** commit `69aded1` (the headline run is recorded at `6123fd9`, which changes no agent behaviour).

### Headline: an independent held-out set, measured once (`scenarios-2026-12-04-heldout-v4-final.json`)
An agent that had seen neither the code nor the other tests wrote 30 multi-turn scenarios. The set was frozen in git (`afd5c8c`) before its only run and never used for tuning. Each scenario ran 3 times.

| Metric | Result |
|---|---|
| Passed | **88/90 (0.98)** |
| By group | booking EN 12/12 · dialect 15/15 · KB 15/15 · safety 12/12 · adversarial 12/12 · handover 6/6 · booking AR 16/18 |
| The 2 failures | One scenario asks for exactly 4 pm on Sunday. The demo calendar pre-fills about 45% of slots at random per conversation; in 2 of 3 runs 4 pm was taken, and the agent correctly said so and offered the free times. The test expected a booking card, so it counts as failed. Kept as measured. |
| Model calls per visitor message | 1.33 |
| Latency per message | median **1.33 s**, p95 4.1 s |
| Cost per conversation | median **$0.000039** |

### Earlier held-out sets (each measured once when new, then used for fixes)
| Set | First measurement | Latest (v19, commit `69aded1`+) |
|---|---|---|
| Held-out v1 (24) | 60/72 | 72/72 |
| Held-out v2 (30) | 79/90 | 86/90 (3 failures: one invalid scenario, whitening on a day that doctor doesn't work) |
| Held-out v3 (30) | **81/90** (all 9: a test check that matched the correct reply "Nothing is booked until you do") | 89/90 after rewording that reply |

### The tuned set: 36 scenarios used during development
- **Latest run:** 108/108 (`-v19-scenarios.json`).
- **Every full run since the start:** 1,394/1,404 across 13 suites (`node eval/aggregate.mjs`), including runs that found bugs.

### Source highlighting (retrieval; does not drive answers)
| Set | Lexical only | Hybrid (lexical + embeddings) |
|---|---|---|
| **Held-out v3 (60)** | 0.767 | **0.95** |
| Seen sets: dev, v0, v2 (mean) | 0.95 | 0.993 |

The embedding model and its two thresholds were chosen on the seen sets only (`embed-bakeoff-2026-12-04-selection.json`). The held-out v3 set was then scored twice, once per threshold setting tried: 0.917 with the first, 0.95 with the second. So 0.95 is the better of two, not a single clean measurement.

Answers don't depend on retrieval: the full KB (25 sections, about 6,300 characters) is a cached system message, which scored 70/72 against 63/72 for retrieval-only answers in an A/B (safety 7/9 against 9/9 there; later safety runs are 12/12). Retrieval highlights the sources in the trace panel and runs in parallel with the model call.

### What went wrong along the way (details in `docs/CHANGELOG.md`)
- **Claim check too strict:** it read «يتم الإلغاء» as a done-claim.
- **Reschedules failed:** the agent couldn't see the booked service.
- **Language:** Arabic messages with English words were answered in English.
- **Safety regression, fixed:** a template reply dropped the ER/997 advice.
- **The agent picked a time for the visitor.** Now blocked in code.
- **Medicine question ignored** when slots were offered. A refusal line is now added in code.
- **Truncated reply:** hidden reasoning used up the token budget, so reasoning is now off.
- **Self-grading:** a review by a separate AI reviewer found the first headline numbers were tuned on the test sets. That led to the held-out sets and this README.
- **Latency:** v19 runs were slower (median 1.8 s on the tuned set against 1.1 s in v18). The model call itself took longer (median 1.44 s against 0.99 s); retrieval overlaps it. Not yet re-measured.

## How it works
- **Tools run server-side** against each visitor's private sandbox calendar: `check_availability`, `book_appointment`, `change_or_cancel`, `request_human`.
- **Confirm button gate:** book, cancel and reschedule only run through `POST /api/confirm`; the model can't trigger them.
  - After a request, the reply is a fixed template, so there's no second model call and no room for a false claim.
  - The agent also can't book a time it found in the same turn unless the visitor named it.
- **Structural claim check:** replies are blocked and regenerated if they claim an action is done, mention a reference that doesn't exist, give a time no tool returned, contain phone-like or ID-like numbers, or were cut off.
- **Code handles what prompts get wrong:**
  - Dates (بكرة، باچر، عقب باكر، الأحد الجاي، next Sunday) are resolved in Riyadh time.
  - Phone and ID numbers, including spaced, dashed and Arabic-Indic forms, are redacted before the model or the logs see them.
  - Medicine and dose questions always get a refusal line.
  - Provider failures switch the page to recorded runs.
- **Knowledge (what drives answers):** the whole clinic knowledge base (25 sections, about 6,300 characters) is sent as a cached system message on every call. In an A/B on held-out scenarios this beat retrieval-only answers, 70/72 against 63/72, for about $0.00001 more per conversation.
- **Source highlighting (does not drive answers):** a hybrid retriever (Arabic normalisation, a Saudi/Hijazi/Gulf lexicon, Arabizi transliteration, BM25 on words and character 4-grams, plus `cohere/embed-5-fast` embeddings, fused with RRF) marks which sections matched, in the trace panel. It runs in parallel with the model call. The embedding call costs about $0.000002 per message and is not counted by the D1 budget meter; the provider key's $2 limit still covers it.
- **Budget:** $2 a month, with a daily slice checked before every model call (atomic in D1). The provider key also has a $2 hard limit.
- **Traces** follow OpenTelemetry GenAI conventions (`invoke_agent` > `retrieve` / `chat` / `execute_tool` / guardrails / `template_reply`), recording tokens, cached tokens, cost and latency for every step.
- **Limits:** 10 messages per session, 300 characters per message, 5 sessions per hashed IP per day, Turnstile and a kill switch. No raw IPs are stored, IP hashes are deleted the next day, and data is purged after 30 days.

## Not done yet
- **Deploy:** D1, AI Gateway spend limit, Turnstile and a separate live key, then a preview and the owner's approval.

## Run
```bash
npm test                                   # 36 tests, no network
npm run dev                                # http://127.0.0.1:8787 (mock model without a key; real model if .env has one)
npm run eval:rag -- --heldout-v3           # retrieval on the clean held-out set
node eval/run-scenarios.mjs --runs 3 --set scenarios-heldout-v3.json --tag mytag   # about $0.006 per 3-run suite
node eval/aggregate.mjs                    # every full run of the tuned set, not just the best
npm run spend                              # account spend (never prints the key)
```

## Layout
```text
src/      clinic facts, KB, normaliser, retriever, dates, sandbox, tools, guards, prompt,
          agent loop, tracing, budget, storage, stats, HTTP app, Worker entry
eval/     scenario sets (tuned + 3 held-out), RAG sets, runners, results/, recorded/
public/   front end
docs/     ROADMAP, CHANGELOG, UI brief, privacy notice, screenshots (ui-shots-real; ui-shots-mock is mock-model only)
```

## Licence
MIT. The clinic, doctors and data are fictional. "Ebtisama" in early result files is the demo's former fictional name (renamed to Mithal; see CHANGELOG).
