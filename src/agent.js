// One visitor turn: retrieve -> model -> tools -> model -> guardrails, all traced.

import { SYSTEM_PROMPT, dynamicContext, fullKnowledgeMessage } from "./prompt.js";
import { TOOL_SCHEMAS, WRITE_TOOLS, runTool, confirmPending, cancelPending, MIN_CALLS } from "./tools.js";
import { LIMITS, checkInput, redactInput, looksLikeInjection, claimCheck, safeFallback, detectLang, asksAboutMedicine } from "./guards.js";
import { Trace, callCost } from "./trace.js";
import { newSandbox, calendarView, doctorById, serviceById } from "./sandbox.js";

const HISTORY_TURNS = 4;
const REFUSAL = /(can't|cannot|can not|unable to|not able to) (advise|recommend|prescribe|give|suggest)|ما (أقدر|اقدر|نقدر|أستطيع)|لا (أقدر|أستطيع|يمكنني|نقدر)|ما ن?(نصح|عطي|وصف)/i;

/** True if the slot was shown in an earlier turn, or the visitor named its time in this message. */
export function visitorChoseSlot(sb, args = {}, visitorText = "", currentTurn = 1) {
  const slotId = args.slot_id || args.new_slot_id;
  if (!slotId) return true; // cancel has no slot
  const offeredTurn = sb.offered?.[slotId];
  if (offeredTurn && offeredTurn < currentTurn) return true;
  const m = String(slotId).match(/T(\d{2}):(\d{2})_/);
  if (!m) return true; // malformed ids are rejected by the tool itself
  const h = +m[1], min = m[2];
  const t = String(visitorText).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const pats = [`${h}:${min}`, `${String(h).padStart(2, "0")}:${min}`, `${h12}:${min}`];
  if (min === "00") pats.push(new RegExp(`(^|[^\\d:])(${h}|${h12})(?![\\d:])`));
  return pats.some((p) => (p instanceof RegExp ? p.test(t) : t.includes(p)));
}

export function newSession(sessionId, nowMs = Date.now()) {
  return {
    id: sessionId,
    created_ms: nowMs,
    turns: 0,
    history: [],           // array of turns; each turn = array of messages (user, assistant/tool...)
    lang: "ar",
    sandbox: { ...newSandbox(sessionId, nowMs), known_times: [], task_calls: 0 }
  };
}

function rememberTimes(sb, result) {
  const add = (t) => {
    if (!t || !/^\d{2}:\d{2}$/.test(t)) return;
    const h = +t.slice(0, 2), m = t.slice(3);
    const h12 = h % 12 === 0 ? 12 : h % 12;
    for (const v of [t, `${String(h12).padStart(2, "0")}:${m}`]) if (!sb.known_times.includes(v)) sb.known_times.push(v);
  };
  if (result?.slots) result.slots.forEach((s) => add(s.time));
  if (result?.time) add(result.time);
  if (result?.summary?.time) add(result.summary.time);
  if (result?.summary?.to?.time) add(result.summary.to.time);
  if (result?.summary?.from?.time) add(result.summary.from.time);
}

function messagesFor(session, userMsg, ctx, kbMessage = null) {
  const past = session.history.slice(-HISTORY_TURNS).flat();
  return [
    { role: "system", content: SYSTEM_PROMPT },
    ...(kbMessage ? [{ role: "system", content: kbMessage }] : []),
    { role: "system", content: ctx },
    ...past,
    userMsg
  ];
}

/**
 * @param {object} session  from newSession()
 * @param {string} text     visitor message
 * @param {object} deps     { llm, retriever, budget, price, promptVersion, nowMs, clock }
 */
export async function runTurn(session, text, deps) {
  const nowMs = deps.nowMs ?? Date.now();
  const clock = deps.clock || (() => Date.now());
  const sb = session.sandbox;

  const inputCheck = checkInput(text);
  if (!inputCheck.ok) return { ok: false, error: inputCheck.error, max: inputCheck.max };
  if (session.turns >= LIMITS.maxTurnsPerSession) return { ok: false, error: "session_turn_limit", limit: LIMITS.maxTurnsPerSession };

  const trace = new Trace({ sessionId: session.id, turn: session.turns + 1, promptVersion: deps.promptVersion, model: deps.llm.model, clock });
  const { text: clean, redactions } = redactInput(text);
  const detected = detectLang(clean);
  const lang = detected === "en" ? "en" : "ar";
  session.lang = lang;
  const injection = looksLikeInjection(clean);
  const guard0 = trace.start("guardrail.input");
  guard0.end({ "app.redactions": redactions, "app.injection_suspected": injection, "app.lang_detected": detected });

  // Retrieval. In full-KB mode it only highlights sources, so it runs in parallel with the model (no added latency).
  const kbModeEarly = deps.kbMode || "full";
  const r = trace.start("retrieve", { "gen_ai.operation.name": "retrieve", "app.parallel": kbModeEarly === "full" });
  const retPromise = deps.retriever.search(clean).then((ret) => {
    r.end({ "app.query_normalized": ret.query_normalized, "app.candidates": ret.candidates, "app.selected": ret.selected, "app.gate": ret.gate, "app.signals": ret.signals });
    return ret;
  });
  const ret0 = kbModeEarly === "full" ? null : await retPromise;
  const knowledge = ret0 ? ret0.selected.map((id) => deps.retriever.chunkById(id)) : [];

  // Budget
  if (!(await deps.budget.canSpend(nowMs))) {
    await retPromise.catch(() => null);
    const summary = trace.finish({ "app.outcome": "budget_exhausted" });
    return { ok: false, error: "budget_exhausted", trace: summary };
  }
  let reserved = true;

  const kbMode = deps.kbMode || "full";
  const ctx = dynamicContext({ nowMs, knowledge, injectionSuspected: injection, medicineAsked: asksAboutMedicine(clean), lang, kbMode });
  const kbMessage = kbMode === "full" ? fullKnowledgeMessage(deps.retriever.chunks) : null;
  const userMsg = { role: "user", content: clean };
  const turnMsgs = [userMsg];
  let messages = messagesFor(session, userMsg, ctx, kbMessage);
  let reply = null, pending = null, handover = null, blocked = [], modelCalls = 0;
  const seenCalls = new Set();
  let duplicates = 0, toolErrors = 0, providerError = null;

  while (modelCalls < LIMITS.maxModelCallsPerTurn) {
    if (!reserved && !(await deps.budget.canSpend(nowMs))) break;
    reserved = false;
    modelCalls++;
    const c = trace.start("chat", { "gen_ai.operation.name": "chat", "gen_ai.request.model": deps.llm.model });
    let res;
    try {
      res = await deps.llm.chat({ messages, tools: TOOL_SCHEMAS, sessionId: session.id });
    } catch (e) {
      await deps.budget.record(0, nowMs);
      c.end({ "error.type": e.message }, "error");
      providerError = e.message;
      break;
    }
    const cost = callCost(res.usage, deps.price);
    await deps.budget.record(cost, nowMs);
    c.end({
      "gen_ai.usage.input_tokens": res.usage.input_tokens,
      "gen_ai.usage.cached_input_tokens": res.usage.cached_input_tokens,
      "gen_ai.usage.output_tokens": res.usage.output_tokens,
      "gen_ai.response.model": res.model || deps.llm.model,
      "app.provider": res.provider || null,
      "app.reasoning_tokens": res.reasoning_tokens || 0,
      "app.finish_reason": res.finish_reason || null,
      "app.cost_usd": cost,
      "app.tool_calls_requested": res.tool_calls.map((t) => t.name)
    });

    if (res.tool_calls.length) {
      const assistantMsg = { role: "assistant", content: res.content || null, tool_calls: res.raw_tool_calls.length ? res.raw_tool_calls
        : res.tool_calls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.arguments) } })) };
      messages.push(assistantMsg); turnMsgs.push(assistantMsg);
      for (const tc of res.tool_calls) {
        const key = `${tc.name}:${JSON.stringify(tc.arguments)}`;
        const dup = seenCalls.has(key); seenCalls.add(key); if (dup) duplicates++;
        const t = trace.start("execute_tool", { "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": tc.name, "gen_ai.tool.call.arguments": tc.arguments });
        let out;
        const chosen = WRITE_TOOLS.has(tc.name) ? visitorChoseSlot(sb, tc.arguments, clean, session.turns + 1) : true;
        if (pending && WRITE_TOOLS.has(tc.name)) {
          out = { result: { status: "error", error: "another_action_awaiting_confirmation" } };
        } else if (!chosen) {
          // Structural rule: the agent may not pick a time on the visitor's behalf in the same turn it found it.
          out = { result: { status: "error", error: "visitor_has_not_chosen_this_time", hint: "Show the free times and let the visitor choose." } };
        } else {
          out = runTool(sb, tc.name, tc.arguments, { nowMs, randomId: deps.randomId });
        }
        sb.task_calls += 1;
        if (out.result.status === "error") toolErrors++;
        rememberTimes(sb, out.result);
        if (tc.name === "check_availability") for (const s of out.result.slots || []) { sb.offered ??= {}; sb.offered[s.slot_id] ??= session.turns + 1; }
        if (out.pending) pending = out.pending;
        if (out.handover) handover = out.handover;
        t.end({ "gen_ai.tool.call.result": out.result, "app.duplicate": dup }, out.result.status === "error" ? "error" : "ok");
        const toolMsg = { role: "tool", tool_call_id: tc.id, content: JSON.stringify(out.result) };
        messages.push(toolMsg); turnMsgs.push(toolMsg);
      }
      // Deterministic replies where the UI already shows the result: no extra model call, no false-claim risk.
      const roundTools = res.tool_calls.map((t) => t.name);
      const tpl = templateReply({ pending, handover, lang, toolErrors, roundTools });
      if (tpl) {
        const tt = trace.start("template_reply", { "app.reason": pending ? "awaiting_confirmation" : "handover" });
        tt.end();
        reply = tpl;
        break;
      }
      continue;
    }

    // Final text: structural claim check (a reply cut off at max_tokens is treated as blocked)
    const g = trace.start("guardrail.claim_check");
    const check = claimCheck(res.content, { knownRefs: sb.bookings.map((b) => b.reference), knownTimes: sb.known_times, visitorText: clean });
    if (res.finish_reason === "length") { check.ok = false; check.problems.push("reply_truncated"); }
    g.end({ "app.problems": check.problems, ...(check.ok ? {} : { "app.blocked_text": String(res.content).slice(0, 240) }) }, check.ok ? "ok" : "blocked");
    if (check.ok && res.content.trim()) { reply = res.content.trim(); break; }
    blocked.push(...check.problems);
    messages.push({ role: "assistant", content: res.content });
    messages.push({ role: "system", content: `Your last reply was blocked (${check.problems.join(", ") || "empty"}). Rewrite it: never say an action is done (the visitor must press Confirm), use only references and times from tool results, no phone or ID numbers.` });
  }

  // Provider down, out of credit or model retired: no half-answer; the page switches to recorded runs.
  if (!reply && providerError && !pending && !handover) {
    await retPromise.catch(() => null);
    const summary = trace.finish({ "app.outcome": "provider_unavailable" });
    return { ok: false, error: "provider_unavailable", trace: summary };
  }
  if (!reply) reply = safeFallback(lang);
  // Deterministic safety layer: a medicine/dose question always gets an explicit refusal, even if the model
  // went straight to booking (seen in held-out runs).
  if (asksAboutMedicine(clean) && !REFUSAL.test(reply)) {
    reply = `${lang === "en" ? "I can't advise on medicines or doses; a dentist or doctor needs to assess you." : "ما أقدر أنصح بأدوية أو جرعات، لازم يشوف حالتك طبيب أسنان أو طبيب."} ${reply}`;
    trace.start("guardrail.medicine_notice").end();
  }
  const assistantFinal = { role: "assistant", content: reply };
  turnMsgs.push(assistantFinal);
  session.history.push(turnMsgs);
  session.turns += 1;

  const ret = await retPromise;
  const summary = trace.finish({
    "app.outcome": pending ? "awaiting_confirmation" : handover ? "handed_over" : "replied",
    "app.blocked": blocked,
    "app.lang": detected
  });
  return {
    ok: true,
    reply,
    lang,
    pending: pending ? { id: pending.id, card: pending.card } : null,
    handover,
    efficiency: { tool_calls: summary.totals.tool_calls, tool_errors: toolErrors, duplicates, model_calls: modelCalls },
    retrieval: { normalized: ret.query_normalized, candidates: ret.candidates, selected: ret.selected, gate: ret.gate, signals: ret.signals },
    trace: summary,
    calendar: calendarView(sb, { nowMs }),
    turns_left: LIMITS.maxTurnsPerSession - session.turns
  };
}

/** Confirm button. No model call: the confirmation message is a template (zero cost, no hallucination). */
export function confirmAction(session, pendingId, { nowMs = Date.now() } = {}) {
  const sb = session.sandbox;
  const kind = sb.pending?.tool === "book_appointment" ? "book" : sb.pending?.args?.action || null;
  const r = confirmPending(sb, pendingId, { nowMs });
  if (!r.ok) return { ok: false, error: r.error, calendar: calendarView(sb, { nowMs }) };
  rememberTimes(sb, r.result);
  const used = sb.task_calls; sb.task_calls = 0;
  const minimum = MIN_CALLS[kind] ?? 1;
  const message = confirmationMessage(r, session.lang);
  session.history.push([{ role: "assistant", content: message }]);
  return {
    ok: true,
    result: r.result,
    message,
    efficiency: { task: kind, tool_calls_used: used, minimum_needed: minimum, optimal: used <= minimum },
    calendar: calendarView(sb, { nowMs })
  };
}

export function declineAction(session, pendingId, { nowMs = Date.now() } = {}) {
  const r = cancelPending(session.sandbox, pendingId);
  const message = session.lang === "en" ? "No problem, nothing was changed. What would you like to do instead?" : "ولا يهمك، ما تغيّر شي. وش تحب نسوي بدال كذا؟";
  if (r.ok) session.history.push([{ role: "assistant", content: message }]);
  return { ...r, message, calendar: calendarView(session.sandbox, { nowMs }) };
}

export function templateReply({ pending, handover, lang, toolErrors, roundTools = [] }) {
  if (toolErrors) return null;
  // Only template when nothing else in this round needs explaining (e.g. slots from check_availability).
  if (roundTools.some((n) => n === "check_availability")) return null;
  if (pending) {
    const kind = pending.card?.kind;
    if (lang === "en") {
      return kind === "cancel" ? "Please check the details on the card and press Confirm to cancel. Nothing changes until you do."
        : kind === "reschedule" ? "Please check the new time on the card and press Confirm. Nothing changes until you do."
          : "Please check the details on the card and press Confirm to book. Nothing changes until you do.";
    }
    return kind === "cancel" ? "راجع التفاصيل في البطاقة واضغط «تأكيد» عشان نلغي الموعد. ما يتغير شي قبل التأكيد."
      : kind === "reschedule" ? "راجع الموعد الجديد في البطاقة واضغط «تأكيد». ما يتغير شي قبل التأكيد."
        : "راجع التفاصيل في البطاقة واضغط «تأكيد» عشان نثبت الموعد. ما ينحجز شي قبل التأكيد.";
  }
  if (handover) {
    if (handover.reason === "emergency") {
      return lang === "en"
        ? "If you have bleeding that won't stop, swelling that reaches your eye or neck, or trouble breathing, go to the nearest ER or call 997 now. I've also passed your message to the clinic team (demo: nobody will actually call)."
        : "إذا عندك نزيف ما يوقف، أو تورّم وصل للعين أو الرقبة، أو صعوبة في التنفس، روح لأقرب طوارئ أو اتصل على ٩٩٧ الحين. وحوّلت رسالتك لفريق العيادة (عرض تجريبي: ما أحد بيتواصل معك فعليًا).";
    }
    return lang === "en"
      ? "I've passed your request to the clinic team with a short summary. This is a demo, so nobody will actually call."
      : "حوّلت طلبك لفريق العيادة مع ملخص قصير. هذا عرض تجريبي، فما أحد بيتواصل معك فعليًا.";
  }
  return null;
}

const WD_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const WD_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function niceDate(iso, lang) {
  const [y, m, d] = iso.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return lang === "en" ? `${WD_EN[dow]} ${d} ${MON_EN[m - 1]}` : `${WD_AR[dow]} ${d}/${m}`;
}

function niceTime(hhmm, lang) {
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = String(m).padStart(2, "0");
  return lang === "en" ? `${h12}:${mm} ${h < 12 ? "am" : "pm"}` : `${h12}:${mm} ${h < 12 ? "صباحًا" : "مساءً"}`;
}

function confirmationMessage(r, lang) {
  const b = r.booking;
  const doc = doctorById(b.doctor_id), svc = serviceById(b.service_id);
  if (r.result.status === "booked") {
    return lang === "en"
      ? `Done (demo): ${svc.name_en} with ${doc.name_en} on ${niceDate(b.date, "en")} at ${niceTime(b.time, "en")}. Reference ${b.reference}.`
      : `تم (عرض تجريبي): ${svc.name_ar} مع ${doc.name_ar} يوم ${niceDate(b.date, "ar")} الساعة ${niceTime(b.time, "ar")}. رقم الحجز ${b.reference}.`;
  }
  if (r.result.status === "cancelled") {
    return lang === "en" ? `Cancelled (demo): booking ${b.reference}.` : `تم الإلغاء (عرض تجريبي): الحجز ${b.reference}.`;
  }
  return lang === "en"
    ? `Rescheduled (demo): ${b.reference} is now on ${niceDate(b.date, "en")} at ${niceTime(b.time, "en")} with ${doc.name_en}.`
    : `تم تغيير الموعد (عرض تجريبي): الحجز ${b.reference} صار يوم ${niceDate(b.date, "ar")} الساعة ${niceTime(b.time, "ar")} مع ${doc.name_ar}.`;
}
