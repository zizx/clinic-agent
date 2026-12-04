// Cloudflare Worker entry. Static front end is served from ./public via the assets binding.
// Secrets (set by the owner with `wrangler secret put`, never in chat or in git):
//   LLM_API_KEY, IP_SALT, TURNSTILE_SECRET
// Vars (wrangler.toml): LLM_BASE_URL (OpenRouter, or an AI Gateway URL), LLM_MODEL, PRICE_IN, PRICE_OUT, PRICE_CACHED_IN, KILL_SWITCH

import { createApp } from "./app.js";
import { D1Store } from "./store.js";
import { D1Budget } from "./budget.js";
import { Retriever } from "./rag.js";
import { KB } from "./kb.js";
import { openRouterEmbedder } from "./embed.js";
import KB_VECTORS from "./kb-vectors.json";
import { openAICompatibleLLM } from "./llm.js";
import { promptVersion } from "./prompt.js";

let cached = null;

async function build(env) {
  if (cached) return cached;
  // Hybrid retrieval: lexical + dense (OpenRouter embeddings, same key); chunk vectors are bundled.
  const embed = openRouterEmbedder({ apiKey: env.LLM_API_KEY });
  const retriever = KB_VECTORS.ids.join() === KB.map((c) => c.id).join()
    ? new Retriever({ vectors: KB_VECTORS.vectors, embed: (t) => embed(t, "q") })
    : new Retriever();
  const llm = openAICompatibleLLM({ baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL, reasoning: env.LLM_REASONING === "1" });
  cached = {
    store: new D1Store(env.DB),
    budget: new D1Budget(env.DB),
    llm,
    retriever,
    price: { input: +env.PRICE_IN || 0, output: +env.PRICE_OUT || 0, cached_input: env.PRICE_CACHED_IN ? +env.PRICE_CACHED_IN : null },
    promptVersion: await promptVersion()
  };
  return cached;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const deps = await build(env);
    const app = createApp({
      ...deps,
      ipSalt: env.IP_SALT || "unset",
      turnstileSecret: env.TURNSTILE_SECRET || null,
      turnstileSiteKey: env.TURNSTILE_SITEKEY || null,
      allowedOrigin: env.ALLOWED_ORIGIN || url.origin,
      killSwitch: env.KILL_SWITCH === "1"
    });
    return app(request);
  },
  async scheduled(_event, env) {
    await new D1Store(env.DB).purge(Date.now());
  }
};
