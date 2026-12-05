import test from "node:test";
import { SESSIONS_PER_IP_PER_DAY } from "../src/store.js";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store.js";
import { MemoryBudget } from "../src/budget.js";
import { Retriever } from "../src/rag.js";
import { devMockLLM } from "../scripts/dev-mock-llm.mjs";

const NOW = Date.UTC(2026, 11, 8, 7, 0);

function mkApp(extra = {}) {
  const store = new MemoryStore();
  let n = 0;
  const app = createApp({ store, budget: new MemoryBudget(), llm: devMockLLM(), retriever: new Retriever(), price: { input: 0.1, output: 0.4, cached_input: 0.025 }, promptVersion: "t", now: () => NOW, randomId: () => `id${++n}`, ...extra });
  const call = async (path, body, ip = "1.2.3.4") => {
    const r = await app(new Request(`http://x${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: body ? JSON.stringify(body) : undefined }));
    return { status: r.status, body: await r.json() };
  };
  return { app, store, call };
}

test("end-to-end over HTTP: session -> chat -> confirm -> stats", async () => {
  const { call, store } = mkApp();
  const s = await call("/api/session", {});
  assert.equal(s.status, 200);
  const sid = s.body.session_id;
  const t1 = await call("/api/chat", { session_id: sid, message: "ابي موعد تنظيف بكرة" });
  assert.equal(t1.status, 200);
  assert.ok(t1.body.trace.spans.some((sp) => sp.name === "execute_tool"));
  const t2 = await call("/api/chat", { session_id: sid, message: "اسمي نورة" });
  assert.ok(t2.body.pending?.id);
  const c = await call("/api/confirm", { session_id: sid, pending_id: t2.body.pending.id });
  assert.equal(c.status, 200);
  assert.match(c.body.result.reference, /^MT-\d{4}$/);
  const st = await call("/api/stats");
  assert.equal(st.body.demo_conversations, 1);
  assert.equal(st.body.tools.confirmed_actions, 1);
  assert.equal(st.body.tools.confirmed_with_minimum_calls, "1/1");
  assert.ok(st.body.budget.spent_usd > 0);
  assert.ok(!JSON.stringify(st.body).includes("نورة"), "stats never contain transcript content");
  assert.equal(store.turns.length, 2);
});

test("calendar preview needs no session, costs nothing and includes doctor names", async () => {
  const { call, store } = mkApp();
  const r = await call("/api/calendar/preview");
  assert.equal(r.status, 200);
  assert.ok(r.body.calendar.days.length >= 1);
  assert.deepEqual(r.body.calendar.doctors.map((d) => d.id), ["dr_sara", "dr_fahad", "dr_reem"]);
  assert.equal(store.sessions.size, 0);
  assert.equal(store.ipDay.size, 0);
});

test("per-IP session limit and unknown sessions", async () => {
  const { call } = mkApp();
  for (let i = 0; i < SESSIONS_PER_IP_PER_DAY; i++) assert.equal((await call("/api/session", {}, "9.9.9.9")).status, 200);
  const over = await call("/api/session", {}, "9.9.9.9");
  assert.equal(over.status, 429);
  assert.equal(over.body.mode, "recorded");
  assert.equal((await call("/api/chat", { session_id: "nope", message: "hi" })).status, 404);
});

test("provider failure (402/outage/retired model) switches the page to recorded mode, not a broken turn", async () => {
  const failing = { model: "x", async chat() { throw new Error("llm_http_402"); } };
  const { call } = mkApp({ llm: failing });
  const s = await call("/api/session", {});
  const r = await call("/api/chat", { session_id: s.body.session_id, message: "مرحبا" });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, "provider_unavailable");
  assert.equal(r.body.mode, "recorded");
});

test("public stats do not reveal today's remaining budget", async () => {
  const { call } = mkApp();
  const st = await call("/api/stats");
  assert.equal(st.body.budget.today_spent_usd, undefined);
  assert.equal(st.body.budget.today_limit_usd, undefined);
  assert.equal(st.body.budget.limit_usd, 2);
});

test("no raw IP is stored", async () => {
  const { call, store } = mkApp();
  await call("/api/session", {}, "203.0.113.77");
  assert.ok(![...store.ipDay.keys()].some((k) => k.includes("203.0.113.77")));
});

test("kill switch pauses live chat and points to recorded mode", async () => {
  const { call } = mkApp({ killSwitch: true });
  const r = await call("/api/session", {});
  assert.equal(r.status, 503);
  assert.equal(r.body.mode, "recorded");
});

test("Turnstile is required when a secret is configured", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ success: false }));
  const { call } = mkApp({ turnstileSecret: "s", fetchImpl });
  assert.equal((await call("/api/session", {})).status, 403);
});
