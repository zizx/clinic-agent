// Tracing in the shape of OpenTelemetry GenAI semantic conventions:
// invoke_agent (one per visitor turn) > retrieve / chat / execute_tool / guardrail spans.
// Stored by the Worker (D1) and streamed to the page for the waterfall view.

export class Trace {
  constructor({ sessionId, turn, promptVersion, model, clock = () => Date.now() }) {
    this.clock = clock;
    this.t0 = clock();
    this.root = {
      name: "invoke_agent",
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": "ebtisama-assistant",
        "gen_ai.conversation.id": sessionId,
        "app.turn": turn,
        "app.prompt_version": promptVersion,
        "gen_ai.request.model": model
      },
      start_ms: 0,
      end_ms: null,
      spans: []
    };
  }
  start(name, attributes = {}) {
    const span = { name, attributes: { ...attributes }, start_ms: this.clock() - this.t0, end_ms: null, status: "ok" };
    this.root.spans.push(span);
    return {
      span,
      end: (extra = {}, status = "ok") => {
        Object.assign(span.attributes, extra);
        span.end_ms = this.clock() - this.t0;
        span.status = status;
        return span;
      }
    };
  }
  finish(extra = {}) {
    this.root.end_ms = this.clock() - this.t0;
    Object.assign(this.root.attributes, extra);
    return this.summary();
  }
  summary() {
    const chats = this.root.spans.filter((s) => s.name === "chat");
    const tools = this.root.spans.filter((s) => s.name === "execute_tool");
    const sum = (k) => chats.reduce((a, s) => a + (s.attributes[k] || 0), 0);
    return {
      ...this.root,
      totals: {
        duration_ms: this.root.end_ms,
        model_calls: chats.length,
        tool_calls: tools.length,
        tool_errors: tools.filter((s) => s.status !== "ok").length,
        input_tokens: sum("gen_ai.usage.input_tokens"),
        cached_input_tokens: sum("gen_ai.usage.cached_input_tokens"),
        output_tokens: sum("gen_ai.usage.output_tokens"),
        cost_usd: Math.round(sum("app.cost_usd") * 1e7) / 1e7
      }
    };
  }
}

/**
 * Cost of one model call. Prefer the provider-reported cost (OpenRouter returns usage.cost);
 * otherwise compute from a price table (USD per 1M tokens).
 */
export function callCost(usage = {}, price = { input: 0, output: 0, cached_input: null }) {
  if (typeof usage.cost === "number") return usage.cost;
  const cached = usage.cached_input_tokens || 0;
  const uncached = Math.max(0, (usage.input_tokens || 0) - cached);
  const cachedPrice = price.cached_input ?? price.input;
  return (uncached * price.input + cached * cachedPrice + (usage.output_tokens || 0) * price.output) / 1e6;
}
