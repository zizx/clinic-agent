// Aggregated public stats for /stats. Only counts and measurements, never transcripts.

function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}

export function monthStartMs(nowMs = Date.now()) {
  const d = new Date(nowMs + 3 * 3600 * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 3 * 3600 * 1000;
}

export function computeStats({ turns, events, budget, promptVersion, model }) {
  const bySession = new Map();
  for (const t of turns) {
    const s = bySession.get(t.session_id) || { cost: 0, turns: 0 };
    s.cost += t.cost_usd || 0; s.turns += 1; bySession.set(t.session_id, s);
  }
  const convCosts = [...bySession.values()].map((s) => s.cost).sort((a, b) => a - b);
  const durations = turns.map((t) => t.duration_ms || 0).sort((a, b) => a - b);
  const sum = (k) => turns.reduce((a, t) => a + (t[k] || 0), 0);
  const blocks = {};
  for (const t of turns) {
    for (const b of JSON.parse(t.blocked || "[]")) { const k = b.split(":")[0]; blocks[k] = (blocks[k] || 0) + 1; }
    if (t.injection) blocks.injection_attempt_flagged = (blocks.injection_attempt_flagged || 0) + 1;
  }
  const langs = {};
  for (const t of turns) langs[t.lang || "unknown"] = (langs[t.lang || "unknown"] || 0) + 1;
  const confirms = events.filter((e) => e.kind === "confirm");
  const optimal = confirms.filter((e) => e.data?.efficiency?.optimal).length;
  const ragTurns = turns.filter((t) => t.rag_gate);
  const input = sum("input_tokens");
  return {
    period: "this month (Riyadh time)",
    model, prompt_version: promptVersion,
    demo_conversations: bySession.size,
    visitor_messages: turns.length,
    budget: budget ? { spent_usd: round(budget.month_spent, 4), limit_usd: budget.month_limit, today_spent_usd: round(budget.day_spent, 4), today_limit_usd: budget.day_limit, available_now: budget.available } : null,
    cost_per_conversation_usd: { median: round(pct(convCosts, 0.5), 5), p90: round(pct(convCosts, 0.9), 5) },
    latency_ms: { p50: pct(durations, 0.5), p95: pct(durations, 0.95) },
    tokens: { input, cached_input: sum("cached_input_tokens"), output: sum("output_tokens"), cache_hit_rate: input ? round(sum("cached_input_tokens") / input, 3) : null },
    tools: {
      calls: sum("tool_calls"),
      errors: sum("tool_errors"),
      error_rate: sum("tool_calls") ? round(sum("tool_errors") / sum("tool_calls"), 3) : null,
      model_calls_per_message: turns.length ? round(sum("model_calls") / turns.length, 2) : null,
      confirmed_actions: confirms.length,
      confirmed_with_minimum_calls: confirms.length ? `${optimal}/${confirms.length}` : null
    },
    rag: { messages: ragTurns.length, knowledge_used_rate: ragTurns.length ? round(ragTurns.filter((t) => t.rag_gate === "pass").length / ragTurns.length, 3) : null },
    guardrails: blocks,
    languages: langs,
    handovers: events.filter((e) => e.kind === "handover").length
  };
}

function round(x, d = 3) { return x == null ? null : Math.round(x * 10 ** d) / 10 ** d; }
