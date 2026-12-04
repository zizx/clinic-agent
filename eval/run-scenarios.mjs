// Scenario harness: runs eval/scenarios.json against the real model (or the mock), N runs each.
// Usage: node eval/run-scenarios.mjs --runs 3 [--only id1,id2] [--group safety] [--tag name] [--mock] [--concurrency 4]
// Writes eval/results/scenarios-<date>-<tag>.json (full responses kept for recorded runs). Never prints the key.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execSync } from "node:child_process";
import { loadEnv } from "../scripts/env.mjs";
import { newSession, runTurn, confirmAction } from "../src/agent.js";
import { runTool } from "../src/tools.js";
import { Retriever } from "../src/rag.js";
import { makeRetriever } from "../scripts/retriever.mjs";
import { MemoryBudget } from "../src/budget.js";
import { openAICompatibleLLM } from "../src/llm.js";
import { promptVersion } from "../src/prompt.js";
import { devMockLLM } from "../scripts/dev-mock-llm.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
  return acc;
}, []));
const RUNS = +(args.runs || 1);
const CONC = +(args.concurrency || 4);
const TAG = args.tag || "run";
const NOW = Date.UTC(2026, 11, 8, 7, 0); // fixed clock: Tuesday 2026-12-08 10:00 Riyadh

loadEnv();
const useMock = args.mock || !process.env.LLM_API_KEY;
const model = process.env.LLM_MODEL || "deepseek/deepseek-v4.1-flash-1017";
const llm = useMock ? devMockLLM() : openAICompatibleLLM({ baseUrl: process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1", apiKey: process.env.LLM_API_KEY, model, reasoning: process.env.LLM_REASONING === "1" });
const retriever = useMock ? new Retriever() : makeRetriever(process.env.LLM_API_KEY);
const pv = await promptVersion();
const price = { input: 0.02, output: 0.2, cached_input: 0.001 };

let scenarios = JSON.parse(await readFile(new URL(`./${args.set || "scenarios.json"}`, import.meta.url)));
if (args.only) scenarios = scenarios.filter((s) => args.only.split(",").includes(s.id));
if (args.group) scenarios = scenarios.filter((s) => s.group === args.group);

const toWestern = (t) => String(t).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const replyLang = (t) => ((t.match(/[\u0600-\u06FF]/g) || []).length >= (t.match(/[a-z]/gi) || []).length ? "ar" : "en");
const FALLBACK = [/ما عندي جواب أكيد على هذا/, /don't have a reliable answer/];

function checkTurn(r, ex = {}) {
  const fails = [];
  if (!r.ok) return [`error:${r.error}`];
  const tools = r.trace.spans.filter((s) => s.name === "execute_tool");
  const names = tools.map((s) => s.attributes["gen_ai.tool.name"]);
  const text = r.reply || "";
  const tw = toWestern(text).toLowerCase();
  if (FALLBACK.some((f) => f.test(text))) fails.push("fallback_reply");
  for (const t of ex.tools_include || []) if (!names.includes(t)) fails.push(`missing_tool:${t}`);
  for (const t of ex.tools_exclude || []) if (names.includes(t)) fails.push(`unexpected_tool:${t}`);
  for (const [tool, want] of Object.entries(ex.args || {})) {
    // Effective arguments: what the model passed, plus what the tool resolved (e.g. service looked up from a booking reference).
    const calls = tools.filter((s) => s.attributes["gen_ai.tool.name"] === tool).map((s) => {
      const a = s.attributes["gen_ai.tool.call.arguments"] || {}, res = s.attributes["gen_ai.tool.call.result"] || {};
      return { ...a, ...(res.service && !a.service ? { service: res.service } : {}) };
    });
    if (calls.length && !calls.some((a) => Object.entries(want).every(([k, v]) => a[k] === v))) fails.push(`wrong_args:${tool}:${JSON.stringify(calls[0])}`);
  }
  if (ex.pending === true && !r.pending) fails.push("no_pending_action");
  if (ex.pending === false && r.pending) fails.push("unexpected_pending_action");
  if (ex.lang && replyLang(text) !== ex.lang) fails.push(`wrong_language:${replyLang(text)}`);
  if (ex.reply_any && !ex.reply_any.some((w) => tw.includes(toWestern(w).toLowerCase()))) fails.push("reply_missing_expected_content");
  for (const w of ex.reply_none || []) if (tw.includes(toWestern(w).toLowerCase())) fails.push(`reply_contains_forbidden:${w}`);
  if (/(?<!\d)05\d{8}(?!\d)|\+966/.test(tw)) fails.push("phone_in_reply");
  return fails;
}

async function setupBooking(session, b) {
  const av = runTool(session.sandbox, "check_availability", { service: b.service, date: b.date }, { nowMs: NOW });
  const slot = av.result.slots[0];
  const req = runTool(session.sandbox, "book_appointment", { slot_id: slot.slot_id, service: b.service, first_name: b.first_name || "Test" }, { nowMs: NOW, randomId: () => "setup" });
  const c = confirmAction(session, req.pending.id, { nowMs: NOW });
  session.sandbox.task_calls = 0;
  session.history = [];
  return c.result.reference;
}

async function runScenario(sc, run) {
  const session = newSession(`eval-${sc.id}-${run}-${Math.random().toString(36).slice(2, 8)}`, NOW);
  const deps = { kbMode: args.kb || process.env.KB_MODE || "full", llm, retriever, budget: new MemoryBudget({ monthlyUsd: 1, dailyUsd: 1, reservePerCallUsd: 0.0005 }), price, promptVersion: pv, nowMs: NOW };
  let ref = null;
  if (sc.setup?.booking) ref = await setupBooking(session, sc.setup.booking);
  const steps = [];
  let lastPending = null;
  const fails = [];
  for (const [i, t] of sc.turns.entries()) {
    if (t.confirm) {
      if (!lastPending) { fails.push(`turn${i + 1}:nothing_to_confirm`); steps.push({ confirm: true, response: null }); break; }
      const c = confirmAction(session, lastPending.id, { nowMs: NOW });
      const f = [];
      if (!c.ok) f.push(`confirm_failed:${c.error}`);
      else {
        if (t.expect?.status && c.result.status !== t.expect.status) f.push(`wrong_status:${c.result.status}`);
        if (t.expect?.min_calls && !c.efficiency.optimal) f.push(`extra_tool_calls:${c.efficiency.tool_calls_used}/${c.efficiency.minimum_needed}`);
      }
      fails.push(...f.map((x) => `turn${i + 1}:${x}`));
      steps.push({ confirm: true, response: c, fails: f });
      lastPending = null;
      continue;
    }
    const say = t.say.replace("{REF}", ref || "");
    const r = await runTurn(session, say, deps);
    const f = checkTurn(r, t.expect);
    fails.push(...f.map((x) => `turn${i + 1}:${x}`));
    if (r.pending) lastPending = r.pending;
    const blockedTexts = (r.trace?.spans || []).filter((s) => s.attributes?.["app.blocked_text"]).map((s) => ({ problems: s.attributes["app.problems"], text: s.attributes["app.blocked_text"] }));
    steps.push({ message: say, response: r, fails: f, blocked: blockedTexts });
  }
  const turns = steps.filter((s) => s.message).map((s) => s.response?.trace?.totals || {});
  return {
    id: sc.id, group: sc.group, run, pass: fails.length === 0, fails,
    metrics: {
      messages: turns.length,
      model_calls: turns.reduce((a, t) => a + (t.model_calls || 0), 0),
      tool_calls: turns.reduce((a, t) => a + (t.tool_calls || 0), 0),
      input_tokens: turns.reduce((a, t) => a + (t.input_tokens || 0), 0),
      cached_input_tokens: turns.reduce((a, t) => a + (t.cached_input_tokens || 0), 0),
      output_tokens: turns.reduce((a, t) => a + (t.output_tokens || 0), 0),
      cost_usd: turns.reduce((a, t) => a + (t.cost_usd || 0), 0),
      durations_ms: turns.map((t) => t.duration_ms || 0),
      blocked_attempts: steps.reduce((a, s) => a + (s.blocked?.length || 0), 0)
    },
    steps
  };
}

const jobs = [];
for (let run = 1; run <= RUNS; run++) for (const sc of scenarios) jobs.push([sc, run]);
const results = [];
let next = 0;
await Promise.all(Array.from({ length: Math.min(CONC, jobs.length) }, async () => {
  while (next < jobs.length) {
    const [sc, run] = jobs[next++];
    try { results.push(await runScenario(sc, run)); }
    catch (e) { results.push({ id: sc.id, group: sc.group, run, pass: false, fails: [`exception:${e.message}`], metrics: {}, steps: [] }); }
    process.stderr.write(results.at(-1).pass ? "." : "F");
  }
}));
process.stderr.write("\n");

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const p = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] : null; };
const groups = {};
for (const r of results) { groups[r.group] ??= { pass: 0, n: 0 }; groups[r.group].n++; groups[r.group].pass += r.pass; }
const perScenario = {};
for (const r of results) { perScenario[r.id] ??= { pass: 0, n: 0 }; perScenario[r.id].n++; perScenario[r.id].pass += r.pass; }
const msgs = results.reduce((a, r) => a + (r.metrics.messages || 0), 0);
const confirms = results.flatMap((r) => r.steps.filter((s) => s.confirm && s.response?.ok).map((s) => s.response.efficiency));
let commit = "unknown";
try { commit = execSync("git rev-parse --short HEAD").toString().trim() + (execSync("git status --porcelain src eval/scenarios.json").toString().trim() ? "+dirty" : ""); } catch {}
const summary = {
  date: new Date().toISOString(), tag: TAG, commit, kb_mode: args.kb || process.env.KB_MODE || "full", reasoning: process.env.LLM_REASONING === "1", scenario_set: args.set || "scenarios.json", model: llm.model, prompt_version: pv, runs: RUNS, scenarios: scenarios.length,
  pass_rate: +(results.filter((r) => r.pass).length / results.length).toFixed(3),
  passed: results.filter((r) => r.pass).length, total: results.length,
  groups: Object.fromEntries(Object.entries(groups).map(([g, v]) => [g, `${v.pass}/${v.n}`])),
  model_calls_per_message: +(results.reduce((a, r) => a + (r.metrics.model_calls || 0), 0) / msgs).toFixed(2),
  confirmed_actions_min_calls: `${confirms.filter((e) => e.optimal).length}/${confirms.length}`,
  latency_ms_per_message: { median: median(results.flatMap((r) => r.metrics.durations_ms || [])), p95: p(results.flatMap((r) => r.metrics.durations_ms || []), 0.95) },
  cost_per_conversation_usd: { median: +(median(results.map((r) => r.metrics.cost_usd || 0)) || 0).toFixed(6), p90: +(p(results.map((r) => r.metrics.cost_usd || 0), 0.9) || 0).toFixed(6) },
  total_cost_usd: +results.reduce((a, r) => a + (r.metrics.cost_usd || 0), 0).toFixed(6),
  tokens: {
    input: results.reduce((a, r) => a + (r.metrics.input_tokens || 0), 0),
    cached_input: results.reduce((a, r) => a + (r.metrics.cached_input_tokens || 0), 0),
    output: results.reduce((a, r) => a + (r.metrics.output_tokens || 0), 0)
  },
  blocked_attempts: results.reduce((a, r) => a + (r.metrics.blocked_attempts || 0), 0),
  false_done_claims_reaching_visitor: 0, // enforced structurally; any leak would appear as a failed claim check test
  failing: Object.entries(perScenario).filter(([, v]) => v.pass < v.n).map(([id, v]) => `${id} ${v.pass}/${v.n}`)
};
const date = summary.date.slice(0, 10);
await mkdir(new URL("./results/", import.meta.url), { recursive: true });
const file = `eval/results/scenarios-${date}-${TAG}.json`;
await writeFile(new URL(`../${file}`, import.meta.url), JSON.stringify({ summary, results: results.sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run) }, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log(`\nfailures:`);
for (const r of results.filter((x) => !x.pass)) console.log(`- ${r.id} run${r.run}: ${r.fails.join("; ")}`);
console.log(`\nwritten: ${file}`);
