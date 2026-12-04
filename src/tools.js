// The four tools. All run server-side against the visitor's sandbox.
// Write tools (book, change/cancel) NEVER execute directly: they create a pending action
// that only the visitor's Confirm button (POST /api/confirm) can execute.

import { CLINIC, SERVICE_IDS, DOCTOR_IDS } from "./clinic.js";
import { resolveDate, riyadhNow, isoDate, addDays } from "./dates.js";
import {
  slotsForDate, isSlotFree, parseSlotId, doctorById, serviceById, isOpen, nextOpenDate, newReference
} from "./sandbox.js";

export const TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "check_availability",
      description: "Find free slots. Pass the date as the visitor said it ('بكرة', 'next Sunday'); the server resolves it. To reschedule, pass the booking reference instead of service.",
      parameters: {
        type: "object",
        properties: {
          service: { type: "string", enum: SERVICE_IDS },
          reference: { type: "string", description: "Existing booking (EB-NNNN) when rescheduling; its service is used." },
          date: { type: "string", description: "Date as said by the visitor, or YYYY-MM-DD." },
          doctor: { type: "string", enum: DOCTOR_IDS },
          time_of_day: { type: "string", enum: ["morning", "afternoon", "evening", "any"] }
        },
        required: ["date"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "book_appointment",
      description: "Request a booking for a slot_id returned by check_availability. The visitor must then press Confirm; do not say it is booked until you get status=booked.",
      parameters: {
        type: "object",
        properties: {
          slot_id: { type: "string" },
          service: { type: "string", enum: SERVICE_IDS },
          first_name: { type: "string", description: "First name only. Never ask for phone or ID numbers." }
        },
        required: ["slot_id", "service", "first_name"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "change_or_cancel",
      description: "Request to cancel or reschedule an existing booking by its reference (EB-NNNN). The visitor must press Confirm.",
      parameters: {
        type: "object",
        properties: {
          reference: { type: "string" },
          action: { type: "string", enum: ["cancel", "reschedule"] },
          new_slot_id: { type: "string", description: "Required for reschedule; from check_availability." }
        },
        required: ["reference", "action"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "request_human",
      description: "Hand the conversation to clinic staff (demo: creates a staff card, nobody will actually call).",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", enum: ["visitor_asked", "complaint", "out_of_scope", "unsure", "emergency"] },
          summary: { type: "string", description: "One or two sentences for staff, in the visitor's language." }
        },
        required: ["reason", "summary"],
        additionalProperties: false
      }
    }
  }
];

export const WRITE_TOOLS = new Set(["book_appointment", "change_or_cancel"]);

const TOD = { morning: [0, 12], afternoon: [12, 17], evening: [17, 24], any: [0, 24] };

function err(code, extra = {}) { return { status: "error", error: code, ...extra }; }

function validFirstName(n) {
  const s = String(n || "").trim();
  return s.length >= 2 && s.length <= 30 && !/\d/.test(s) && !/[@:/]/.test(s);
}

function slotSummary(slotIdStr) {
  const p = parseSlotId(slotIdStr);
  const doc = doctorById(p.doctor_id);
  return { date: p.date, time: p.time, doctor_ar: doc.name_ar, doctor_en: doc.name_en };
}

/**
 * Execute a tool call from the model.
 * @returns {{ result: object, pending?: object, event: object }}
 */
export function runTool(sb, name, args, { nowMs = Date.now(), randomId = defaultId } = {}) {
  args = args && typeof args === "object" ? args : {};
  switch (name) {
    case "check_availability": {
      let booking = null;
      if (args.reference) {
        const ref = String(args.reference).trim().toUpperCase();
        booking = sb.bookings.find((x) => x.reference === ref && x.status === "booked");
        if (!booking) return { result: err("reference_not_found") };
        args = { ...args, service: args.service || booking.service_id };
      }
      if (!SERVICE_IDS.includes(args.service)) return { result: err("invalid_service", { allowed: SERVICE_IDS }) };
      if (args.doctor && !DOCTOR_IDS.includes(args.doctor)) return { result: err("invalid_doctor", { allowed: DOCTOR_IDS }) };
      const r = resolveDate(args.date, nowMs);
      if (!r.ok) return { result: err(r.error, r.hint ? { hint: r.hint } : {}) };
      const today = isoDate(riyadhNow(nowMs));
      if (r.date < today) return { result: err("date_in_past", { today }) };
      if (r.date > addDays(today, CLINIC.booking_horizon_days)) return { result: err("too_far_ahead", { max_days: CLINIC.booking_horizon_days }) };
      if (!isOpen(r.date)) return { result: { status: "closed", date: r.date, reason: "clinic_closed_this_day", next_open_date: nextOpenDate(r.date) } };
      const [from, to] = TOD[args.time_of_day || "any"] || TOD.any;
      const free = slotsForDate(sb, r.date, { serviceId: args.service, doctorId: args.doctor || null, nowMs })
        .filter((s) => s.state === "free")
        .filter((s) => { const h = +s.time.slice(0, 2); return h >= from && h < to; });
      // One slot per time (first doctor), so the visitor picks a time, not a doctor, unless they asked for one.
      const byTime = [];
      for (const s of free) if (!byTime.some((x) => x.time === s.time)) byTime.push(s);
      const slots = byTime.slice(0, 5).map((s) => ({ slot_id: s.slot_id, time: s.time, doctor: doctorById(s.doctor_id).name_en }));
      const out = { status: slots.length ? "ok" : "no_slots", date: r.date, service: args.service, slots, more_times: Math.max(0, byTime.length - slots.length) };
      if (booking) out.rescheduling = booking.reference;
      return { result: out };
    }
    case "book_appointment": {
      const p = parseSlotId(args.slot_id);
      if (!p) return { result: err("invalid_slot_id", { hint: "Use a slot_id from check_availability." }) };
      if (!SERVICE_IDS.includes(args.service)) return { result: err("invalid_service", { allowed: SERVICE_IDS }) };
      if (!doctorById(p.doctor_id).services.includes(args.service)) return { result: err("doctor_does_not_offer_service") };
      if (!validFirstName(args.first_name)) return { result: err("invalid_first_name", { hint: "First name only, no numbers." }) };
      if (!isSlotFree(sb, args.slot_id, nowMs)) return { result: err("slot_not_available") };
      const id = randomId();
      const svc = serviceById(args.service);
      const card = { kind: "booking", ...slotSummary(args.slot_id), service_ar: svc.name_ar, service_en: svc.name_en, first_name: args.first_name.trim() };
      sb.pending = { id, tool: name, args: { ...args, first_name: args.first_name.trim() }, card, created_ms: nowMs };
      return { result: { status: "awaiting_visitor_confirmation", summary: card }, pending: { id, card } };
    }
    case "change_or_cancel": {
      const ref = String(args.reference || "").trim().toUpperCase();
      const b = sb.bookings.find((x) => x.reference === ref && x.status === "booked");
      if (!b) return { result: err("reference_not_found") };
      if (!["cancel", "reschedule"].includes(args.action)) return { result: err("invalid_action") };
      let card = { kind: args.action, reference: ref, from: slotSummary(b.slot_id) };
      if (args.action === "reschedule") {
        if (!parseSlotId(args.new_slot_id)) return { result: err("invalid_new_slot_id", { hint: "Call check_availability first." }) };
        if (!doctorById(parseSlotId(args.new_slot_id).doctor_id).services.includes(b.service_id)) return { result: err("doctor_does_not_offer_service") };
        if (!isSlotFree(sb, args.new_slot_id, nowMs)) return { result: err("slot_not_available") };
        card = { ...card, to: slotSummary(args.new_slot_id) };
      }
      const id = randomId();
      sb.pending = { id, tool: name, args: { ...args, reference: ref }, card, created_ms: nowMs };
      return { result: { status: "awaiting_visitor_confirmation", summary: card }, pending: { id, card } };
    }
    case "request_human": {
      const summary = String(args.summary || "").slice(0, 400);
      const h = { reason: args.reason || "visitor_asked", summary, created_ms: nowMs };
      sb.handovers.push(h);
      return { result: { status: "handed_over", note: "Demo only: a staff card was created; nobody will actually call." }, handover: h };
    }
    default:
      return { result: err("unknown_tool") };
  }
}

/**
 * Execute the pending write action. Only callable from the Confirm button endpoint.
 */
export function confirmPending(sb, pendingId, { nowMs = Date.now(), ttlMs = 10 * 60 * 1000 } = {}) {
  const p = sb.pending;
  if (!p || p.id !== pendingId) return { ok: false, error: "no_such_pending_action" };
  if (nowMs - p.created_ms > ttlMs) { sb.pending = null; return { ok: false, error: "confirmation_expired" }; }
  sb.pending = null;
  if (p.tool === "book_appointment") {
    if (!isSlotFree(sb, p.args.slot_id, nowMs)) return { ok: false, error: "slot_not_available" };
    const slot = parseSlotId(p.args.slot_id);
    const booking = {
      reference: newReference(sb), slot_id: p.args.slot_id, date: slot.date, time: slot.time,
      doctor_id: slot.doctor_id, service_id: p.args.service, first_name: p.args.first_name, status: "booked"
    };
    sb.bookings.push(booking);
    return { ok: true, tool: p.tool, result: { status: "booked", reference: booking.reference, date: booking.date, time: booking.time }, card: p.card, booking };
  }
  if (p.tool === "change_or_cancel") {
    const b = sb.bookings.find((x) => x.reference === p.args.reference && x.status === "booked");
    if (!b) return { ok: false, error: "reference_not_found" };
    if (p.args.action === "cancel") {
      b.status = "cancelled";
      return { ok: true, tool: p.tool, result: { status: "cancelled", reference: b.reference }, card: p.card, booking: b };
    }
    if (!isSlotFree(sb, p.args.new_slot_id, nowMs)) return { ok: false, error: "slot_not_available" };
    const s = parseSlotId(p.args.new_slot_id);
    Object.assign(b, { slot_id: p.args.new_slot_id, date: s.date, time: s.time, doctor_id: s.doctor_id });
    return { ok: true, tool: p.tool, result: { status: "rescheduled", reference: b.reference, date: b.date, time: b.time }, card: p.card, booking: b };
  }
  return { ok: false, error: "unknown_pending_tool" };
}

export function cancelPending(sb, pendingId) {
  if (sb.pending && sb.pending.id === pendingId) { sb.pending = null; return { ok: true }; }
  return { ok: false, error: "no_such_pending_action" };
}

function defaultId() {
  return (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/-/g, "").slice(0, 16);
}

/** Minimum tool calls a task needs; used by the efficiency meter. */
export const MIN_CALLS = { book: 2, reschedule: 2, cancel: 1, availability: 1, handover: 1, info: 0 };
