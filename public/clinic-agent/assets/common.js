// Shared helpers for the demo pages: language, DOM building, formatting, API.
import { STR } from "./i18n.js";

const API_BASE = document.querySelector('meta[name="api-base"]')?.content || "/api";

/* ---------- language ---------- */
export function initialLang() {
  const q = new URLSearchParams(location.search).get("lang");
  if (q === "ar" || q === "en") return q;
  const saved = localStorage.getItem("ebt.lang");
  if (saved === "ar" || saved === "en") return saved;
  return (navigator.language || "").toLowerCase().startsWith("ar") ? "ar" : "en";
}

export function applyLang(lang) {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  localStorage.setItem("ebt.lang", lang);
  return STR[lang];
}

/* ---------- DOM ---------- */
// h("div.card.is-open", { onclick, "aria-label": "x" }, child, [children], "text")
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split(".");
  const node = document.createElement(name || "div");
  if (classes.length) node.className = classes.join(" ");
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k === "class") node.className += (node.className ? " " : "") + v;
    else if (k === "html") node.innerHTML = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// Latin/number runs inside Arabic: isolate so "97%" and "$0.0002" never flip.
export const ltr = (text, cls = "") => h("bdi" + (cls ? "." + cls : ""), { dir: "ltr" }, text);

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- formatting ---------- */
export function usd(x, { min = 2 } = {}) {
  if (x == null || Number.isNaN(x)) return "–";
  if (x === 0) return "$0.00";
  if (Math.abs(x) >= 0.01) return "$" + x.toFixed(min);
  // Tiny per-turn costs: keep two significant digits ($0.00023).
  const digits = Math.min(8, Math.max(min, 1 - Math.floor(Math.log10(Math.abs(x)))));
  return "$" + x.toFixed(digits).replace(/0+$/, "").replace(/\.$/, ".0");
}

export const int = (n) => (n == null ? "–" : new Intl.NumberFormat("en-US").format(n));
export const pct = (r, d = 0) => (r == null ? "–" : `${(r * 100).toFixed(d)}%`);
export const ms = (n) => (n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} s` : `${n} ms`);

export function dayParts(iso, lang) {
  const d = new Date(iso + "T12:00:00Z");
  const loc = lang === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB";
  return {
    weekday: new Intl.DateTimeFormat(loc, { weekday: "short", timeZone: "UTC" }).format(d),
    weekdayLong: new Intl.DateTimeFormat(loc, { weekday: "long", timeZone: "UTC" }).format(d),
    day: String(d.getUTCDate()),
    month: new Intl.DateTimeFormat(loc, { month: "short", timeZone: "UTC" }).format(d),
    full: new Intl.DateTimeFormat(loc, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(d),
  };
}

/* ---------- API ---------- */
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `http_${status}`);
    this.status = status;
    this.body = body || {};
    this.code = body?.error || (status === 0 ? "network" : `http_${status}`);
  }
}

export async function api(path, body) {
  let res;
  try {
    res = await fetch(API_BASE + path, body === undefined
      ? { headers: { accept: "application/json" } }
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, { error: "network" });
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok || data?.ok === false) throw new ApiError(res.status, data);
  return data;
}

/* ---------- small shared pieces ---------- */
export function langSwitch(current, onChange, label) {
  const wrap = h("div.seg", { role: "group", "aria-label": label });
  for (const [code, name] of [["ar", "العربية"], ["en", "English"]]) {
    wrap.append(h("button.seg-btn", {
      type: "button",
      lang: code,
      "aria-pressed": String(current === code),
      onclick: () => current !== code && onChange(code),
    }, name));
  }
  return wrap;
}

export function brandMark() {
  // Fictional clinic mark: a tooth outline holding a smile arc. Drawn here, no external art.
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 32 32");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("mark");
  svg.innerHTML =
    '<path d="M9.2 4.5c2.3 0 3.6 1.1 6.8 1.1s4.5-1.1 6.8-1.1c3.6 0 5.7 2.9 5.7 6.9 0 4.6-1.9 7.3-3 11.2-.9 3.1-1.6 5.4-3.4 5.4-2.2 0-2.1-4.9-3.9-7.6-.5-.8-1.3-.8-1.8 0-1.8 2.7-1.7 7.6-3.9 7.6-1.8 0-2.5-2.3-3.4-5.4-1.1-3.9-3-6.6-3-11.2 0-4 2.1-6.9 5.6-6.9Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M11.6 12.4c1.2 1.6 2.7 2.4 4.4 2.4s3.2-.8 4.4-2.4" fill="none" stroke="var(--brass)" stroke-width="1.6" stroke-linecap="round"/>';
  return svg;
}
