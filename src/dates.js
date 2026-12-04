// Date and time handling in code, in Riyadh time (UTC+3, no DST).
// The model passes what the visitor said ("بكرة", "next Sunday", "2026-12-08");
// the server resolves it. Dates are never left to the model.

const RIYADH_OFFSET_MIN = 180;

export function riyadhNow(nowMs = Date.now()) {
  const d = new Date(nowMs + RIYADH_OFFSET_MIN * 60000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}

export function isoDate({ y, m, d }) {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return isoDate({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
}

export function dayOfWeek(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const WEEKDAYS = [
  { dow: 0, words: ["الاحد", "احد", "sunday", "sun"] },
  { dow: 1, words: ["الاثنين", "الاتنين", "اثنين", "monday", "mon"] },
  { dow: 2, words: ["الثلاثاء", "الثلاثا", "ثلاثاء", "tuesday", "tue"] },
  { dow: 3, words: ["الاربعاء", "الاربعا", "اربعاء", "wednesday", "wed"] },
  { dow: 4, words: ["الخميس", "خميس", "thursday", "thu"] },
  { dow: 5, words: ["الجمعه", "جمعه", "friday", "fri"] },
  { dow: 6, words: ["السبت", "سبت", "saturday", "sat"] }
];

function norm(s) {
  return String(s || "").toLowerCase()
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[\u064B-\u065F]/g, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .trim();
}

/**
 * Resolve a date expression to an ISO date (Riyadh). Returns { ok, date } or { ok:false, error }.
 */
export function resolveDate(expr, nowMs = Date.now()) {
  const today = isoDate(riyadhNow(nowMs));
  const e = norm(expr);
  if (!e) return { ok: false, error: "empty_date" };
  const iso = e.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const date = isoDate({ y: +iso[1], m: +iso[2], d: +iso[3] });
    const [y, m, d] = date.split("-").map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCMonth() + 1 !== m || check.getUTCDate() !== d) return { ok: false, error: "invalid_date" };
    return { ok: true, date };
  }
  if (/^(اليوم|today|tonight|الليله)$/.test(e)) return { ok: true, date: today };
  if (/^(بكره|بكرا|باكر|باچر|باجر|غدا|غدًا|bukra|bokra|bacher|tomorrow)$/.test(e)) return { ok: true, date: addDays(today, 1) };
  if (/^(بعد بكره|بعد بكرا|بعد غد|عقب باكر|عقب باچر|عقب باجر|بعد باكر|day after tomorrow)$/.test(e)) return { ok: true, date: addDays(today, 2) };
  const nextWeek = /(الجاي|القادم|الياي|اللي جاي|next)/.test(e);
  if (/^(this|هذا|هالـ?)\s/.test(e)) { /* "this Saturday" = the coming one */ }
  const tokens = new Set(e.split(/\s+/).map((t) => t.replace(/^(يوم|ب|وال)/, (p) => (p === "وال" ? "ال" : ""))));
  for (const wd of WEEKDAYS) {
    if (wd.words.some((w) => tokens.has(w))) {
      const cur = dayOfWeek(today);
      let delta = (wd.dow - cur + 7) % 7;
      if (delta === 0) delta = nextWeek ? 7 : 0;
      else if (nextWeek && delta < 2 && /الاسبوع|week/.test(e)) delta += 7;
      return { ok: true, date: addDays(today, delta) };
    }
  }
  return { ok: false, error: "unrecognised_date", hint: "Use YYYY-MM-DD, today, tomorrow or a weekday." };
}

export function formatTime(h, m = 0) {
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
