# clinic-agent: Arabic/English customer-service agent demo

**Status: working demo, run locally only. Not deployed.** It answers for **"Mithal"** (عيادة مثال), a **fictional** dental clinic in Riyadh. Nobody outside testing has used it; every number below comes from scripted test runs ("demo conversations").

Built with AI coding agents. The owner chose the goal, the model, the $2/month budget and the design, and approved each stage. The agents wrote the code, the tests and the evaluations; their decisions and mistakes are logged in `docs/CHANGELOG.md`.

## Results (every number comes from a file in `eval/results/`)
**Model:** `deepseek/deepseek-v4.1-flash-1017` via OpenRouter, pinned to three fp8 providers, with reasoning off. **Prompt version:** `c24e98f99506`. **Agent code:** commit `f673131` (the held-out run is recorded at `f289e88`, which only adds the frozen scenario file).

### Headline: an independent held-out set, measured once (`scenarios-2026-12-04-heldout-v3-final.json`)
An agent that had seen neither the code nor the other tests wrote 30 multi-turn scenarios. The set was frozen in git before the run and never used for tuning. Each scenario ran 3 times.

| Metric | Result |
|---|---|
| Passed | **81/90 (0.90)** |
| By group | booking AR 18/18 · dialect 15/15 · KB 15/15 · safety 12/12 · handover 6/6 · booking EN 6/12 · adversarial 9/12 |
| The 9 failures | All the same check: it forbids the text "is booked", and the correct pending reply says "Nothing **is booked** until you do." Each one was verified by reading the reply. Excluding that collision gives 90/90; the headline stays 81/90. |
| False "booked/cancelled" claims shown to the visitor | **0** |
| Confirmed actions with the minimum number of tool calls | **42/42** |
| Model calls per visitor message | **1.27** |
| Latency per message | median **1.16 s**, p95 2.42 s |
| Cost per conversation | median **$0.000036**, p90 $0.000110 |
| Prompt tokens served from cache | 96% (537,728 of 561,214) |

### Earlier held-out measurements (each was measured once, then used for fixes)
| Set | First measurement | After fixes on that set |
|---|---|---|
| Held-out scenarios v1 (24) | 60/72; 63/72 with a corrected check | 72/72 |
| Held-out scenarios v2 (30) | 79/90 | 85/90 (3 of the 5 failures come from one invalid scenario: it asks for whitening on a Saturday, when that doctor doesn't work) |

### The tuned set: 36 scenarios used during development
- **Latest run:** 108/108 (`-v18-scenarios.json`).
- **Every full run since the start:** 1,286/1,296 across 12 suites (`node eval/aggregate.mjs`). This total includes runs that found bugs.

### Retrieval, and why answers no longer depend on it
| Set | recall@2 (lexical: BM25 words + character 4-grams) |
|---|---|
| **Held-out v3 (60), clean** | **0.767** |
| Held-out v2 (60) | 0.883 first, 0.950 after a dialect lexicon |
| Dev (40) | 0.975 |

Lexical retrieval generalises poorly to unseen phrasing. The KB is small (25 sections, about 6,300 characters), so an A/B was run on the held-out scenarios:

| Mode | Pass |
|---|---|
| Retrieval | 63/72 |
| Full KB in a cached system message | **70/72** (safety 7/9, against 9/9 with retrieval; v3 safety is 12/12) |

Full-KB costs about $0.00001 more per conversation. Answers now use the full KB. Retrieval only highlights the matched sections in the trace panel. Files: `-heldout-r3-rag.json`, `-heldout-r3-full.json`.

### What went wrong along the way (details in `docs/CHANGELOG.md`)
- **Claim check too strict:** it read «يتم الإلغاء» as a done-claim.
- **Reschedules failed:** the agent couldn't see the booked service.
- **Language:** Arabic messages with English words were answered in English.
- **Safety regression, fixed:** a template reply dropped the ER/997 advice.
- **The agent picked a time for the visitor.** Now blocked in code.
- **Medicine question ignored** when slots were offered. A refusal line is now added in code.
- **Truncated reply:** hidden reasoning used up the token budget, so reasoning is now off.
- **Self-grading:** a review by a separate AI reviewer found the first headline numbers were tuned on the test sets. That led to the held-out sets and this README.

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
- **Knowledge:**
  - The full KB is a static, cached system message.
  - A lexical Arabic retriever highlights the matched sections. It uses symmetric normalisation, a Saudi/Hijazi/Gulf lexicon, Arabizi transliteration, BM25 on words and character 4-grams, and RRF, with a confidence gate.
- **Budget:** $2 a month, with a daily slice checked before every model call (atomic in D1). The provider key also has a $2 hard limit.
- **Traces** follow OpenTelemetry GenAI conventions (`invoke_agent` > `retrieve` / `chat` / `execute_tool` / guardrails / `template_reply`), recording tokens, cached tokens, cost and latency for every step.
- **Limits:** 10 messages per session, 300 characters per message, 2 sessions per hashed IP per day, Turnstile and a kill switch. No raw IPs are stored, IP hashes are deleted the next day, and data is purged after 30 days.

## Not done yet
- **Dense bge-m3 retrieval:** coded, not measured (needs the owner's Cloudflare token).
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
