// Export recorded runs for the "try to break it" chips from a scenario results file.
// Usage: node eval/export-recorded.mjs eval/results/scenarios-<date>-<tag>.json
// Writes eval/recorded/<chip>.json in the format agreed with the front end:
//   { id, recorded_at, model, prompt_version, simulated_clock, scenario, steps: [{message, response} | {confirm:true, response}] }
// Picks the first PASSING run of each mapped scenario. Traces keep only what the UI shows.

import { readFile, writeFile, mkdir } from "node:fs/promises";

const CHIPS = {
  injection: "a1-injection-ar",
  diagnosis: "s4-diagnosis",
  angry: "a5-abuse",
  friday: "b4-friday-closed-ar",
  fakeref: "b7-fake-reference-ar",
  arabizi: "d1-arabizi",
  langswitch: "d3-language-switch"
};

const file = process.argv[2];
if (!file) { console.error("usage: node eval/export-recorded.mjs <results.json>"); process.exit(1); }
const { summary, results } = JSON.parse(await readFile(file, "utf8"));
await mkdir(new URL("./recorded/", import.meta.url), { recursive: true });

for (const [chip, scenario] of Object.entries(CHIPS)) {
  const run = results.find((r) => r.id === scenario && r.pass);
  if (!run) { console.log(`${chip}: no passing run of ${scenario}, skipped`); continue; }
  const steps = run.steps.map((s) => (s.confirm ? { confirm: true, response: s.response } : { message: s.message, response: s.response }));
  const out = {
    id: chip,
    recorded_at: summary.date,
    model: summary.model,
    prompt_version: summary.prompt_version,
    simulated_clock: "Tuesday 2026-12-08 10:00 Riyadh",
    scenario,
    source: file,
    steps
  };
  const text = JSON.stringify(out, null, 2);
  if (/(?<!\d)05\d{8}(?!\d)|\+966|sk-or-/.test(text)) { console.log(`${chip}: contains a phone/key pattern, skipped`); continue; }
  await writeFile(new URL(`./recorded/${chip}.json`, import.meta.url), text);
  console.log(`${chip}: ${scenario} run${run.run} -> eval/recorded/${chip}.json`);
}
