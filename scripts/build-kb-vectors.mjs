// Precompute KB chunk vectors for the dense retriever. Re-run whenever src/kb.js or src/clinic.js changes
// (a test fails if the vectors are stale). Never prints the key.
import { writeFile } from "node:fs/promises";
import { loadEnv } from "./env.mjs";
import { KB, chunkText } from "../src/kb.js";
import { EMBED_MODEL, kbHash } from "../src/embed.js";

loadEnv();
const texts = KB.map(chunkText);
const r = await fetch("https://openrouter.ai/api/v1/embeddings", {
  method: "POST",
  headers: { authorization: `Bearer ${process.env.LLM_API_KEY}`, "content-type": "application/json" },
  body: JSON.stringify({ model: EMBED_MODEL, input: texts, input_type: "search_document" })
});
const j = await r.json();
if (!j.data) throw new Error(JSON.stringify(j).slice(0, 200));
const vectors = j.data.sort((a, b) => a.index - b.index).map((d) => d.embedding.map((x) => Math.round(x * 1e5) / 1e5));
const out = { model: EMBED_MODEL, kb_hash: await kbHash(texts), ids: KB.map((c) => c.id), dims: vectors[0].length, vectors };
await writeFile(new URL("../src/kb-vectors.json", import.meta.url), JSON.stringify(out));
console.log(`wrote src/kb-vectors.json: ${vectors.length} x ${out.dims}, kb_hash ${out.kb_hash}`);
