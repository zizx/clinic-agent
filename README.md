# clinic-agent: Arabic/English customer-service agent demo

**Status: working demo, run locally only. Not deployed.** It answers for **"Ebtisama"** (عيادة ابتسامة), a **fictional** dental clinic in Riyadh. It has no customers or users; every number below comes from scripted test runs ("demo conversations").

Build method: the owner specifies, reviews and tests; AI coding agents write the code.

## Results (all from files in `eval/results/`)
**Model:** `deepseek/deepseek-v4.1-flash-1017` via OpenRouter, with pinned fp8 routing. **Prompt version:** `9a1c045c06e8`.

### Scenario suite: 36 multi-turn scenarios × 3 runs (`scenarios-2026-12-04-final-r3c.json`)
| Metric | Result |
|---|---|
| Passed | **108/108** |
| By group | booking AR 24/24 · booking EN 12/12 · dialect 15/15 · KB 18/18 · safety 12/12 · adversarial 18/18 · handover 9/9 |
| False "booked/cancelled" claims shown to the visitor | **0** (0 blocked attempts in this run) |
| Confirmed actions done with the minimum number of tool calls | **27/27** |
| Model calls per visitor message | **1.30** |
| Latency per message | median **1.50 s**, p95 3.88 s |
| Cost per conversation | median **$0.000033**, p90 $0.000115 |
| Prompt tokens served from cache | 90% (196,340 of 218,823) |

### Retrieval: recall@2, hybrid lexical (`rag-*-2026-12-04.json`)
| Set | Pairs | recall@2 |
|---|---|---|
| **Held-out v2**: written by an independent agent; misses never inspected | 60 | **0.950** (0.883 before a general dialect lexicon was added) |
| Held-out v0: misses were seen while tuning | 48 | 0.958 |
| Dev: written with the synonym map | 40 | 0.975 |

Ablation on the dev set: raw words 0.575 → normalised words 0.900 → plus character 4-grams 0.975.

### What went wrong along the way, and the fixes (details in `docs/CHANGELOG.md`)
- **Baseline:** 31/36 on one run.
- **Claim check too strict:** it read «يتم الإلغاء» as a done-claim. Fixed with a word boundary.
- **Reschedules failed:** the agent couldn't see the booked service. Fixed by letting it look up availability by booking reference.
- **Mixed Arabic/English messages answered in English:** language detection is now word-level.
- **Safety regression:** a template reply dropped ER/997 advice in an emergency handover. Templates now never replace replies that carry slots, and emergency templates always include the 997 line.

## How it works
- **Tools run server-side** against each visitor's private sandbox calendar: `check_availability`, `book_appointment`, `change_or_cancel`, `request_human`.
- **Confirm button gate:** book, cancel and reschedule only run through `POST /api/confirm`; the model can't trigger them. After a request, the reply is a fixed template ("check the card and press Confirm"), so no second model call is made and there's no room for a false claim.
- **Structural claim check:** replies are blocked and regenerated if they claim an action is done, mention a reference that doesn't exist, give a time that no tool returned, or contain phone or ID numbers.
- **Code, not prompt, handles dates and input safety:** dates (بكرة, الأحد الجاي, next Sunday) are resolved in Riyadh time, and phone or ID numbers are redacted before the model or the logs see them.
- **Arabic RAG inside the Worker:**
  - normalisation applied the same way to queries and chunks;
  - Saudi/Hijazi lexicon, Arabizi transliteration and pronoun-suffix stripping;
  - BM25 on words plus character 4-grams, combined with RRF;
  - a confidence gate, so off-topic questions inject nothing.
- **Budget:** $2 a month, with a daily slice checked before every model call (atomic in D1). The provider key also has a $2 hard limit.
- **Traces** follow OpenTelemetry GenAI conventions (`invoke_agent` > `retrieve` / `chat` / `execute_tool` / guardrails), recording tokens, cached tokens, cost and latency for every step.
- **Limits:** 10 messages per session, 300 characters per message, 2 sessions per hashed IP per day, Turnstile, and a kill switch. No raw IPs are stored, and data is purged after 30 days.

## Not done yet
- **Dense bge-m3 layer:** coded, not yet measured. It needs the owner's Cloudflare token.
- **Front end:** the first pass by the front end is in `public/`. Its screenshots in `docs/ui-shots-mock/` use the rule-based mock model and are labelled as such.
- **Reviews:** copy review by copy review and the review by Reviewer.
- **Deploy:** D1, AI Gateway spend limit, Turnstile, then a preview and the owner's approval.

## Run
```bash
npm test                         # 32 tests, no network
npm run dev                      # http://127.0.0.1:8787 (mock model without a key; real model if .env has one)
npm run eval:rag                 # retrieval ablation; add -- --heldout-v2 for the clean held-out set
node eval/run-scenarios.mjs --runs 3 --tag mytag   # live scenario suite (about $0.006 per 3 runs)
npm run spend                    # account spend (never prints the key)
```

## Layout
```text
src/      clinic facts, KB, normaliser, retriever, dates, sandbox, tools, guards, prompt,
          agent loop, tracing, budget, storage, stats, HTTP app, Worker entry
eval/     scenarios.json + run-scenarios.mjs, RAG sets + rag-eval.mjs, results/, recorded/
public/   front end (the front end)
docs/     ROADMAP, CHANGELOG, UI brief, privacy notice draft
```
