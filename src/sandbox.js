// The visitor's private sandbox: a fake clinic calendar + their bookings.
// One sandbox per session; nothing is shared between visitors.

import { CLINIC } from "./clinic.js";
import { riyadhNow, isoDate, addDays, dayOfWeek, formatTime } from "./dates.js";

export function newSandbox(sessionId, nowMs = Date.now()) {
  return {
    session_id: sessionId,
    created_ms: nowMs,
    seed: hashStr(sessionId),
    bookings: [],      // { reference, slot_id, date, time, doctor_id, service_id, first_name, status }
    pending: null,     // { id, tool, args, card, created_ms }
    handovers: [],     // { reason, summary, created_ms }
    ref_counter: 0
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Deterministic "already booked by other (fictional) patients" pattern, so the calendar looks real.
function isPrebooked(seed, slotKey) {
  return (hashStr(`${seed}:${slotKey}`) % 100) < 45;
}

export function slotId(date, time, doctorId) { return `${date}T${time}_${doctorId}`; }

export function parseSlotId(id = "") {
  const m = String(id).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})_([a-z_]+)$/);
  return m ? { date: m[1], time: m[2], doctor_id: m[3] } : null;
}

export function doctorById(id) { return CLINIC.doctors.find((d) => d.id === id); }
export function serviceById(id) { return CLINIC.services.find((s) => s.id === id); }

export function isOpen(date) { return CLINIC.hours[dayOfWeek(date)] !== null; }

export function nextOpenDate(fromDate) {
  for (let i = 1; i <= 7; i++) { const d = addDays(fromDate, i); if (isOpen(d)) return d; }
  return null;
}

/** All slots on a date, with their state for this sandbox. */
export function slotsForDate(sb, date, { serviceId = null, doctorId = null, nowMs = Date.now() } = {}) {
  const hours = CLINIC.hours[dayOfWeek(date)];
  if (!hours) return [];
  const now = riyadhNow(nowMs);
  const today = isoDate(now);
  const out = [];
  for (const doc of CLINIC.doctors) {
    if (doctorId && doc.id !== doctorId) continue;
    if (!doc.days.includes(dayOfWeek(date))) continue;
    if (serviceId && !doc.services.includes(serviceId)) continue;
    for (let h = hours[0]; h < hours[1]; h++) {
      for (let m = 0; m < 60; m += CLINIC.slot_minutes) {
        const time = formatTime(h, m);
        if (date === today && (h * 60 + m) < (now.h * 60 + now.min + 60)) continue; // at least 1h ahead
        const id = slotId(date, time, doc.id);
        const mine = sb.bookings.find((b) => b.slot_id === id && b.status === "booked");
        const state = mine ? "yours" : isPrebooked(sb.seed, id) ? "taken" : "free";
        out.push({ slot_id: id, date, time, doctor_id: doc.id, state });
      }
    }
  }
  return out.sort((a, b) => a.time.localeCompare(b.time) || a.doctor_id.localeCompare(b.doctor_id));
}

export function isSlotFree(sb, id, nowMs = Date.now()) {
  const p = parseSlotId(id);
  if (!p) return false;
  return slotsForDate(sb, p.date, { nowMs }).some((s) => s.slot_id === id && s.state === "free");
}

export function newReference(sb) {
  sb.ref_counter += 1;
  const n = (hashStr(`${sb.seed}:${sb.ref_counter}`) % 9000) + 1000;
  return `EB-${n}`;
}

/** Calendar view for the UI: next N open days, compact. */
export function calendarView(sb, { days = 5, nowMs = Date.now() } = {}) {
  const today = isoDate(riyadhNow(nowMs));
  const out = [];
  let d = today;
  for (let i = 0; out.length < days && i < 14; i++, d = addDays(today, i)) {
    if (!isOpen(d)) continue;
    const slots = slotsForDate(sb, d, { nowMs });
    out.push({ date: d, slots: slots.map(({ slot_id, time, doctor_id, state }) => ({ slot_id, time, doctor_id, state })) });
  }
  return {
    days: out,
    bookings: sb.bookings.map((b) => ({ ...b })),
    doctors: CLINIC.doctors.map(({ id, name_ar, name_en, title_ar, title_en }) => ({ id, name_ar, name_en, title_ar, title_en }))
  };
}
