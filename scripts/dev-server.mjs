// Local dev server: same app as the Worker, with in-memory storage.
// Without LLM_API_KEY it uses a tiny rule-based mock model so the UI can be built offline.
//   node scripts/dev-server.mjs            -> http://127.0.0.1:8787
// With a key in the environment (owner only; never paste keys in chat):
//   LLM_API_KEY=... LLM_MODEL=... LLM_BASE_URL=https://openrouter.ai/api/v1 node scripts/dev-server.mjs

import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store.js";
import { MemoryBudget } from "../src/budget.js";
import { Retriever } from "../src/rag.js";
import { makeRetriever } from "./retriever.mjs";
import { openAICompatibleLLM } from "../src/llm.js";
import { promptVersion } from "../src/prompt.js";
import { devMockLLM } from "./dev-mock-llm.mjs";
import { loadEnv } from "./env.mjs";
loadEnv();

const PORT = +process.env.PORT || 8787;
const llm = process.env.LLM_API_KEY
  ? openAICompatibleLLM({ baseUrl: process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1", apiKey: process.env.LLM_API_KEY, model: process.env.LLM_MODEL, reasoning: process.env.LLM_REASONING === "1" })
  : devMockLLM();

const app = createApp({
  store: new MemoryStore(),
  budget: new MemoryBudget(),
  llm,
  retriever: makeRetriever(process.env.LLM_API_KEY),
  price: { input: +(process.env.PRICE_IN || 0.1), output: +(process.env.PRICE_OUT || 0.4), cached_input: 0.025 },
  promptVersion: await promptVersion(),
  allowedOrigin: "*"
});

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2" };
const PUBLIC = new URL("../public/", import.meta.url).pathname;

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await app(new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let p = normalize(join(PUBLIC, url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname));
    if (!p.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
    const data = await readFile(p);
    res.writeHead(200, { "content-type": TYPES[extname(p)] || "application/octet-stream" }); res.end(data);
  } catch (e) {
    res.writeHead(404); res.end("not found");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`clinic-agent dev: http://127.0.0.1:${PORT}  model=${llm.model}`));
