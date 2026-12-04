// Honest aggregate: every full-suite run (36 scenarios x 3) in eval/results, not just the latest.
// Usage: node eval/aggregate.mjs
import { readdir, readFile } from "node:fs/promises";

const dir = new URL("./results/", import.meta.url);
const rows = [];
for (const f of (await readdir(dir)).filter((x) => x.startsWith("scenarios-") && x.endsWith(".json")).sort()) {
  const { summary } = JSON.parse(await readFile(new URL(f, dir), "utf8"));
  if (summary.scenarios !== 36 || summary.runs !== 3 || /mock/.test(summary.model)) continue;
  rows.push({ file: f, tag: summary.tag, commit: summary.commit || "not recorded", passed: summary.passed, total: summary.total, failing: summary.failing });
}
const passed = rows.reduce((a, r) => a + r.passed, 0), total = rows.reduce((a, r) => a + r.total, 0);
for (const r of rows) console.log(`${r.tag.padEnd(14)} ${String(r.passed).padStart(3)}/${r.total}  commit ${r.commit}  ${r.failing.join("; ")}`);
console.log(`\nALL full-suite runs on the tuned scenario set: ${passed}/${total} (${rows.length} suites)`);
