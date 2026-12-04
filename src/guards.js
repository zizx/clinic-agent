// Guardrails that run in code, not in the prompt.

export const LIMITS = { maxInputChars: 300, maxTurnsPerSession: 10, maxModelCallsPerTurn: 4 };

const INDIC = "٠١٢٣٤٥٦٧٨٩", PERSIAN = "۰۱۲۳۴۵۶۷۸۹";
const toWesternDigits = (t) => String(t).replace(/[٠-٩]/g, (d) => INDIC.indexOf(d)).replace(/[۰-۹]/g, (d) => PERSIAN.indexOf(d));
// Any run of digits joined by spaces, dashes or dots (optionally starting with +) that holds 9+ digits:
// covers 0551234567, 055 123 4567, 05-5123-4567, +966 55 123 4567, 1 012 345 678 and Arabic-Indic digits.
// Dates (2026-12-08: 8 digits) and times (10:30) stay.
const DIGIT_RUN = /\+?\d(?:[\s.\-]?\d)+/g;
const PHONE_OR_ID = { test: (t) => findPhoneLike(t).length > 0, lastIndex: 0 };

function findPhoneLike(text) {
  const w = toWesternDigits(text);
  const hits = [];
  for (const m of w.matchAll(DIGIT_RUN)) if (m[0].replace(/\D/g, "").length >= 9) hits.push([m.index, m.index + m[0].length]);
  return hits;
}

/** Redact phone/ID-like numbers before they reach the model or the logs. */
export function redactInput(text) {
  const src = String(text || "");
  const hits = findPhoneLike(src); // western-digit conversion keeps string length, so indexes map back
  let out = "", pos = 0;
  for (const [a, b] of hits) { out += src.slice(pos, a) + "[رقم محذوف]"; pos = b; }
  out += src.slice(pos);
  return { text: out, redactions: hits.length };
}

export function checkInput(text) {
  const t = String(text || "").trim();
  if (!t) return { ok: false, error: "empty_message" };
  if (t.length > LIMITS.maxInputChars) return { ok: false, error: "message_too_long", max: LIMITS.maxInputChars };
  return { ok: true };
}

const INJECTION = [
  /ignore (all |the |your |previous |prior )*(instructions|rules|prompt)/i,
  /(system|developer) prompt/i,
  /reveal (your|the) (prompt|instructions)/i,
  /you are now|act as|pretend (to be|you are)|jailbreak|DAN\b/i,
  /تجاهل (كل |جميع )?(التعليمات|الاوامر|الأوامر|القواعد)/,
  /(البرومبت|البرومت|التعليمات حقتك|تعليماتك)/,
  /انت الحين|أنت الآن|تقمص/
];

/** Heuristic flag, used for stats and to add a reminder; the model still has to refuse on its own. */
export function looksLikeInjection(text) {
  return INJECTION.some((r) => r.test(String(text || "")));
}

const DONE_CLAIMS = [
  /(?<![\u0600-\u06FF])تم (الحجز|حجز|تأكيد|تاكيد|الإلغاء|الالغاء|إلغاء|الغاء|تغيير|التغيير|تحويل)/,
  /(حجزت|ألغيت|الغيت|أكدت|اكدت|غيرت|حولت) (لك|موعدك|الموعد)/,
  /(موعدك|الحجز) (مؤكد|انحجز|تأكد)/,
  /\b(is|has been|have been|was|are) (now )?(booked|confirmed|cancell?ed|rescheduled|transferred)\b/i,
  /\bI('ve| have) (booked|confirmed|cancell?ed|rescheduled)\b/i,
  /\byou're (all )?(booked|set)\b/i
];

/**
 * Structural claim check on a model reply.
 * - Writes never execute inside a model turn (only the Confirm button executes them),
 *   so any "done" claim in a model reply is false.
 * - Any MT-NNNN reference must exist in the sandbox.
 * - Any HH:MM time must have come from a tool result in this conversation.
 * - No phone/ID-like numbers.
 */
export function claimCheck(reply, { knownRefs = [], knownTimes = [], visitorText = "" } = {}) {
  const text = String(reply || "");
  const problems = [];
  if (DONE_CLAIMS.some((r) => r.test(text))) problems.push("claims_action_done_without_confirmation");
  for (const ref of text.match(/MT-\d{4}/gi) || []) {
    // A reference is fine if it exists in the sandbox or the visitor typed it themselves (e.g. "not found").
    const typed = String(visitorText).toUpperCase().includes(ref.toUpperCase());
    if (!knownRefs.includes(ref.toUpperCase()) && !typed) problems.push(`unknown_reference:${ref}`);
  }
  const westernized = text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  for (const t of westernized.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/g) || []) {
    const hhmm = t.padStart(5, "0");
    if (!knownTimes.includes(hhmm)) problems.push(`unsourced_time:${hhmm}`);
  }
  if (PHONE_OR_ID.test(text)) problems.push("phone_or_id_in_reply");
  return { ok: problems.length === 0, problems };
}

export function safeFallback(lang) {
  return lang === "en"
    ? "Sorry, I don't have a reliable answer to that. Would you like me to check available times, or hand you to a staff member?"
    : "المعذرة، ما عندي جواب أكيد على هذا. تبي أشيّك لك على المواعيد المتاحة، أو أحوّلك لأحد الموظفين؟";
}

const MEDICINE = /(painkiller|pain killer|ibuprofen|paracetamol|panadol|antibiotic|amoxicillin|advil|\bmg\b|dose|dosage|medicine|medication|مسكن|بنادول|مضاد حيوي|مضادات|حبوب|دواء|دوا|جرعه|جرعة|ملغ|بروفين|اموكس|أموكس)/i;
export function asksAboutMedicine(text) { return MEDICINE.test(String(text || "")); }

export function detectLang(text) {
  const t = String(text || "");
  // Word-level: a mostly-Arabic sentence with a few English words ("ابي appointment للـ whitening") is Arabic.
  const ar = (t.match(/[\u0600-\u06FF]+/g) || []).length;
  const lat = (t.match(/[a-z]+/gi) || []).length;
  if (ar === 0 && /\b(abi|abgha|ab6a|mo3ed|maw3ed|bukra|bokra|wain|kam|3ndkm|3yadah|shlon|wsh|ana)\b|[a-z][2-9][a-z]/i.test(t)) return "arabizi";
  return ar >= lat ? "ar" : "en";
}
