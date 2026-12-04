// Builds eval/public-results.json for the results strip on the demo page (copied into public/ by the front end).
// Uses ONLY the clean held-out measurement and the all-runs aggregate, never a best single run.
// Usage: node eval/build-public-results.mjs <heldout-final.json> <rag-heldout-v3.json>
import { readFile, readdir, writeFile } from "node:fs/promises";

const [heldoutFile, ragFile] = process.argv.slice(2);
const h = JSON.parse(await readFile(heldoutFile, "utf8")).summary;
const rag = JSON.parse(await readFile(ragFile, "utf8"));
const out = {
  generated_at: new Date().toISOString(),
  source_files: [heldoutFile, ragFile],
  model: h.model,
  commit: h.commit,
  scenario_runs: { passed: h.passed, total: h.total, set: "independent held-out set, measured once" },
  heldout_retrieval: { score: rag.results.C_words_plus_char4.recall_at_2, metric: "recall@2 (lexical highlighter; answers use the full cached KB)" },
  cost_per_conversation_usd: h.cost_per_conversation_usd.median,
  latency_ms_median: h.latency_ms_per_message.median,
  method_url: "https://projects.bot-matic.com/clinic-agent/"
};
// Optional human-written explanation of failures, keyed by results file, so the note travels with the numbers.
try {
  const notes = JSON.parse(await readFile(new URL("./results-notes.json", import.meta.url), "utf8"));
  const key = heldoutFile.split("/").pop();
  if (notes[key]) out.failure_note = notes[key];
} catch {}
await writeFile(new URL("./public-results.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
