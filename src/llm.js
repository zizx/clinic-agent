// OpenAI-compatible chat-completions client. Works with OpenRouter directly or through
// Cloudflare AI Gateway (which adds caching, logging and the $ spend limit).

// Pinned routing: one cheap fp8 provider first, so the static prompt prefix stays cached across sessions;
// never silently fall back to 4-bit endpoints. Data-collecting providers are excluded.
export const DEFAULT_ROUTING = { order: ["cohere/fp8", "tenstorrent/fp8", "deepinfra/fp8"], allow_fallbacks: false, quantizations: ["fp8", "bf16", "fp16"], data_collection: "deny", require_parameters: true };

export function openAICompatibleLLM({ baseUrl, apiKey, model, extraHeaders = {}, fetchImpl = fetch, providerPrefs = true, routing = DEFAULT_ROUTING, reasoning = false }) {
  return {
    model,
    async chat({ messages, tools, sessionId, maxTokens = 320, temperature = 0.2 }) {
      const body = {
        model,
        messages,
        tools,
        tool_choice: "auto",
        temperature,
        max_tokens: maxTokens,
        usage: { include: true },
        session_id: sessionId
      };
      // Hidden reasoning is on by default for this model; it costs output tokens and once truncated a reply at max_tokens.
      body.reasoning = reasoning ? { enabled: true } : { enabled: false };
      if (providerPrefs) {
        // OpenRouter: never route to providers that store/train on prompts; require tool support.
        body.provider = { ...routing };
      }
      const res = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, ...extraHeaders },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const e = new Error(`llm_http_${res.status}`);
        e.status = res.status; e.body = text.slice(0, 300);
        throw e;
      }
      const data = await res.json();
      return normalizeResponse(data);
    }
  };
}

export function normalizeResponse(data) {
  const msg = data?.choices?.[0]?.message || {};
  const u = data?.usage || {};
  return {
    content: msg.content || "",
    tool_calls: (msg.tool_calls || []).map((tc) => ({
      id: tc.id,
      name: tc.function?.name,
      arguments: safeJson(tc.function?.arguments)
    })),
    raw_tool_calls: msg.tool_calls || [],
    usage: {
      input_tokens: u.prompt_tokens || 0,
      output_tokens: u.completion_tokens || 0,
      cached_input_tokens: u.prompt_tokens_details?.cached_tokens || 0,
      cost: typeof u.cost === "number" ? u.cost : undefined
    },
    model: data?.model,
    provider: data?.provider,
    finish_reason: data?.choices?.[0]?.finish_reason || null,
    reasoning_tokens: u.completion_tokens_details?.reasoning_tokens || 0
  };
}

function safeJson(s) {
  if (s && typeof s === "object") return s;
  try { return JSON.parse(s || "{}"); } catch { return { __invalid_json: String(s).slice(0, 200) }; }
}
