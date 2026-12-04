// Embedding bake-off for retrieval (dense-only and hybrid with the lexical retriever).
// Model SELECTION uses only the dev, v0 and v2 sets (all already seen). The clean v3 set is
// scored ONCE, for the chosen config only, with --final <model>.
// Embeddings are cached in eval/cache/ so reruns cost nothing. Never prints the key.
// Usage: node eval/embed-bakeoff.mjs            (selection)
//        node eval/embed-bakeoff.mjs --final <model>
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { loadEnv } from "../scripts/env.mjs";
import { Retriever } from "../src/rag.js";
import { KB, chunkText } from "../src/kb.js";

loadEnv();
const MODELS = ["baai/bge-m3", "intfloat/multilingual-e5-large", "cohere/embed-multilingual-v3.0", "cohere/embed-5-fast", "qwen/qwen3-embedding-8b", "google/gemini-embedding-2"];
const finalIdx = process.argv.indexOf("--final");
const FINAL = finalIdx > 0 ? process.argv[finalIdx + 1] : null;
const SETS = FINAL ? { "heldout-v3": "./rag-heldout-v3.json" } : { dev: "./rag-pairs.json", "heldout-v0": "./rag-heldout.json", "heldout-v2": "./rag-heldout-v2.json" };
const cacheDir = new URL("./cache/", import.meta.url);
await mkdir(cacheDir, { recursive: true });

const prefix = (model, kind) => (model.includes("e5") ? (kind === "q" ? "query: " : "passage: ") : "");

async function embed(model, texts, kind) {
  const key = createHash("sha256").update(JSON.stringify([model, kind, texts])).digest("hex").slice(0, 20);
  const f = new URL(`emb-${key}.json`, cacheDir);
  try { return JSON.parse(await readFile(f, "utf8")); } catch {}
  const out = [];
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64).map((t) => prefix(model, kind) + t);
    const r = await fetch("https://openrouter.ai/api/v1/embeddings", {
      method: "POST", headers: { authorization: `Bearer ${process.env.LLM_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model, input: batch, ...(model.startsWith("cohere/") ? { input_type: kind === "q" ? "search_query" : "search_document" } : {}) })
    });
    const j = await r.json();
    if (!j.data) throw new Error(`${model}: ${JSON.stringify(j).slice(0, 200)}`);
    out.push(...j.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
  }
  await writeFile(f, JSON.stringify(out));
  return out;
}

const cos = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); };
const docs = KB.map(chunkText);
const lexical = new Retriever();
const results = {};

for (const model of FINAL ? [FINAL] : MODELS) {
  let dv;
  try { dv = await embed(model, docs, "d"); } catch (e) { console.log(`${model}: skipped (${e.message})`); continue; }
  results[model] = {};
  for (const [name, path] of Object.entries(SETS)) {
    const pairs = JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
    const qv = await embed(model, pairs.map((p) => p.q), "q");
    const qmap = new Map(pairs.map((p, i) => [p.q, qv[i]]));
    const hybrid = new Retriever({ vectors: dv, embed: async (t) => qmap.get(t), ...(process.env.DENSE_FLOOR ? { denseFloor: +process.env.DENSE_FLOOR, denseStrong: +process.env.DENSE_STRONG } : {}) });
    let dense = 0, hyb = 0, lex = 0;
    for (const [i, p] of pairs.entries()) {
      const order = dv.map((v, k) => [cos(qv[i], v), k]).sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, k]) => KB[k].id);
      dense += order.includes(p.want);
      hyb += (await hybrid.search(p.q, { k: 2 })).candidates.map((c) => c.id).includes(p.want);
      lex += (await lexical.search(p.q, { k: 2 })).candidates.map((c) => c.id).includes(p.want);
    }
    const n = pairs.length;
    results[model][name] = { n, lexical: +(lex / n).toFixed(3), dense: +(dense / n).toFixed(3), hybrid: +(hyb / n).toFixed(3) };
  }
  console.log(model.padEnd(34), JSON.stringify(results[model]));
}
const tag = (FINAL ? `final-${FINAL.replace(/\//g, "_")}` : "selection") + (process.env.DENSE_FLOOR ? `-floor${process.env.DENSE_FLOOR}-strong${process.env.DENSE_STRONG}` : "");
const file = `eval/results/embed-bakeoff-${new Date().toISOString().slice(0, 10)}-${tag}.json`;
await writeFile(new URL(`../${file}`, import.meta.url), JSON.stringify({ date: new Date().toISOString(), sets: Object.keys(SETS), results }, null, 2));
console.log("written:", file);
