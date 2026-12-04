// Retrieval evaluation: recall@2 on 40 question->chunk pairs, with an ablation.
//   A) raw words, no Arabic normalisation or synonyms (BM25 words only)
//   B) normalised words + Saudi synonyms (BM25 words only)
//   C) B + character 4-grams, fused (the default, no embeddings)
//   D) C + dense bge-m3 (only if CF_ACCOUNT_ID and CF_API_TOKEN are set; never committed)
// Output: eval/results/rag-<date>.json and a table on stdout.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { Retriever } from "../src/rag.js";
import { KB, chunkText } from "../src/kb.js";
import { tokenize, charNgrams } from "../src/normalize.js";

const SET = process.argv.includes("--heldout-v3") ? "heldout-v3" : process.argv.includes("--heldout-v2") ? "heldout-v2" : process.argv.includes("--heldout") ? "heldout" : "dev";
const FILES = { dev: "./rag-pairs.json", heldout: "./rag-heldout.json", "heldout-v2": "./rag-heldout-v2.json", "heldout-v3": "./rag-heldout-v3.json" };
const pairs = JSON.parse(await readFile(new URL(FILES[SET], import.meta.url)));

function bm25Rank(docsTerms, qTerms) {
  const N = docsTerms.length, avg = docsTerms.reduce((a, d) => a + d.length, 0) / N;
  const df = new Map();
  docsTerms.forEach((d) => new Set(d).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
  const scores = docsTerms.map((d) => {
    let s = 0;
    for (const t of new Set(qTerms)) {
      const f = d.filter((x) => x === t).length; if (!f) continue;
      const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
    }
    return s;
  });
  return scores.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, i]) => KB[i].id);
}

const rawTok = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
const texts = KB.map(chunkText);
const A = (q) => bm25Rank(texts.map(rawTok), rawTok(q));
const B = (q) => bm25Rank(texts.map(tokenize), tokenize(q));
const C = async (q, r) => (await r.search(q, { k: 5 })).candidates.map((c) => c.id);

async function cfEmbed(text) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/ai/run/@cf/baai/bge-m3`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CF_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ text: [text] })
  });
  const j = await res.json();
  return j.result.data[0];
}

const lexical = new Retriever();
let hybrid = null;
if (process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN) {
  const vectors = [];
  for (const t of texts) vectors.push(await cfEmbed(t));
  hybrid = new Retriever({ vectors, embed: cfEmbed });
}

const configs = { A_raw_words: async (q) => A(q), B_normalised_words: async (q) => B(q), C_words_plus_char4: (q) => C(q, lexical) };
if (hybrid) configs.D_plus_dense_bge_m3 = (q) => C(q, hybrid);

const out = { date: new Date().toISOString().slice(0, 10), set: SET, pairs: pairs.length, results: {} };
for (const [name, fn] of Object.entries(configs)) {
  const byStyle = {}; let hits = 0; const misses = [];
  for (const p of pairs) {
    const top = (await fn(p.q)).slice(0, 2);
    const ok = top.includes(p.want);
    hits += ok;
    byStyle[p.style] ??= { n: 0, hit: 0 };
    byStyle[p.style].n++; byStyle[p.style].hit += ok;
    if (!ok) misses.push({ q: p.q, want: p.want, got: top });
  }
  out.results[name] = { recall_at_2: +(hits / pairs.length).toFixed(3), by_style: Object.fromEntries(Object.entries(byStyle).map(([k, v]) => [k, `${v.hit}/${v.n}`])), misses };
}

await mkdir(new URL("./results/", import.meta.url), { recursive: true });
await writeFile(new URL(`./results/rag-${SET}-${out.date}.json`, import.meta.url), JSON.stringify(out, null, 2));
console.log(`RAG recall@2 on ${pairs.length} ${SET} pairs (${out.date})`);
for (const [k, v] of Object.entries(out.results)) console.log(k.padEnd(24), v.recall_at_2, JSON.stringify(v.by_style));
if (!hybrid) console.log("(dense run skipped: set CF_ACCOUNT_ID and CF_API_TOKEN in the environment to include bge-m3)");
