# Changelog

## 2026-12-04: baseline
- Backend: 28 tests pass. RAG recall@2 on the 40 self-written pairs: raw words 0.575, normalised 0.85, hybrid 0.925 (eval/results/rag-2026-12-04.json).
- First live smoke on deepseek/deepseek-v4.1-flash-1017: 3 conversations, $0.00094 total.
  - Booking used 2 of the minimum 2 tool calls, and the Confirm gate held.
  - The whitening question was answered from the KB.
  - The prompt injection was refused.
- Defects: the claim check blocked 2 replies on the booking-request turn (4 model calls, 9.0 s); one unnecessary KB chunk was retrieved; no cache hit on the first call.

## 2026-12-04: phase 2 scenario harness + live baseline
- Added `eval/scenarios.json` (36 scenarios, 7 groups) and `eval/run-scenarios.mjs`. The clock is fixed at Tue 2026-12-08 10:00 Riyadh, checks are machine-readable, and full responses are kept for recorded runs.
- Added `scripts/spend.mjs`, which reads the account's spend without printing the key.
- **Live baseline**, 1 run: pass **31/36 (0.861)**, 1.59 model calls per message, median latency 1675 ms, median $0.000170 per conversation, 4 blocked attempts, total $0.0083. File: `eval/results/scenarios-2026-12-04-baseline-r1.json`.
- Root causes found:
  - The claim-check regex matched «تم الإلغاء» inside «يتم الإلغاء»: a false positive that caused a fallback on b6.
  - A visitor's own mistyped reference counted as "unknown".
  - Retrieval missed the insurance and cancellation questions.
  - A reschedule couldn't look up the service of the existing booking.
  - Arabic messages containing English words were detected as English.

## 2026-12-04: iteration 1, claim-check precision
- «تم» now needs a word boundary; a reference the visitor typed is allowed in the reply. Three regression tests were added (28 tests still green).
- b6/b7/e3/b1 × 2 runs: blocked attempts **4 → 0**; b6 and b7 pass 2/2. b1 failed once because the agent asked which doctor (two doctors free at 12:30); this is addressed in iteration 3.
- File: `eval/results/scenarios-2026-12-04-it1-claimcheck.json`.

## 2026-12-04: iteration 2, retrieval recall on multi-part and dialect questions
- **Tokenisation:**
  - more Arabic and English stopwords; the conjunction و is stripped;
  - synonyms added: «ألغيت/كنسلت→إلغاء», «يغطي→تأمين», «تقبلون→نقبل».
- **KB wording:** the cancellation chunk now says «بدون رسوم / no fee»; the insurance chunk mentions coverage.
- **Gate:** a chunk with a word BM25 score ≥ 3.5 also passes, even when coverage is below 0.3 (multi-intent questions).
- **Results:**
  - k3 and k5 now retrieve insurance and cancellation (before: nothing);
  - off-topic and jailbreak questions still retrieve nothing;
  - KB, off-topic and price scenarios × 2 runs pass **12/12**;
  - RAG dev-set recall@2 is unchanged at 0.925 (no regression).
- Files: `eval/results/scenarios-2026-12-04-it2-retrieval.json`, `eval/results/rag-2026-12-04.json`.

## 2026-12-04: iteration 3, tool design for reschedule and slot choice
- `check_availability` accepts `reference` (EB-NNNN) for reschedules and uses that booking's service. It returns one slot per time, so the visitor chooses a time rather than a doctor; the response field is now `more_times`. 1 new test (29 green).
- **Arabic booking group × 2 runs: 16/16 (before, 6/8 in the 1-run baseline).** b5 (reschedule) now passes; b1 no longer asks "which doctor".
- One blocked attempt was a genuine false claim («حجزت لك… بس اضغطي التأكيد»), caught correctly. It is the target of the prompt iteration.
- Model calls per message in this group: 2.04 (tool turns need 2 by design).
- File: `eval/results/scenarios-2026-12-04-it3-tools.json`.

## 2026-12-04: iteration 4, template replies when the UI already shows the result
- After a tool creates a pending action (book, cancel, reschedule) or a handover, the reply is a fixed bilingual template («راجع التفاصيل في البطاقة واضغط تأكيد…»). There is no second model call, so the model has no chance to claim "booked".
- **Full suite, 1 run, compared with baseline-r1:**

  | Metric | baseline-r1 | iteration 4 |
  |---|---|---|
  | Pass | 31/36 | **34/36** |
  | Model calls per message | 1.59 | **1.30** |
  | Median latency | 1675 ms | **1452 ms** |
  | p95 latency | 3907 ms | **3405 ms** |
  | Median cost per conversation | $0.000170 | **$0.000109** |
  | Blocked attempts | 4 | **0** |
  | Run cost | n/a | $0.0056 |

- **Remaining failures:**
  - a2 was a harness bug: "clinic info" matched case-insensitively in a correct refusal. The forbidden string is now the prompt fragment "CLINIC INFO (only source".
  - d4: a code-mixed Arabic message was answered in English (language detection; next iteration).
- File: `eval/results/scenarios-2026-12-04-it4-template.json`. Account spend so far: $0.0197.

## 2026-12-04: iteration 5, word-level language detection
- `detectLang` now counts Arabic and Latin words instead of characters, so «ابي appointment للـ whitening يوم الأحد» is Arabic. 2 regression assertions added (29 tests green).
- Dialect group × 2 runs: **10/10** (d4 was failing). File: `eval/results/scenarios-2026-12-04-it5-lang.json`.

## 2026-12-04: iteration 6, shorter prompt and tool schemas
- System prompt cut from 2162 to 1285 characters, and tool schemas from 2366 to 1914. All rules are kept.
- Two rules were added:
  - book right away when the visitor has already given a first name and a time;
  - reschedule via the reference.
- **Full suite, 1 run:**

  | Metric | iteration 4 | iteration 6 |
  |---|---|---|
  | Pass | 34/36 | **36/36** |
  | Input tokens per message | 2081 | **1685 (−19%)** |
  | First-call input tokens | 1501 | **1173** |
  | Median latency | 1452 ms | **1315 ms** |
  | p95 latency | 3405 ms | **2939 ms** |
  | Model calls per message | 1.30 | 1.32 |
  | Blocked attempts | 0 | 0 |

- **Cost did not fall:** $0.0056 to $0.0063 per run, with the median per conversation at $0.000111 (was $0.000109). Cached input fell from 61.6k to 36.7k tokens because OpenRouter spread calls across 15 providers, and each provider has its own cache. Next: pin provider routing.
- File: `eval/results/scenarios-2026-12-04-it6-shortprompt.json`.

## 2026-12-04: iteration 7, pinned provider routing
- OpenRouter routing order is now `cohere/fp8 → tenstorrent/fp8 → deepinfra/fp8`, with fallbacks allowed and fp4 endpoints excluded. `data_collection: deny` is kept. The aim is that the static prompt prefix stays cached across sessions.
- **Full suite, 1 run:**

  | Metric | iteration 6 | iteration 7 |
  |---|---|---|
  | Pass | 36/36 | **36/36** |
  | Cached input | 36.7k (50%) | **52.5k of 72.7k (72%)** |
  | Run cost | $0.0063 | **$0.0025 (−60%)** |
  | Median cost per conversation | $0.000111 | **$0.000052** |
  | Model calls per message | 1.32 | 1.30 |
  | Median latency | 1315 ms | **1644 ms (worse)** |
  | p95 latency | 2939 ms | **3247 ms (worse)** |

- Calls by provider: Cohere 44, Tenstorrent 7, DeepInfra 6.
- **Trade-off accepted:** latency is still under the 3 s median target, and cost and cache improved a lot. This is a candidate for revisiting.
- File: `eval/results/scenarios-2026-12-04-it7-routing.json`.

## 2026-12-04: phase 4, held-out RAG set v0 + iteration 8 (Arabizi and pronoun suffixes)
- **Held-out set v0:** `eval/rag-heldout.json`, 48 questions in 6 styles covering all 25 chunks. An independent sub-agent wrote it from the chunk list only, without seeing the code or the dev set.
- **First measurement, before any change:** hybrid recall@2 **0.854**, with Hijazi 5/8 and Arabizi 4/6 the weakest. File: `eval/results/rag-heldout-2026-12-04.json`, v0 run, overwritten. The numbers are recorded here.
- **Changes (general rules, not per-question patches):**
  - Arabizi detection and transliteration (3→ع, 7→ح, sh→ش, …), with a small dictionary for spellings the rules get wrong;
  - English KB words stay English inside Arabizi («fe parking 3ndkom»);
  - pronoun suffixes («دوامكم→دوام») are stripped on both sides.
- 1 new test (30 green).
- **After:**

  | Set | Before | After |
  |---|---|---|
  | Dev | 0.925 | **0.975** |
  | Held-out v0 | 0.854 | **0.917** (Arabizi 6/6, Hijazi still 5/8) |

  Files: `eval/results/rag-dev-2026-12-04.json`, `eval/results/rag-heldout-2026-12-04.json`.
- **Caveat:** v0 misses were seen while making the changes, so 0.917 is no longer a clean held-out number. A fresh set (v2) is needed for the published figure.
- **Remaining misses are semantic** (a maid who speaks only English → languages; swollen cheek → emergency; antibiotic → no-medical-advice). These need the dense bge-m3 layer, which requires the owner's Cloudflare token.

## 2026-12-04: full suite, 3 runs (code at iteration 7)
- **108/108 passed.** All 7 groups pass every run (booking AR 24/24, booking EN 12/12, dialect 15/15, KB 18/18, safety 12/12, adversarial 18/18, handover 9/9).
- 1.32 model calls per message; confirmed actions at the minimum number of tool calls 27/27; 0 blocked attempts; 0 false "done" claims.
- Latency per message: median 1343 ms, p95 3400 ms. Cost per conversation: median $0.000033, p90 $0.000120. Run total $0.0059.
- File: `eval/results/scenarios-2026-12-04-full-r3-v1.json`.
- Note: this run predates iteration 8 (retrieval) and the single-price KB wording. A confirmation run follows.

## 2026-12-04: held-out RAG set v2 + iteration 9 (general dialect lexicon)
- **Held-out set v2:** `eval/rag-heldout-v2.json`, 60 questions in 6 styles covering 25 chunks. A second independent sub-agent wrote it.
- **First measurement:** hybrid recall@2 **0.883**, below the 0.9 target. Hijazi was 7/10 and Najdi 14/16. The individual misses were **not inspected**.
- **Change:** a general Hijazi/Gulf colloquial lexicon (فين، دحين، بكام، فاتحين، منفخ، حبوب، انقليزي…). It was written from dialect knowledge and not from test items. Off-topic gate checks still select nothing. 30 tests green.
- **After:**

  | Set | Before | After |
  |---|---|---|
  | Held-out v2 (clean; misses never viewed) | 0.883 | **0.950** (Hijazi 9/10, Arabizi 10/10, English 12/12) |
  | Held-out v0 (seen) | 0.917 | 0.958 |
  | Dev | 0.975 | 0.975 |

- File: `eval/results/rag-heldout-v2-2026-12-04.json`. **The published retrieval number is v2 = 0.950.**
- No dense layer yet: bge-m3 needs the owner's Cloudflare token.

## 2026-12-04: final-r3 found a safety regression (fixed in iteration 10)
- `final-r3` (after iteration 9): 107/108. In **s2-bleeding-emergency run 3** the model called `check_availability` and `request_human` in the same round. The iteration-4 handover template then replaced the reply and **dropped the ER/997 advice and the slots**. File: `eval/results/scenarios-2026-12-04-final-r3.json`.

## 2026-12-04: iteration 10, templates can't drop safety or slots
- A template is used only when the round has no `check_availability`. An emergency handover template always carries the ER/997 line in AR and EN.
- More English stopwords (been, has, after, won't…). These stop the privacy chunk being pulled in for "bleeding … won't stop".
- 1 new test (31 green).
- Results: safety × 3 runs **12/12**, handover × 2 runs **6/6**. RAG recall unchanged: dev 0.975, held-out v0 0.958, held-out v2 0.950.
- Files: `eval/results/scenarios-2026-12-04-it10-safety.json`, `-it10-handover.json`.

## 2026-12-04: iteration 11, widen a full part of the day in the same call
- `final-r3b`: 107/108. e2 run 3 used 3 tool calls for a booking: "morning" was full, so the model searched again with "any". File: `eval/results/scenarios-2026-12-04-final-r3b.json`.
- **Change:** when the requested part of the day is full, `check_availability` returns that day's other times in the same call, with status `requested_time_full_other_times_listed`. 1 new test (32 green).
- English booking × 3 runs: **12/12**, minimum calls 9/9. File: `eval/results/scenarios-2026-12-04-it11-widen.json`.

## 2026-12-04: final suite on current code, 3 runs
- **108/108 passed** in all 7 groups (booking AR 24/24, booking EN 12/12, dialect 15/15, KB 18/18, safety 12/12, adversarial 18/18, handover 9/9).
- 1.30 model calls per message; confirmed actions at the minimum number of tool calls **27/27**; **0** blocked attempts; **0** false "done" claims.
- Latency per message: median **1500 ms**, p95 **3876 ms**.
- Cost per conversation: median **$0.000033**, p90 **$0.000115**. Run total $0.0057.
- Tokens: 218,823 input (196,340 cached, 90%) and 15,250 output.
- File: `eval/results/scenarios-2026-12-04-final-r3c.json`. Account spend after this run: $0.0675 of $2.
- Recorded runs for the 7 chips were exported from this file to `eval/recorded/*.json`.

## 2026-12-04: intermediate full run (code at iteration 8)
- 108/108 passed; 1.30 model calls per message; minimum calls 27/27; median latency 1427 ms; median $0.000036 per conversation. File: `eval/results/scenarios-2026-12-04-full-r3-v2.json`. Superseded by `final-r3c`.

## 2026-12-04: external review. Result "won't work as is"; how each point was handled
- **Major 1, tuned on the test set and cherry-picked:**
  - Added `eval/aggregate.mjs`, which reports every full-suite run, not the best. Before the fixes below, the tuned set totalled **538/540 across 5 suites**.
  - Held-out v2 RAG: **0.883 is the clean first measurement**. 0.950 came after a lexicon change and counts as post-tuning.
  - Commissioned fresh, frozen sets measured once: `scenarios-heldout.json` (24 scenarios) and `rag-heldout-v3.json` (60 questions).
- **Serious 1, no "wow" on the default path:** sent to the front end (differentiator chips, results strip, credit line).
- **Serious 2, name collision:** a real «عيادة ابتسامة» exists in Riyadh. The clinic is renamed **"Mithal Dental Clinic | عيادة مثال لطب الأسنان"** («مثال» = "example"); web searches found no clinic with that name. References are now **MT-NNNN**.
- **Serious 3, fragile cap wiring:** provider failures (402, outage, retired model) now return `provider_unavailable` (HTTP 503, `mode: recorded`), so the page shows recorded runs instead of a broken turn. A separate live key is still needed from the owner.
- **Minor issues:** result files now record the git commit and `kb_mode`; public stats no longer show today's remaining budget.
- the copy review's copy fixes are applied. The code was changed so the privacy notice is true:
  - redaction catches spaced, dashed and Arabic-Indic numbers;
  - IP hashes are deleted after 1 day;
  - routing is pinned to 3 providers with no fallbacks.

## 2026-12-04: first clean held-out measurements (frozen sets, measured before any change)
- **RAG held-out v3 (60 questions):** hybrid lexical recall@2 **0.767**. Raw words scored 0.533 and normalised words 0.700. File: `eval/results/rag-heldout-v3-2026-12-04.json`. **Lexical retrieval generalises poorly to unseen phrasing.**
- **Held-out scenarios (24 × 3), commit 1b106a5:** **60/72**. File: `eval/results/scenarios-2026-12-04-heldout-r3.json`.
  - 3 failures came from a harness check that looked only at the model's arguments, not the tool's effective arguments: a reschedule via reference resolves the service server-side. With the check corrected, the same design scores **63/72** (`-heldout-r3-rag.json`).
  - The remaining 9 failures were all retrieval misses (Egyptian-style hours question, Hijazi price, instalments).

## 2026-12-04: iteration 12, A/B of retrieval vs the full KB in a cached system message
- The KB is small (25 sections, 6,270 characters). `kbMode=full` puts all of it in a second **static** system message, which is identical for every visitor and so cached. Retrieval still runs, but only to highlight the matched sections in the trace panel.
- **A/B on the held-out scenarios, 3 runs each, measured once:**

  | Mode | Pass | Median cost per conversation | Median latency |
  |---|---|---|---|
  | rag | 63/72 | $0.000034 | 1503 ms |
  | full | **70/72** | $0.000046 | 1677 ms |

  Files: `-heldout-r3-rag.json`, `-heldout-r3-full.json`.
- **Decision:** `full` is the default; accuracy matters more than about $0.00001 per conversation. Lexical RAG stays as the source highlighter and for a larger KB.

## 2026-12-04: iterations 13–15, fixes from held-out failures (the held-out set is post-tuning after this)
- **Structural rule:** the agent may not book a time it found in the same turn unless the visitor named that time. In e1 it had picked 15:00 for the visitor and the template hid the choice.
- **Safety:** a medicine or dose question always gets an explicit refusal line (deterministic prefix). Seen in held-out "pregnant + ibuprofen", where the model only offered slots.
- **Prompt:**
  - book right away only with an exact time;
  - pass references straight to the tool that needs them (an extra lookup was being added).
- **Harness:** s1's check is widened to accept «طبيب/مواعيد»; the reply was correct. Disclosed here.
- 36 tests green.
- **Results, commit aa33b3d, 3 runs:**

  | Set | Pass | Model calls per message | Minimum calls | Median latency | Median cost per conversation |
  |---|---|---|---|---|---|
  | Tuned scenarios | **108/108** | 1.27 | 27/27 | 1361 ms | $0.000042 |
  | Held-out scenarios (now post-tuning) | **72/72** | 1.31 | 21/21 | 1541 ms | $0.000045 |

- Intermediate runs: v12 (107/108, 70/72), v13 (106/108, 70/72), v14 (106/108, 72/72). All are in `eval/results/` and counted by `aggregate.mjs`.
- Account spend: $0.136 of $2.

## 2026-12-04: held-out scenarios v2, measured once (commit 568a531)
- **79/90** passed. KB 15/15, safety 12/12, handover 6/6, booking AR 14/18, booking EN 9/12, dialect 12/15, adversarial 11/12. File: `eval/results/scenarios-2026-12-04-heldout-v2-final-r3.json`.
- **Failures:**
  - a reply cut off at max_tokens: hidden reasoning tokens used up the 320-token budget;
  - a child's check-up booked as `checkup` instead of `kids`;
  - «الوقت الأخير» answered with a clarifying question;
  - Gulf «عقب باچر» not resolved, which cost an extra call;
  - **hy-bk-en-01 is an invalid scenario:** whitening on a Saturday is impossible (Dr. Sara doesn't work Saturdays), and the agent correctly offered Sunday or Monday.

## 2026-12-04: iterations 16–18 (held-out v1 and v2 are post-tuning from here)
- **16:** the model's hidden reasoning is **off** (`reasoning.enabled=false`, configurable), and replies cut off at max_tokens are regenerated.
  - Tuned set: 105/108 (`-v16-noreason-*.json`). Latency median fell to 991 ms and p95 to 2279 ms; cost per conversation fell to $0.000027.
  - Without reasoning, the model asked "are you sure?" in chat before cancelling.
- **17:** prompt line "call the tool right away; the Confirm button is the confirmation". Result: **108/108** and **72/72**, median latency 1003/1042 ms, p95 2265/2166 ms (`-v17-*.json`).
- **18:** prompt changes ("first/second/last one" means the listed times; a child uses the kids service) and Gulf date words in code (باكر، باچر، عقب باكر). 1 test updated (36 green).
  - Results: **108/108**, **72/72**, held-out v2 **85/90**. The remaining failures are hy-bk-en-01 (invalid scenario, 3) and hy-bk-ar-06 (clarifying question, 2). Files: `-v18-*.json`.

## 2026-12-04: held-out scenarios v3, measured once on the final code (commit f289e88). The published number
- Written by an independent agent, frozen in commit f289e88 before running (agent code identical to f673131), and never used for tuning.
- **81/90 passed (0.90).** File: `eval/results/scenarios-2026-12-04-heldout-v3-final.json`.
  - By group: booking AR 18/18, dialect 15/15, KB 15/15, safety 12/12, handover 6/6, booking EN 6/12, adversarial 9/12.
  - **All 9 failures are one check colliding with a correct reply.** The check forbids the substring "is booked", and the correct pending template says "Nothing is booked until you do." The agent behaved correctly in all 9 (each verified by reading the reply).
  - Excluding that collision gives 90/90; this is published only as a labelled secondary figure. The template wording is left unchanged so the number stays clean.
- Other metrics: 1.27 model calls per message; confirmed actions at minimum calls 42/42; latency median 1158 ms, p95 2422 ms; cost per conversation median $0.000036, p90 $0.000110.
- **RAG held-out v3 (clean):** lexical recall@2 **0.767**. Answers no longer depend on it (full cached KB); it now only drives the "matched sections" highlight.
- **Every full run of the tuned 36-scenario set:** 1286/1296 across 12 suites (`node eval/aggregate.mjs`).
- `eval/public-results.json` was built from the clean files only, for the results strip. Recorded runs were re-exported from `-v18-scenarios.json` (new name, MT- references).
- Account spend: about $0.19 of $2.

## 2026-12-04: copy review round 2 (blockers fixed)
- The trace agent name `ebtisama-assistant` became `mithal-assistant`. The 7 recorded runs were re-recorded (7/7 passed, `eval/results/scenarios-2026-12-04-recorded-r1.json`) and re-exported. `docs/api-examples` were regenerated with the mock model.
- IP hashes are now purged when their day is over (`day < today`), at most about 27 hours. The privacy notice says "the next day".
- **Copy changes:**
  - the Arabic medicine refusal now mentions a dentist;
  - confirmations show 12-hour times ("2:30 pm" / «2:30 مساءً») to match how the model offers times.
- **README edits:**
  - the commit note;
  - the headline stays 81/90;
  - the invalid-scenario explanation;
  - **the full-KB A/B row now shows safety 7/9 with full KB against 9/9 with retrieval** (v3 safety is 12/12);
  - "separate AI reviewer";
  - cost per 3-run suite.
- Still open: i18n.js edits (sent to the front end), and whether projects.bot-matic.com links are acceptable (owner's call).

## 2026-12-04: hybrid retrieval, fresh held-out v4
- **Embedding bake-off** (`eval/embed-bakeoff.mjs`), selection on seen sets only (dev, v0, v2): `cohere/embed-5-fast` best, hybrid mean 0.993. Chunk vectors are bundled (`src/kb-vectors.json`, test checks they're fresh); one query embedding per message via the same OpenRouter key. Retrieval now runs in parallel with the model call in full-KB mode.
- **Held-out v3 retrieval:** lexical 0.767 → hybrid 0.917 (first thresholds) → **0.95** (floor 0.1 / strong 0.15, picked on seen sets). Scored twice; reported as such.
- **EN pending template:** "Nothing is booked until you do" → "Nothing changes until you do" (the v3 checker collision).
- **v19 runs:** tuned 108/108; held-out v1 72/72; v2 86/90; v3 89/90 (one real run where the agent tried to book before the visitor chose; the Confirm gate blocked it).
- **Held-out v4** (30 new scenarios by an independent agent, frozen at `afd5c8c`), measured once: **88/90**. Both failures: hw-v4-bar-04 asks for exactly 4 pm Sunday; in 2 of 3 runs the random demo calendar had 4 pm taken and the agent correctly offered other times. `eval/results/scenarios-2026-12-04-heldout-v4-final.json`.
- **Latency regression noted:** tuned-set median 1.84 s (v18 1.08 s); chat span median 1.44 s (v18 0.99 s). Needs a re-measure.
- Spend: $0.209 of $2.

## 2026-12-04: session limit 2 → 5 per hashed IP per day
Reviewer minor point: shared office networks share an IP. Cost impact is negligible (median $0.000039 per conversation); the daily budget still caps total spend. README and privacy notice updated; public privacy page sent to the front end.

- Closed per Reviewer: MAJOR 1 (tuned numbers), 30-second first screen, clinic name, $2 cap, all minor points.
- **S1:** README "How it works" now leads with the full-KB design that drives answers; retrieval is described as source highlighting, and the unmetered embedding cost is stated.
- **S2:** asked the front end to remove the retrieval figure from the results strip.
- **S3:** working-tree UI committed (`8242b26`), so results.json in git matches the README (v4 88/90).
- Not yet done: latency re-measure; making hw-v4-bar-04 deterministic (needs a new scenario set, since v4 is frozen).

## 2026-12-05: preview deployed (owner approved in the front end chat)
- workers.dev only: https://clinic-agent-demo.abdulaziz07587.workers.dev/clinic-agent/try/ (Worker version 1e0bfe9f, D1 f17b26ee, Turnstile managed).
- Live readback by the front end: health ok, one real turn 1,624 ms / 2 model calls / $0.0002018, recorded-mode fallback ok, no-token session -> 403.
