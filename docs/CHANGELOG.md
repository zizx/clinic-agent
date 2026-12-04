# Changelog

## 2026-12-04: baseline
- Backend: 28 tests pass. RAG recall@2 on the 40 self-written pairs: raw words 0.575, normalised 0.85, hybrid 0.925 (eval/results/rag-2026-12-04.json).
- First live smoke on deepseek/deepseek-v4.1-flash-1017: 3 conversations, $0.00094 total.
  - Booking used 2 of the minimum 2 tool calls, and the Confirm gate held.
  - The whitening question was answered from the KB.
  - The prompt injection was refused.
- Defects: the claim check blocked 2 replies on the booking-request turn (4 model calls, 9.0 s); one unnecessary KB chunk was retrieved; no cache hit on the first call.
