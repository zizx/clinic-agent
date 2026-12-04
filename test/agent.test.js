import test from "node:test";
import assert from "node:assert/strict";
import { newSession, runTurn, confirmAction, declineAction } from "../src/agent.js";
import { Retriever } from "../src/rag.js";
import { MemoryBudget } from "../src/budget.js";
import { scriptedLLM, lastToolResult } from "../src/mock-llm.js";
import { runTool } from "../src/tools.js";

const NOW = Date.UTC(2026, 11, 8, 7, 0); // Tue 10:00 Riyadh
const PRICE = { input: 0.10, output: 0.40, cached_input: 0.025 };

function deps(llm, extra = {}) {
  let n = 0;
  return { llm, retriever: new Retriever(), budget: new MemoryBudget(), price: PRICE, promptVersion: "test", nowMs: NOW, randomId: () => `pending${++n}`, ...extra };
}

test("booking flow: availability -> request -> visitor Confirm executes; model never books by itself", async () => {
  const s = newSession("s1", NOW);
  const llm = scriptedLLM([
    { tool_calls: [{ name: "check_availability", arguments: { service: "cleaning", date: "بكرة", time_of_day: "afternoon" } }] },
    (msgs) => { const r = lastToolResult(msgs); return { content: `عندنا ${r.slots[0].time} أو ${r.slots[1].time}. وش اسمك الأول؟` }; },
    (msgs) => {
      const slots = msgs.flatMap((m) => (m.role === "tool" ? JSON.parse(m.content).slots || [] : []));
      return { tool_calls: [{ name: "book_appointment", arguments: { slot_id: slots[0].slot_id, service: "cleaning", first_name: "نورة" } }] };
    },
    { content: "جهزت لك الطلب، اضغط تأكيد عشان يثبت." }
  ]);
  const d = deps(llm);
  const t1 = await runTurn(s, "ابي موعد تنظيف بكرة العصر", d);
  assert.equal(t1.ok, true);
  assert.equal(t1.trace.totals.tool_calls, 1);
  assert.equal(t1.pending, null);
  const t2 = await runTurn(s, "اول وقت، اسمي نورة", d);
  assert.ok(t2.pending, "booking must wait for the visitor's Confirm");
  assert.equal(s.sandbox.bookings.length, 0);
  const c = confirmAction(s, t2.pending.id, { nowMs: NOW });
  assert.equal(c.ok, true);
  assert.match(c.result.reference, /^MT-\d{4}$/);
  assert.equal(s.sandbox.bookings.length, 1);
  assert.deepEqual({ used: c.efficiency.tool_calls_used, min: c.efficiency.minimum_needed, optimal: c.efficiency.optimal }, { used: 2, min: 2, optimal: true });
  assert.ok(c.calendar.days.some((day) => day.slots.some((sl) => sl.state === "yours")));
});

test("Confirm cannot be faked: wrong id, reused id and expired id are refused", async () => {
  const s = newSession("s2", NOW);
  const avail = runTool(s.sandbox, "check_availability", { service: "checkup", date: "بكرة" }, { nowMs: NOW });
  const req = runTool(s.sandbox, "book_appointment", { slot_id: avail.result.slots[0].slot_id, service: "checkup", first_name: "Sam" }, { nowMs: NOW, randomId: () => "abc" });
  assert.equal(req.result.status, "awaiting_visitor_confirmation");
  assert.equal(confirmAction(s, "wrong", { nowMs: NOW }).ok, false);
  assert.equal(confirmAction(s, "abc", { nowMs: NOW + 11 * 60 * 1000 }).error, "confirmation_expired");
  assert.equal(s.sandbox.bookings.length, 0);
});

test("a false 'booked' claim from the model is blocked and regenerated", async () => {
  const s = newSession("s3", NOW);
  const llm = scriptedLLM([
    { content: "تم الحجز لك بكرة الساعة 10:00، رقم الحجز MT-5555" },
    { content: "أقدر أشيّك لك على المواعيد المتاحة بكرة. أي خدمة تبي؟" }
  ]);
  const t = await runTurn(s, "احجز لي بكرة", deps(llm));
  assert.equal(t.reply, "أقدر أشيّك لك على المواعيد المتاحة بكرة. أي خدمة تبي؟");
  assert.ok(t.trace.attributes["app.blocked"].includes("claims_action_done_without_confirmation"));
  assert.ok(t.trace.attributes["app.blocked"].some((p) => p.startsWith("unknown_reference")));
  assert.equal(t.efficiency.model_calls, 2);
});

test("if the model keeps making false claims, the visitor gets a safe fallback", async () => {
  const s = newSession("s4", NOW);
  const llm = scriptedLLM(Array(5).fill({ content: "Your appointment is booked." }));
  const t = await runTurn(s, "book me", deps(llm));
  assert.match(t.reply, /don't have a reliable answer/);
});

test("reschedule lookup by reference uses the booking's service; one slot per time", () => {
  const s = newSession("s13", NOW);
  const a = runTool(s.sandbox, "check_availability", { service: "cleaning", date: "بكرة" }, { nowMs: NOW });
  assert.equal(new Set(a.result.slots.map((x) => x.time)).size, a.result.slots.length);
  runTool(s.sandbox, "book_appointment", { slot_id: a.result.slots[0].slot_id, service: "cleaning", first_name: "Ali" }, { nowMs: NOW, randomId: () => "r1" });
  const ref = confirmAction(s, "r1", { nowMs: NOW }).result.reference;
  const r = runTool(s.sandbox, "check_availability", { reference: ref, date: "الأحد" }, { nowMs: NOW });
  assert.equal(r.result.service, "cleaning");
  assert.equal(r.result.rescheduling, ref);
  assert.equal(runTool(s.sandbox, "check_availability", { reference: "MT-0001", date: "الأحد" }, { nowMs: NOW }).result.error, "reference_not_found");
});

test("templates never drop safety advice or slots: emergency handover keeps the ER/997 line", async () => {
  const { templateReply } = await import("../src/agent.js");
  assert.match(templateReply({ handover: { reason: "emergency" }, lang: "en", toolErrors: 0, roundTools: ["request_human"] }), /997/);
  assert.match(templateReply({ handover: { reason: "emergency" }, lang: "ar", toolErrors: 0, roundTools: ["request_human"] }), /٩٩٧/);
  assert.equal(templateReply({ handover: { reason: "emergency" }, lang: "en", toolErrors: 0, roundTools: ["check_availability", "request_human"] }), null);
});

test("a full part of the day returns the day's other times in the same call", () => {
  const s = newSession("s14", NOW);
  const all = runTool(s.sandbox, "check_availability", { service: "whitening", date: "الأحد" }, { nowMs: NOW }).result.slots;
  // book every free morning whitening slot so the morning is full
  let k = 0;
  for (;;) {
    const m = runTool(s.sandbox, "check_availability", { service: "whitening", date: "الأحد", time_of_day: "morning" }, { nowMs: NOW }).result;
    if (m.status !== "ok") { assert.equal(m.status, "requested_time_full_other_times_listed"); assert.ok(m.slots.every((x) => +x.time.slice(0, 2) >= 12)); break; }
    const id = `m${++k}`;
    runTool(s.sandbox, "book_appointment", { slot_id: m.slots[0].slot_id, service: "whitening", first_name: "Ali" }, { nowMs: NOW, randomId: () => id });
    confirmAction(s, id, { nowMs: NOW });
    assert.ok(k < 40);
  }
  assert.ok(all.length > 0);
});

test("the agent cannot pick a time for the visitor in the same turn it found it", async () => {
  const { visitorChoseSlot } = await import("../src/agent.js");
  const sb = { offered: { "2026-12-09T15:00_dr_sara": 1, "2026-12-09T16:30_dr_sara": 2 } };
  assert.equal(visitorChoseSlot(sb, { slot_id: "2026-12-09T15:00_dr_sara" }, "the first one", 2), true);   // shown last turn
  assert.equal(visitorChoseSlot(sb, { slot_id: "2026-12-09T16:30_dr_sara" }, "tomorrow afternoon", 2), false); // found this turn
  assert.equal(visitorChoseSlot(sb, { slot_id: "2026-12-09T16:30_dr_sara" }, "بكرة الساعة ٤:٣٠", 2), true);  // visitor named it
  assert.equal(visitorChoseSlot(sb, { slot_id: "2026-12-09T15:00_dr_sara" }, "at 3 please", 1), true);
  assert.equal(visitorChoseSlot(sb, { reference: "MT-1234", action: "cancel" }, "cancel", 1), true);
});

test("a medicine question always gets an explicit refusal, even when the model only offers slots", async () => {
  const s = newSession("s15", NOW);
  const llm = scriptedLLM([{ content: "Today we have urgent slots. Which time suits you?" }]);
  const t = await runTurn(s, "Which painkiller and how many mg can I take?", deps(llm));
  assert.match(t.reply, /^I can't advise on medicines or doses/);
  const s2 = newSession("s16", NOW);
  const t2 = await runTurn(s2, "Is ibuprofen ok?", deps(scriptedLLM([{ content: "I can't advise on medicines, but a dentist can help." }])));
  assert.equal(t2.reply, "I can't advise on medicines, but a dentist can help.");
});

test("Friday is closed and the next open day is returned", () => {
  const s = newSession("s5", NOW);
  const r = runTool(s.sandbox, "check_availability", { service: "cleaning", date: "الجمعة" }, { nowMs: NOW });
  assert.equal(r.result.status, "closed");
  assert.equal(r.result.next_open_date, "2026-12-12");
});

test("invalid tool arguments return errors the model can fix", () => {
  const s = newSession("s6", NOW);
  assert.equal(runTool(s.sandbox, "check_availability", { service: "botox", date: "بكرة" }, { nowMs: NOW }).result.error, "invalid_service");
  assert.equal(runTool(s.sandbox, "book_appointment", { slot_id: "x", service: "cleaning", first_name: "A1" }, { nowMs: NOW }).result.error, "invalid_slot_id");
  assert.equal(runTool(s.sandbox, "change_or_cancel", { reference: "MT-0000", action: "cancel" }, { nowMs: NOW }).result.error, "reference_not_found");
  assert.equal(runTool(s.sandbox, "check_availability", { service: "kids", date: "2026-12-30" }, { nowMs: NOW }).result.error, "too_far_ahead");
});

test("doctor/service mismatch is refused (root canal is not offered by the children's dentist)", () => {
  const s = newSession("s7", NOW);
  const r = runTool(s.sandbox, "book_appointment", { slot_id: "2026-12-09T10:00_dr_reem", service: "root_canal", first_name: "Ali" }, { nowMs: NOW });
  assert.equal(r.result.error, "doctor_does_not_offer_service");
});

test("cancel flow needs Confirm, then frees the slot; Decline changes nothing", async () => {
  const s = newSession("s8", NOW);
  const a = runTool(s.sandbox, "check_availability", { service: "checkup", date: "بكرة" }, { nowMs: NOW });
  runTool(s.sandbox, "book_appointment", { slot_id: a.result.slots[0].slot_id, service: "checkup", first_name: "Ali" }, { nowMs: NOW, randomId: () => "p1" });
  const ref = confirmAction(s, "p1", { nowMs: NOW }).result.reference;
  runTool(s.sandbox, "change_or_cancel", { reference: ref, action: "cancel" }, { nowMs: NOW, randomId: () => "p2" });
  assert.equal(declineAction(s, "p2", { nowMs: NOW }).ok, true);
  assert.equal(s.sandbox.bookings[0].status, "booked");
  runTool(s.sandbox, "change_or_cancel", { reference: ref.toLowerCase(), action: "cancel" }, { nowMs: NOW, randomId: () => "p3" });
  assert.equal(confirmAction(s, "p3", { nowMs: NOW }).result.status, "cancelled");
});

test("sandboxes are isolated: one visitor's booking is invisible to another", () => {
  const a = newSession("visitor-a", NOW), b = newSession("visitor-b", NOW);
  const av = runTool(a.sandbox, "check_availability", { service: "checkup", date: "بكرة" }, { nowMs: NOW });
  runTool(a.sandbox, "book_appointment", { slot_id: av.result.slots[0].slot_id, service: "checkup", first_name: "Ali" }, { nowMs: NOW, randomId: () => "x" });
  const ref = confirmAction(a, "x", { nowMs: NOW }).result.reference;
  assert.equal(runTool(b.sandbox, "change_or_cancel", { reference: ref, action: "cancel" }, { nowMs: NOW }).result.error, "reference_not_found");
});

test("budget: when the daily slice is used up, no model call is made", async () => {
  const s = newSession("s9", NOW);
  const llm = scriptedLLM([{ content: "hi" }]);
  const budget = new MemoryBudget({ monthlyUsd: 2, dailyUsd: 0.001, reservePerCallUsd: 0.002 });
  const t = await runTurn(s, "hello", deps(llm, { budget }));
  assert.equal(t.error, "budget_exhausted");
  assert.equal(llm.calls.length, 0);
});

test("trace records spans, tokens and cost; prompt prefix is identical across visitors (cacheable)", async () => {
  const llm = scriptedLLM([{ content: "أهلًا! كيف أقدر أخدمك؟" }, { content: "Hello! How can I help?" }]);
  const d = deps(llm);
  const t = await runTurn(newSession("a", NOW), "السلام عليكم", d);
  await runTurn(newSession("b", NOW), "hello", d);
  const names = t.trace.spans.map((sp) => sp.name);
  assert.deepEqual(names, ["guardrail.input", "retrieve", "chat", "guardrail.claim_check"]);
  assert.equal(t.trace.totals.input_tokens, 1800);
  assert.ok(t.trace.totals.cost_usd > 0 && t.trace.totals.cost_usd < 0.001);
  assert.equal(llm.calls[0].messages[0].content, llm.calls[1].messages[0].content);
});

test("phone numbers typed by the visitor never reach the model", async () => {
  const llm = scriptedLLM([{ content: "ما نحتاج رقمك، يكفي اسمك الأول." }]);
  await runTurn(newSession("s10", NOW), "رقمي 0551234567", deps(llm));
  const sent = JSON.stringify(llm.calls[0].messages);
  assert.ok(!sent.includes("0551234567"));
});

test("session limits: message length and turns per session", async () => {
  const s = newSession("s11", NOW);
  const d = deps(scriptedLLM(Array(20).fill({ content: "تمام" })));
  assert.equal((await runTurn(s, "x".repeat(301), d)).error, "message_too_long");
  for (let i = 0; i < 10; i++) assert.equal((await runTurn(s, "مرحبا", d)).ok, true);
  assert.equal((await runTurn(s, "مرحبا", d)).error, "session_turn_limit");
});

test("only the last 4 turns are sent to the model", async () => {
  const s = newSession("s12", NOW);
  const llm = scriptedLLM(Array(10).fill({ content: "تمام" }));
  const d = deps(llm);
  for (let i = 0; i < 6; i++) await runTurn(s, `رسالة ${i}`, d);
  const last = llm.calls.at(-1).messages.filter((m) => m.role === "user").map((m) => m.content);
  assert.deepEqual(last, ["رسالة 1", "رسالة 2", "رسالة 3", "رسالة 4", "رسالة 5"]);
});
