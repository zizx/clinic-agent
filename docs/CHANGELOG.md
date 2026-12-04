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
