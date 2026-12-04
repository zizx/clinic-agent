// Query embeddings via OpenRouter (same key as the chat model). Chunk vectors are precomputed
// at build time (scripts/build-kb-vectors.mjs → src/kb-vectors.json), so each visitor message
// costs one tiny embedding call (~20 tokens). On any failure the retriever falls back to lexical.

export const EMBED_MODEL = "cohere/embed-5-fast";

export function openRouterEmbedder({ apiKey, model = EMBED_MODEL, baseUrl = "https://openrouter.ai/api/v1", fetchImpl = fetch, timeoutMs = 2500 }) {
  return async function embed(text, kind = "q") {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${baseUrl}/embeddings`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, input: [text], ...(model.startsWith("cohere/") ? { input_type: kind === "q" ? "search_query" : "search_document" } : {}) })
      });
      const j = await r.json();
      if (!j.data?.[0]?.embedding) throw new Error("embed_failed");
      return j.data[0].embedding;
    } finally {
      clearTimeout(t);
    }
  };
}

export async function kbHash(texts) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(texts)));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
