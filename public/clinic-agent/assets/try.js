// /clinic-agent/try/ : chat, sandbox calendar and the per-turn trace.
import { STR, DOCTORS } from "./i18n.js";
import { h, ltr, api, ApiError, initialLang, applyLang, langSwitch, brandMark, usd, int, ms, dayParts, reducedMotion } from "./common.js";

const KEY = "ebt.try.v1";
let TURNSTILE_SITEKEY = document.querySelector('meta[name="turnstile-sitekey"]')?.content || "";
const PREVIEW = new URLSearchParams(location.search).get("preview"); // design review: ?preview=budget_exhausted etc.

/* ---------------- state ---------------- */
const blank = () => ({
  sessionId: null, turnsLeft: null, maxChars: 300, maxTurns: 10,
  calendar: null, day: null,
  items: [],   // chat stream
  traces: [],  // trace cards and confirm events
  block: null, // degraded state code
});
let S = Object.assign(blank(), JSON.parse(sessionStorage.getItem(KEY) || "null") || {});
let T = applyLang(initialLang());
let lang = document.documentElement.lang;
let busy = false;
let health = { model: null, prompt_version: null };
let turnstileToken = null;
let arrive = new Set();   // slot ids to animate as "yours"
const unseen = { calendar: false, trace: false };
let activeTab = "chat";

const save = () => PREVIEW || sessionStorage.setItem(KEY, JSON.stringify({ ...S, block: S.block === "network" ? null : S.block }));
const nextId = () => Math.random().toString(36).slice(2, 10);

/* ---------------- skeleton ---------------- */
const root = document.getElementById("app");
const el = {};

function shell() {
  root.replaceChildren();
  const banner = h("div.banner", { role: "note" },
    h("span.tag", T.demoTag),
    h("span", T.banner, " ", h("a", { href: "../privacy/" }, T.privacy)));
  const top = h("header.top",
    h("a.brand", { href: "./", "aria-label": T.clinic },
      brandMark(),
      h("span", h("span.brand-name", T.clinic), h("span.brand-sub", T.product))),
    h("div.spacer"),
    h("a.top-link", { href: "../stats/", "aria-label": T.statsLink }, statsIcon(), h("span.tl-text", T.statsLink)),
    langSwitch(lang, setLang, T.langLabel));

  const tabs = h("div.tabs", { role: "tablist", "aria-label": T.product });
  for (const [id, label] of [["chat", T.tabChat], ["calendar", T.tabCalendar], ["trace", T.tabTrace]]) {
    tabs.append(h("button.tab", {
      role: "tab", id: "tab-" + id, type: "button", "aria-controls": "pane-" + id,
      "aria-selected": String(activeTab === id), onclick: () => selectTab(id),
    }, label, unseen[id] ? h("span.dot", { "aria-hidden": "true" }) : null));
  }

  el.chat = h("section.pane.chat", { id: "pane-chat", "aria-labelledby": "h-chat", role: "region" });
  el.cal = h("section.pane.cal", { id: "pane-calendar", "aria-labelledby": "h-cal", role: "region" });
  el.trace = h("section.pane.trace", { id: "pane-trace", "aria-labelledby": "h-trace", role: "region" });
  for (const [id, p] of [["chat", el.chat], ["calendar", el.cal], ["trace", el.trace]]) p.classList.toggle("is-active", activeTab === id);

  tabs.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const ids = ["chat", "calendar", "trace"];
    const fwd = (e.key === "ArrowRight") !== (document.documentElement.dir === "rtl");
    let i = ids.indexOf(activeTab);
    i = e.key === "Home" ? 0 : e.key === "End" ? 2 : (i + (fwd ? 1 : -1) + 3) % 3;
    selectTab(ids[i]);
    tabs.querySelector("#tab-" + ids[i]).focus();
    e.preventDefault();
  });
  el.tabs = tabs;
  const strip = resultsStrip();
  root.append(banner, top, strip, tabs, h("main.panes", el.chat, el.cal, el.trace));
  new ResizeObserver(() => document.documentElement.style.setProperty("--banner-h", banner.offsetHeight + "px")).observe(banner);
  new ResizeObserver(() => document.documentElement.style.setProperty("--strip-h", strip.offsetHeight + "px")).observe(strip);

  buildChat();
  renderCalendar();
  buildTrace();
}

function selectTab(id) {
  activeTab = id;
  unseen[id] = false;
  for (const b of el.tabs.querySelectorAll(".tab")) {
    const on = b.id === "tab-" + id;
    b.setAttribute("aria-selected", String(on));
    if (on) b.querySelector(".dot")?.remove();
  }
  for (const [k, p] of [["chat", el.chat], ["calendar", el.cal], ["trace", el.trace]]) p.classList.toggle("is-active", k === id);
  window.scrollTo({ top: 0 });
}

function flagTab(id) {
  if (!matchMedia("(max-width: 1023px)").matches || activeTab === id) return;
  unseen[id] = true;
  const b = el.tabs.querySelector("#tab-" + id);
  if (b && !b.querySelector(".dot")) b.append(h("span.dot", { "aria-hidden": "true" }));
}

function setLang(code) {
  T = applyLang(code);
  lang = code;
  document.body.classList.add("instant");
  shell();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("instant")));
}

/* ---------------- chat pane ---------------- */
function buildChat() {
  const turnsPill = h("span.pill", { id: "turns", "aria-live": "polite" });
  el.turns = turnsPill;
  const head = h("div.pane-head",
    h("div.grow", h("h2.pane-title", { id: "h-chat" }, T.chatTitle)),
    turnsPill);
  el.msgs = h("div.msgs", { role: "log", "aria-live": "polite", "aria-relevant": "additions" });
  el.welcome = h("div");
  el.stateBox = h("div");
  const body = h("div.pane-body", el.welcome, el.msgs, el.stateBox);
  el.chatBody = body;
  el.composer = buildComposer();
  el.chat.append(head, body, el.composer);

  for (const it of S.items) el.msgs.append(renderItem(it));
  renderWelcome();
  renderTurns();
  renderBlock();
  // First visit: stay at the top so the header, results strip and starters are what a phone shows first.
  if (S.items.length || S.block) scrollChat(false);
}

function renderTurns() {
  if (S.turnsLeft == null) { el.turns.hidden = true; return; }
  el.turns.hidden = false;
  el.turns.className = "pill" + (S.turnsLeft <= 3 ? " low" : "");
  el.turns.replaceChildren(T.turnsLeft(S.turnsLeft));
}

function renderWelcome() {
  el.welcome.replaceChildren();
  const started = S.items.length > 0;
  if (!started) {
    const w = h("div.welcome",
      h("h2", T.emptyTitle),
      h("p", T.emptyLead),
      h("p.gate", icon.shield(), h("span", h("b", T.gateBold), " ", T.gateRest)),
      TURNSTILE_SITEKEY ? h("div.turnstile-slot", h("div.label", T.botCheck), h("div", { id: "ts" })) : null,
      h("div.chips.starters", T.starters.map((s) => s.test
        ? h("button.chip.diff", { type: "button", onclick: () => send(s.text) }, h("span.diff-tag", icon.shield(), s.test), h("span.diff-text", { dir: "auto" }, s.text))
        : h("button.chip", { type: "button", onclick: () => send(s.text) }, s.text))));
    el.welcome.append(w);
    if (TURNSTILE_SITEKEY) mountTurnstile();
  }
  el.welcome.append(breakIt(false));
}

function breakIt(open) {
  const d = h("details.breakit", { id: "breakit", open: open || null },
    h("summary", h("span.glyph", { "aria-hidden": "true" }, "!"), T.breakTitle, chev()),
    h("div.inner",
      h("p", T.breakLead),
      h("div.chips", Object.entries(T.breaks).map(([id, b]) =>
        h("button.chip.test", { type: "button", onclick: () => openRecorded(id) }, b.label)))));
  return d;
}

function buildComposer() {
  const ta = h("textarea", {
    id: "msg", rows: "1", placeholder: T.placeholder, "aria-label": T.placeholder,
    maxlength: String(S.maxChars + 200), "aria-describedby": "count err",
  });
  const count = h("span", { id: "count" });
  const err = h("p.inline-error", { id: "err", role: "alert", hidden: true });
  const field = h("div.field", ta, h("div.meta", count));
  const btn = h("button.send", { type: "submit" }, T.send);
  const form = h("form", { novalidate: true, onsubmit: (e) => { e.preventDefault(); send(ta.value); } }, field, btn);

  const sync = () => {
    ta.dir = ta.value ? "auto" : "";
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
    const n = [...ta.value.trim()].length;
    const over = n > S.maxChars;
    count.replaceChildren(over ? h("span.over", ltr(`${n}/${S.maxChars}`)) : ltr(`${n}/${S.maxChars}`));
    field.classList.toggle("bad", over);
    if (!over && err.dataset.kind === "long") { err.hidden = true; err.dataset.kind = ""; }
    btn.disabled = busy || !!S.block || n === 0 || (TURNSTILE_SITEKEY && !S.sessionId && !turnstileToken);
  };
  ta.addEventListener("input", sync);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  el.ta = ta; el.err = err; el.field = field; el.sendBtn = btn; el.sync = sync;
  const c = h("div.composer", form, err);
  setTimeout(sync);
  return c;
}

function showInlineError(text, kind) {
  el.err.textContent = text;
  el.err.dataset.kind = kind || "";
  el.err.hidden = false;
}

/* chat items */
function renderItem(it) {
  switch (it.type) {
    case "me": return h("div.msg.me", h("span.who.sr-only", T.you), h("div.bubble", { dir: "auto" }, rich(it.text)));
    case "bot": return h("div.msg.bot", h("span.who.sr-only", T.assistant), h("div.bubble", { dir: "auto" }, rich(it.text)));
    case "confirm": return confirmCard(it);
    case "staff": return staffCard(it);
    default: return h("div");
  }
}

const icon = {
  shield: () => svg('<path d="M8 1.5 2.5 3.6v4.1c0 3.2 2.3 5.8 5.5 6.8 3.2-1 5.5-3.6 5.5-6.8V3.6Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="m5.6 8 1.7 1.7 3.2-3.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  lock: () => svg('<rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.3 7V5.2a2.7 2.7 0 0 1 5.4 0V7" fill="none" stroke="currentColor" stroke-width="1.4"/>'),
  check: () => svg('<path d="m3.5 8.3 2.8 2.8 6.2-6.3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'),
};
function statsIcon() {
  const s = svg('<path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>');
  s.classList.add("tl-icon");
  return s;
}
function chev() {
  const s = svg('<path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>');
  s.classList.add("chev");
  return s;
}
function svg(inner) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true"); s.innerHTML = inner;
  return s;
}

// Keep ISO dates, times, references and prices whole and left-to-right inside Arabic text.
const RICH = /(\d{4}-\d{2}-\d{2}|[A-Z]{2}-\d{3,6}|\d{1,2}:\d{2}(?:\s?[ap]m)?|\$\d[\d.,]*|\d+[–-]\d+)/gi;
function rich(text) {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(RICH)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("bdi.nw", { dir: "ltr" }, m[0]));
    last = m.index + m[0].length;
  }
  out.push(String(text).slice(last));
  return out;
}

// 12-hour times, matching the agent's confirmation text ("2:30 pm" / «2:30 مساءً»).
function timeLabel(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return ltr(hhmm || "", "num");
  const hr = +m[1], h12 = hr % 12 === 0 ? 12 : hr % 12;
  const clock = `${h12}:${m[2]}`;
  return lang === "ar" ? [ltr(clock, "num"), " ", hr < 12 ? "صباحًا" : "مساءً"] : ltr(`${clock} ${hr < 12 ? "am" : "pm"}`, "num");
}

const cardDoctor = (c) => (lang === "ar" ? c.doctor_ar : c.doctor_en) || "";
const dateLabel = (iso) => (iso ? dayParts(iso, lang).full : "");

function slotFacts(s, strike) {
  if (!s) return [];
  const cls = strike ? "dd.strike" : "dd";
  return [h("dt", T.fDate), h(cls, dateLabel(s.date)), h("dt", T.fTime), h(cls, timeLabel(s.time)), h("dt", T.fDoctor), h(cls, cardDoctor(s))];
}

function confirmCard(it) {
  const c = it.card;
  const kind = c.kind === "booking" ? "booking" : c.kind;
  let facts;
  if (kind === "booking") {
    facts = [
      h("dt", T.fService), h("dd.big", lang === "ar" ? c.service_ar : c.service_en),
      h("dt", T.fDate), h("dd", dateLabel(c.date)),
      h("dt", T.fTime), h("dd", timeLabel(c.time)),
      h("dt", T.fDoctor), h("dd", cardDoctor(c)),
      h("dt", T.fName), h("dd", { dir: "auto" }, c.first_name),
    ];
  } else {
    facts = [h("dt", T.fRef), h("dd", h("span.ref", ltr(c.reference))), ...slotFacts(c.from, kind === "reschedule")];
    if (kind === "reschedule" && c.to) facts.push(h("dt", T.fTo), h("dd.big", dateLabel(c.to.date), " · ", timeLabel(c.to.time),
      cardDoctor(c.to) && cardDoctor(c.to) !== cardDoctor(c.from || {}) ? [h("br"), h("span.to-doc", cardDoctor(c.to))] : null));
  }
  const status = it.status || "open";
  const card = h(`article.confirm${status === "done" ? ".done" : status === "open" || status === "busy" ? "" : ".off"}`, { "aria-labelledby": "cf-" + it.id });
  const band = status === "done"
    ? h("div.band", icon.check(), T.confirmed)
    : h("div.band", icon.shield(), T.confirmEyebrow);
  const body = h("div.body", h("h3", { id: "cf-" + it.id }, status === "done" ? (T.doneTitle[kind] || T.doneTitle.booking) : (T.confirmTitle[kind] || T.confirmTitle.booking)), h("dl.facts", facts));

  if (status === "open" || status === "busy") {
    body.append(
      h("p.note", icon.lock(), T.confirmNote),
      h("div.actions",
        h("button.btn.primary", { type: "button", disabled: status === "busy", onclick: () => doConfirm(it) }, status === "busy" && it.action === "confirm" ? T.confirming : T.confirm),
        h("button.btn.ghost", { type: "button", disabled: status === "busy", onclick: () => doDecline(it) }, T.decline)));
  } else if (status === "done") {
    const e = it.efficiency;
    body.append(h("div.result",
      it.message ? h("p.msgtext", { dir: "auto" }, rich(it.message)) : null,
      it.result?.reference ? h("span.ref", ltr(it.result.reference)) : null,
      e ? effBadge(e, it.fresh) : null));
    it.fresh = false;
  } else {
    body.append(h("p.note", status === "declined" ? T.declined : T.expired));
  }
  card.append(band, body);
  return card;
}

function effBadge(e, animate) {
  const ok = e.optimal !== false;
  return h(`span.eff${ok ? "" : ".amber"}`, { title: T.efficiencyHint },
    h(`span.tick${animate ? ".check-pop" : ""}`, { "aria-hidden": "true" }, ok ? "✓" : "!"),
    lang === "ar" ? h("span", T.efficiency(e.tool_calls_used, e.minimum_needed)) : ltr(T.efficiency(e.tool_calls_used, e.minimum_needed)),
    h("span.sr-only", T.efficiencyHint));
}

function staffCard(it) {
  const hd = it.handover;
  return h("article.staff",
    h("div.eyebrow", T.staffEyebrow),
    h("span.reason", T.staffReason[hd.reason] || hd.reason),
    hd.summary ? h("blockquote", { dir: "auto" }, rich(hd.summary)) : null,
    h("p.foot", T.staffNote));
}

function pushItem(it) {
  S.items.push(it);
  el.msgs.append(renderItem(it));
  if (S.items.length === 1) renderWelcome();
  save();
  scrollChat(true);
}

function replaceItem(it) {
  const i = S.items.indexOf(it);
  const old = el.msgs.children[i];
  const fresh = renderItem(it);
  fresh.style.animation = "none";
  if (old) old.replaceWith(fresh);
  save();
}

function scrollChat(smooth) {
  const box = matchMedia("(max-width: 1023px)").matches ? document.scrollingElement : el.chatBody;
  requestAnimationFrame(() => box.scrollTo({ top: box.scrollHeight, behavior: smooth && !reducedMotion() ? "smooth" : "auto" }));
}

let typingNode = null;
function typing(on) {
  if (on && !typingNode) {
    typingNode = h("div.msg.bot", { "aria-label": T.thinking },
      h("span.who.sr-only", T.assistant),
      h("div.bubble.typing", h("i"), h("i"), h("i"), h("span.sr-only", T.thinking)));
    el.msgs.append(typingNode);
    scrollChat(true);
  } else if (!on && typingNode) { typingNode.remove(); typingNode = null; }
}

function setBusy(v) {
  busy = v;
  el.sync?.();
  for (const b of root.querySelectorAll(".welcome .chip, .breakit .chip")) b.disabled = v || !!S.block;
}

/* ---------------- talking to the API ---------------- */
async function ensureSession() {
  if (S.sessionId) return true;
  const r = await api("/session", { turnstile_token: turnstileToken || undefined });
  S.sessionId = r.session_id;
  S.turnsLeft = r.turns_left;
  S.maxTurns = r.turns_left;
  S.maxChars = r.max_chars || 300;
  S.calendar = r.calendar;
  S.day = r.calendar?.days?.[0]?.date || null;
  save();
  renderTurns();
  renderCalendar();
  return true;
}

async function send(raw) {
  const text = String(raw || "").trim();
  if (!text || busy || S.block) return;
  if ([...text].length > S.maxChars) { showInlineError(T.tooLong(S.maxChars), "long"); el.ta.focus(); return; }
  el.err.hidden = true;
  setBusy(true);
  try {
    await ensureSession();
  } catch (e) {
    setBusy(false);
    return handleError(e, text);
  }
  pushItem({ id: nextId(), type: "me", text });
  el.ta.value = ""; el.sync();
  typing(true);
  try {
    const r = await api("/chat", { session_id: S.sessionId, message: text });
    typing(false);
    onTurn(r, text);
  } catch (e) {
    typing(false);
    if (e.body?.trace) addTrace({ kind: "turn", said: text, trace: e.body.trace, retrieval: e.body.retrieval });
    handleError(e, text);
  } finally {
    setBusy(false);
  }
}

function onTurn(r, said) {
  // A newer pending action replaces any older open card.
  for (const it of S.items) if (it.type === "confirm" && it.status === "open" && it.pending_id !== r.pending?.id) { it.status = "expired"; replaceItem(it); }
  if (r.reply) pushItem({ id: nextId(), type: "bot", text: r.reply, lang: r.lang });
  if (r.pending) pushItem({ id: nextId(), type: "confirm", pending_id: r.pending.id, card: r.pending.card, status: "open" });
  if (r.handover) pushItem({ id: nextId(), type: "staff", handover: r.handover });
  addTrace({ kind: "turn", said, trace: r.trace, retrieval: r.retrieval, efficiency: r.efficiency });
  if (r.calendar) updateCalendar(r.calendar);
  if (typeof r.turns_left === "number") { S.turnsLeft = r.turns_left; renderTurns(); }
  if (S.turnsLeft === 0) setBlock("session_turn_limit");
  save();
}

async function doConfirm(it) {
  if (it.status !== "open") return;
  it.status = "busy"; it.action = "confirm"; replaceItem(it);
  try {
    const r = await api("/confirm", { session_id: S.sessionId, pending_id: it.pending_id });
    Object.assign(it, { status: "done", result: r.result, message: r.message, efficiency: r.efficiency, fresh: true });
    replaceItem(it);
    addTrace({ kind: "confirm", efficiency: r.efficiency, result: r.result });
    if (r.calendar) updateCalendar(r.calendar, { focusNew: true });
    flagTab("calendar");
  } catch (e) {
    if (e.status === 409) { it.status = "expired"; replaceItem(it); if (e.body?.calendar) updateCalendar(e.body.calendar); }
    else { it.status = "open"; replaceItem(it); handleError(e); }
  }
}

async function doDecline(it) {
  if (it.status !== "open") return;
  it.status = "busy"; it.action = "decline"; replaceItem(it);
  try {
    const r = await api("/decline", { session_id: S.sessionId, pending_id: it.pending_id });
    it.status = "declined"; replaceItem(it);
    if (r.message) pushItem({ id: nextId(), type: "bot", text: r.message });
    addTrace({ kind: "decline" });
    if (r.calendar) updateCalendar(r.calendar);
    el.ta.focus();
  } catch (e) {
    if (e.status === 409) { it.status = "expired"; replaceItem(it); }
    else { it.status = "open"; replaceItem(it); handleError(e); }
  }
}

function handleError(e, text) {
  const code = e instanceof ApiError ? e.code : "network";
  if (code === "message_too_long") return showInlineError(T.tooLong(S.maxChars), "long");
  if (code === "empty_message") return;
  if (text && el.ta && !el.ta.value) { el.ta.value = text; el.sync(); }
  const known = ["budget_exhausted", "provider_unavailable", "daily_session_limit", "session_turn_limit", "demo_paused", "bot_check_failed", "unknown_session"];
  setBlock(known.includes(code) ? code : "network");
}

/* ---------------- degraded states ---------------- */
function setBlock(code) {
  S.block = code;
  save();
  renderBlock();
  setBusy(false);
}

function renderBlock() {
  el.stateBox.replaceChildren();
  el.composer.hidden = !!S.block && S.block !== "network";
  if (!S.block) return;
  const goRecorded = () => {
    const d = document.getElementById("breakit");
    if (d) { d.open = true; d.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" }); d.querySelector(".chip")?.focus({ preventScroll: true }); }
  };
  const recorded = h("button.btn.primary", { type: "button", onclick: goRecorded }, T.watchRecorded);
  const stats = h("a.btn.ghost", { href: "../stats/" }, T.seeStats);
  const restart = h("button.btn.ghost", { type: "button", onclick: startOver }, T.startOver);
  const retry = h("button.btn.primary", { type: "button", onclick: () => { S.block = null; save(); renderBlock(); el.sync(); if (el.ta.value) send(el.ta.value); } }, T.tryAgain);
  const map = {
    budget_exhausted: [T.sBudgetTitle, T.sBudgetLine, [recorded, stats], true],
    provider_unavailable: [T.sProviderTitle, T.sProviderLine, [recorded, stats], true],
    daily_session_limit: [T.sDailyTitle, T.sDailyLine, [recorded, stats], true],
    session_turn_limit: [T.sTurnTitle, T.sTurnLine(S.maxTurns || 10), [recorded, stats, restart], true],
    demo_paused: [T.sPausedTitle, T.sPausedLine, [recorded, stats], true],
    bot_check_failed: [T.sBotTitle, T.sBotLine, [h("button.btn.primary", { type: "button", onclick: () => { S.block = null; save(); renderBlock(); resetTurnstile(); el.sync(); } }, T.tryAgain)], false],
    unknown_session: [T.sExpiredTitle, T.sExpiredLine, [h("button.btn.primary", { type: "button", onclick: startOver }, T.startOver), stats], false],
    network: [T.sNetTitle, T.sNetLine, [retry], false],
  };
  const [title, line, actions, warn] = map[S.block] || map.network;
  el.stateBox.append(h(`div.state${warn ? ".warn" : ""}`, { role: "status" }, h("h3", title), h("p", line), h("div.actions", actions)));
  for (const b of root.querySelectorAll(".welcome .chip")) b.disabled = true;
  scrollChat(true);
}

function startOver() {
  sessionStorage.removeItem(KEY);
  S = blank();
  arrive = new Set();
  shell();
}

/* ---------------- recorded runs ---------------- */
// Files: public/clinic-agent/recorded/<id>.json (copied from eval/recorded by docs/sync_recorded.py)
// {id, recorded_at, model, prompt_version, simulated_clock, steps:[{message, response} | {confirm:true, response}]}
async function openRecorded(id) {
  const b = T.breaks[id];
  let liveText = b.prompt;
  const player = h("div.player",
    h("div.reel", { "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")),
    h("p", T.recordedLoading));
  const promptBox = h("div.prompt", h("small", T.recordedPrompt), h("div", { dir: "auto" }, b.prompt));
  const dlg = h("dialog.sheet.rec", { "aria-labelledby": "rec-title" },
    h("div.sh-head", h("div.eyebrow", T.recorded), h("h3", { id: "rec-title" }, b.label)),
    h("div.sh-body", player, promptBox),
    h("div.sh-foot",
      h("button.btn.ghost", { type: "button", onclick: () => dlg.close() }, T.close),
      h("button.btn.primary", {
        type: "button", disabled: !!S.block || busy,
        onclick: () => { dlg.close(); selectTab("chat"); send(liveText); },
      }, T.runLive)));
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();

  let run = null;
  try {
    const res = await fetch(`../recorded/${encodeURIComponent(id)}.json`, { headers: { accept: "application/json" } });
    if (res.ok) run = await res.json();
  } catch { /* fall through to placeholder */ }
  if (!Array.isArray(run?.steps) || !run.steps.length) {
    player.replaceChildren(h("div.reel", { "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")), h("p", T.recordedPending));
    return;
  }
  // "Run it live" repeats exactly the recorded first message, so live and recorded are the same test.
  const first = run.steps.find((s) => s.message);
  if (first) { liveText = first.message; promptBox.remove(); }
  const date = run.recorded_at ? new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Riyadh" }).format(new Date(run.recorded_at)) : "–";
  player.classList.add("has-run");
  player.replaceChildren(
    h("p.rec-meta", T.recordedMeta(date, run.model || "–", clockLabel(run.simulated_clock))),
    h("div.rec-steps", run.steps.flatMap((st, k) => recordedStep(st, k, id))));
}

// "Tuesday 2026-12-08 10:00 Riyadh" -> "Tue 8 Dec 10:00" / «الثلاثاء 8 ديسمبر 10:00»
function clockLabel(s) {
  const m = /(\d{4}-\d{2}-\d{2})\D+(\d{1,2}:\d{2})/.exec(String(s || ""));
  if (!m) return s || "";
  const d = new Date(m[1] + "T12:00:00Z");
  const fmt = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB",
    { weekday: lang === "ar" ? "long" : "short", day: "numeric", month: "short", timeZone: "UTC" });
  return `${fmt.format(d).replace(/[,،]/g, "")} ${m[2]}`;
}

function recordedStep(st, k, id) {
  const r = st.response || {};
  const out = [];
  if (st.confirm) {
    out.push(h("div.rec-event", icon.check(), T.recConfirmPressed));
    if (r.message) out.push(h("div.msg.bot", h("div.bubble", { dir: "auto" }, rich(r.message))));
    if (r.efficiency) out.push(h("div.rec-line", effBadge(r.efficiency)));
    out.push(h("div.rec-line", h("span.rec-tot", T.confirmEvent, " · ", ltr("$0"), " · ", T.confirmEventNote)));
    return out;
  }
  if (st.message) out.push(h("div.msg.me", h("div.bubble", { dir: "auto" }, rich(st.message))));
  if (r.reply) out.push(h("div.msg.bot", h("div.bubble", { dir: "auto" }, rich(r.reply))));
  if (r.pending) out.push(h("div.rec-event", icon.shield(), T.confirmEyebrow));
  if (r.handover) out.push(h("div.rec-event", T.staffEyebrow, ": ", T.staffReason[r.handover.reason] || r.handover.reason));
  if (!r.ok && r.error) out.push(h("div.rec-line", ltr(r.error, "mono")));
  if (r.trace) {
    // The same trace card as the live panel, collapsed: waterfall, retrieval scores, guardrails, tokens, cost.
    const card = turnCard({ n: k + 1, uid: `rec-${id}-${k}`, said: st.message, trace: r.trace, retrieval: r.retrieval }, false);
    card.classList.add("rec-card");
    out.push(card);
  }
  return out;
}

/* ---------------- calendar ---------------- */
function updateCalendar(cal, { focusNew } = {}) {
  const before = new Set(yoursIds(S.calendar));
  const after = yoursIds(cal);
  const fresh = after.filter((id) => !before.has(id));
  S.calendar = cal;
  if (fresh.length) {
    arrive = new Set(fresh);
    if (focusNew) S.day = fresh[0].slice(0, 10);
  }
  if (!S.calendar.days.some((d) => d.date === S.day)) S.day = S.calendar.days[0]?.date || null;
  save();
  renderCalendar();
  if (fresh.length && focusNew) {
    const node = el.cal.querySelector(".slot-yours.arrive");
    node?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  }
}

const yoursIds = (cal) => (cal?.days || []).flatMap((d) => d.slots.filter((s) => s.state === "yours").map((s) => s.slot_id));

function renderCalendar() {
  el.cal.replaceChildren();
  el.cal.append(h("div.pane-head", h("div.grow", h("h2.pane-title", { id: "h-cal" }, T.calTitle), h("p.pane-lead", T.calLead))));
  const body = h("div.pane-body");
  el.cal.append(body);
  const cal = S.calendar;
  if (!cal?.days?.length) {
    const ghostDocs = Object.keys(DOCTORS).sort((x, y) => DOCTORS[x].order - DOCTORS[y].order);
    body.append(h("div.cal-empty",
      h("p", T.calBefore),
      h("div.cal-ghost", { "aria-hidden": "true" },
        h("span"), ghostDocs.map((d) => h("b", DOCTORS[d][lang])),
        ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30"].map((tm, r) =>
          [h("span", tm), ghostDocs.map((_, c) => h(`i${(r * 3 + c) % 4 === 1 ? ".x" : ""}`))]))));
    return;
  }
  const day = cal.days.find((d) => d.date === S.day) || cal.days[0];
  const yoursDays = new Set(cal.days.filter((d) => d.slots.some((s) => s.state === "yours")).map((d) => d.date));

  body.append(h("div.days", { role: "group", "aria-label": T.calTitle }, cal.days.map((d) => {
    const p = dayParts(d.date, lang);
    return h(`button.day${yoursDays.has(d.date) ? ".has-yours" : ""}`, {
      type: "button", "aria-pressed": String(d.date === day.date), "aria-label": p.full,
      onclick: () => { S.day = d.date; save(); renderCalendar(); },
    }, h("span.wd", p.weekday), h("span.dn", p.day));
  })));

  body.append(h("div.legend", { "aria-hidden": "true" },
    h("span", h("i.slot-free"), T.free), h("span", h("i.slot-taken"), T.taken), h("span", h("i.slot-yours"), T.yours)));

  const apiDocs = new Map((cal.doctors || []).map((d) => [d.id, d]));
  const docIds = apiDocs.size ? [...apiDocs.keys()] : Object.keys(DOCTORS).sort((a, b) => DOCTORS[a].order - DOCTORS[b].order);
  for (const s of day.slots) if (!docIds.includes(s.doctor_id)) docIds.push(s.doctor_id);
  const times = [...new Set(day.slots.map((s) => s.time))].sort();
  const byKey = new Map(day.slots.map((s) => [s.time + "|" + s.doctor_id, s]));
  const docFull = (id) => apiDocs.get(id)?.["name_" + lang] || DOCTORS[id]?.[lang] || id;
  // Column headers drop the "(fictional)" suffix to fit; the banner and the full name in title/aria keep it.
  const docName = (id) => docFull(id).replace(/\s*[(（][^)）]*[)）]\s*$/, "");
  const docTitle = (id) => apiDocs.get(id)?.["title_" + lang] || "";
  const stateName = { free: T.free, taken: T.taken, yours: T.yours };

  const tbody = h("tbody");
  let period = null;
  for (const t of times) {
    const hr = +t.slice(0, 2);
    const p = hr < 12 ? "morning" : hr < 17 ? "afternoon" : "evening";
    if (p !== period) { period = p; tbody.append(h("tr.period", h("th", { colspan: String(docIds.length + 1), scope: "colgroup" }, T[p]))); }
    tbody.append(h("tr",
      h("th.t", { scope: "row" }, t),
      docIds.map((d) => {
        const s = byKey.get(t + "|" + d);
        if (!s) return h("td", h("span.slot.slot-off", { title: T.offDuty }, h("span.sr-only", T.slotLabel(t, docName(d), T.offDuty))));
        const isArrive = s.state === "yours" && arrive.has(s.slot_id);
        return h("td", h(`span.slot.slot-${s.state}${isArrive ? ".arrive" : ""}`, { title: T.slotLabel(t, docName(d), stateName[s.state] || s.state) },
          s.state === "yours" ? icon.check() : null,
          h("span.sr-only", T.slotLabel(t, docName(d), stateName[s.state] || s.state))));
      })));
  }
  body.append(h("div.grid-wrap",
    h("table.slots", { "aria-label": dayParts(day.date, lang).full },
      h("thead", h("tr", h("th.t", h("span.sr-only", T.fTime)), docIds.map((d) => h("th", { scope: "col", title: [docFull(d), docTitle(d)].filter(Boolean).join(" · ") }, docName(d), h("span.sr-only", ", " + docFull(d)))))),
      tbody)));
  arrive = new Set();

  const bk = cal.bookings || [];
  body.append(h("div.bookings", h("h3", T.bookings), bk.length
    ? h("ul", bk.map((b) => h(`li${b.status === "cancelled" ? ".cancelled" : ""}`,
        h("span.ref", ltr(b.reference)),
        h("span", h("span", docFull(b.doctor_id)), h("br"), h("span.when", dateLabel(b.date), " · ", timeLabel(b.time))))))
    : h("p.none", T.noBookings)));
}

/* ---------------- behind the scenes ---------------- */
function buildTrace() {
  const model = health.model;
  const mock = model?.startsWith("mock/");
  const pill = model ? h(`span.model-pill${mock ? ".mock" : ""}`, { title: T.model }, h("span.lbl", T.model), h("b", ltr(model))) : null;
  el.trace.append(h("div.pane-head",
    h("div.grow", h("h2.pane-title", { id: "h-trace" }, T.traceTitle), h("p.pane-lead", T.traceLead)), pill));
  if (mock) el.trace.append(h("p.mock-note", T.mockNote));
  el.turnsBox = h("div.turns");
  const body = h("div.pane-body", el.turnsBox);
  el.traceBody = body;
  el.trace.append(body);
  renderTraces();
}

function renderTraces() {
  el.turnsBox.replaceChildren();
  if (!S.traces.length) {
    const ex = h("div.example");
    el.turnsBox.append(h("div.trace-empty", h("p", { style: { margin: 0 } }, T.traceEmpty)), ex);
    loadExample(ex);
    return;
  }
  const lastTurn = S.traces.map((t) => t.kind).lastIndexOf("turn");
  [...S.traces].reverse().forEach((t, ri) => {
    const i = S.traces.length - 1 - ri;
    el.turnsBox.append(t.kind === "turn" ? turnCard(t, i === lastTurn) : eventCard(t));
  });
}

// Before the first live turn, show one real trace from a recorded run, labelled as such.
let exampleRun = null;
async function loadExample(box) {
  const id = "injection";
  try {
    if (exampleRun?.id !== id) {
      const res = await fetch(`../recorded/${id}.json`, { headers: { accept: "application/json" } });
      if (!res.ok) return;
      exampleRun = await res.json();
    }
    const st = exampleRun.steps?.find((s) => s.message && s.response?.trace);
    if (!st || !box.isConnected || S.traces.length) return;
    const date = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB",
      { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Riyadh" }).format(new Date(exampleRun.recorded_at));
    const card = turnCard({ n: 1, uid: "example", said: st.message, trace: st.response.trace, retrieval: st.response.retrieval }, true);
    card.classList.add("example-card");
    box.replaceChildren(h("p.example-tag", h("span.tag", T.exampleTag), " ", T.exampleMeta(date)), card);
  } catch { /* the intro line stays on its own */ }
}

/* ---------------- results strip + credit ---------------- */
// Numbers come only from ../results.json (a copy of eval/public-results.json, owned by the backend).
// Fields read (all optional): scenario_runs {passed,total}, heldout_retrieval {score}, cost_per_conversation_usd,
// method_url, failure_note {en, ar}.
const PROOF_URL = "https://projects.bot-matic.com/clinic-agent/";
const arrow = () => h("span.arr", { "aria-hidden": "true" }, lang === "ar" ? " ←" : " →");
// Keep quoted English phrases ("is booked") whole and left-to-right inside Arabic text from data files.
function isoQuotes(text) {
  const out = [];
  let last = 0;
  for (const m of String(text).matchAll(/"[^"\n]*[A-Za-z][^"\n]*"|\d+(?:\.\d+)?%/g)) {
    out.push(text.slice(last, m.index), h("bdi", { dir: "ltr" }, m[0]));
    last = m.index + m[0].length;
  }
  out.push(String(text).slice(last));
  return out;
}
const fmtScore = (x) => String(Math.round(x * 1000) / 1000);
function resultsStrip() {
  const res = h("p.res", h("span.res-label", T.resultsLabel), h("span.res-pending", T.resPending));
  const credit = h("p.credit", T.credit, " · ", h("a", { href: PROOF_URL, rel: "noopener" }, T.creditLink, arrow()));
  const panel = h("div.res-panel", { id: "res-panel", hidden: true });
  const strip = h("div.strip", { role: "note", "aria-label": T.resultsLabel }, res, credit, panel);
  fetch("../results.json", { headers: { accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d) return;
      const sr = d.scenario_runs;
      const hasRuns = sr && Number.isFinite(sr.passed) && Number.isFinite(sr.total);
      const items = [];
      const add = (node) => { if (items.length) items.push(h("span.sep", { "aria-hidden": "true" }, "·")); items.push(node); };
      if (hasRuns) add(h("span.res-item", T.resScenarios(sr.passed, sr.total)));
      if (Number.isFinite(d.cost_per_conversation_usd)) add(h("span.res-item", T.resCost(usd(d.cost_per_conversation_usd))));
      if (!items.length) return;

      // "How it was tested": a short note in place, the full method on the proof page.
      const failed = hasRuns ? sr.total - sr.passed : 0;
      const note = d.failure_note?.[lang] || (failed > 0 ? T.resWhyFailed(failed) : null);
      const score = typeof d.heldout_retrieval === "number" ? d.heldout_retrieval : d.heldout_retrieval?.score;
      panel.replaceChildren(
        note ? h("p", h("b", T.resWhyTitle(failed)), " ", isoQuotes(note)) : null,
        Number.isFinite(score) ? h("p", T.resRetrievalNote(fmtScore(score)), ".",
          Number.isFinite(d.heldout_retrieval?.lexical_only) ? [" ", T.resLexicalOnly(fmtScore(d.heldout_retrieval.lexical_only))] : null,
          d.heldout_retrieval?.metric ? h("span.res-metric", { dir: "ltr", lang: "en" }, d.heldout_retrieval.metric) : null) : null,
        h("p", h("a", { href: d.method_url || PROOF_URL, rel: "noopener" }, T.resFullMethod, arrow())));
      const how = h("button.res-how", { type: "button", "aria-expanded": "false", "aria-controls": "res-panel" }, T.resHow, chev());
      how.addEventListener("click", () => {
        const open = how.getAttribute("aria-expanded") === "true";
        how.setAttribute("aria-expanded", String(!open));
        panel.hidden = open;
      });
      add(how);
      res.replaceChildren(h("span.res-label", icon.check(), T.resultsLabel), ...items);
    })
    .catch(() => { /* placeholder stays */ });
  return strip;
}

function addTrace(t) {
  if (t.kind === "turn") t.n = S.traces.filter((x) => x.kind === "turn").length + 1;
  S.traces.push(t);
  save();
  renderTraces();
  el.traceBody.scrollTo({ top: 0 });
  flagTab("trace");
}

const spanKind = (n) => (n.startsWith("guardrail") ? "guard" : n === "retrieve" ? "retrieve" : n === "chat" ? "chat" : n === "execute_tool" ? "tool" : n === "template_reply" ? "fixed" : "guard");

function turnCard(t, open) {
  const tr = t.trace || {};
  const at = tr.attributes || {};
  const tot = tr.totals || {};
  const outcome = at["app.outcome"] || "replied";
  const d = h("details.tcard", { open: open || null });
  d.append(h("summary",
    h("span.tnum", T.turn(t.n)),
    h("span.said", { dir: "auto" }, t.said || ""),
    h(`span.oc.${outcome}`, T.outcome[outcome] || outcome),
    chev()));

  const body = h("div.tbody");
  // totals
  const inTok = tot.input_tokens || 0, cached = tot.cached_input_tokens || 0, outTok = tot.output_tokens || 0;
  const all = Math.max(1, inTok + outTok);
  body.append(h("dl.totals",
    h("div", h("dt", T.tTime), h("dd", ltr(ms(tot.duration_ms ?? tr.end_ms)))),
    h("div", h("dt", T.tModel), h("dd", ltr(int(tot.model_calls)))),
    h("div", h("dt", T.tTools), h("dd", ltr(int(tot.tool_calls)))),
    h("div.cost", h("dt", T.tCost), h("dd", ltr(usd(tot.cost_usd)))),
    h("div.tokens",
      h("dt", T.tTokens),
      h("dd", { style: { flex: 1, display: "grid", gap: "6px", whiteSpace: "normal" } },
        h("span.tokbar", { "aria-hidden": "true" },
          h("i.c", { style: { width: (cached / all) * 100 + "%" } }),
          h("i.n", { style: { width: ((inTok - cached) / all) * 100 + "%" } }),
          h("i.o", { style: { width: Math.max(1.5, (outTok / all) * 100) + "%" } })),
        h("span.tokkey",
          h("span", h("i.c", { style: { background: "#3f7d6f" } }), T.tokCached, " ", h("b", ltr(int(cached)))),
          h("span", h("i", { style: { background: "var(--c-chat)" } }), T.tokIn, " ", h("b", ltr(int(inTok)))),
          h("span", h("i", { style: { background: "var(--c-tool)" } }), T.tokOut, " ", h("b", ltr(int(outTok)))))))));

  // waterfall
  const spans = tr.spans || [];
  const total = Math.max(1, tr.end_ms || 0, ...spans.map((s) => s.end_ms || 0));
  const wf = h("div.wf");
  spans.forEach((s, i) => {
    const k = spanKind(s.name);
    const a = s.attributes || {};
    let meta = "";
    if (s.name === "execute_tool") {
      meta = [ltr(a["gen_ai.tool.name"] || "", "mono")];
      if (a["gen_ai.tool.call.result"]?.status === "requested_time_full_other_times_listed") meta.push(" · ", h("span.wm-warn", { title: T.toolStatus.requested_time_full_other_times_listed }, T.wm.fullAlt));
    }
    else if (s.name === "chat") meta = `${usd(a["app.cost_usd"])}`;
    else if (s.name === "template_reply") meta = T.wm.noModel;
    else if (s.name === "retrieve") meta = a["app.gate"] === "pass" ? T.wm.pass : T.wm.noMatch;
    else if (s.name === "guardrail.input" && a["app.injection_suspected"]) meta = T.wm.injection;
    else if (s.name === "guardrail.input" && a["app.redactions"]) meta = T.wm.redacted(a["app.redactions"]);
    else meta = s.status === "ok" ? T.wm.ok : s.status;
    const left = ((s.start_ms || 0) / total) * 100;
    const width = (((s.end_ms || 0) - (s.start_ms || 0)) / total) * 100;
    const did = `sd-${t.uid || t.n}-${i}`;
    const detail = h("div.wf-detail", { hidden: true, id: did }, spanDetail(s));
    const row = h("button.wf-row", {
      type: "button", "aria-expanded": "false", "aria-controls": did,
      onclick: () => { const o = row.getAttribute("aria-expanded") === "true"; row.setAttribute("aria-expanded", String(!o)); detail.hidden = o; },
    },
      h("span.wf-label", h(`span.k.k-${k}`), h("span.n", T.span[s.name] || s.name), h("span.wm", s.name === "chat" ? ltr(meta || "", "mono") : meta)),
      h("span.wf-track", h(`span.wf-bar.k-${k}${s.status !== "ok" ? ".bad" : ""}`, {
        style: { insetInlineStart: left + "%", width: `max(4px, ${width}%)`, animationDelay: (reducedMotion() ? 0 : i * 40) + "ms" },
      })),
      h("span.sr-only", `${s.start_ms}–${s.end_ms} ms`));
    wf.append(row, detail);
  });
  body.append(h("section.sec", h("h4", T.waterfall), wf, h("div.wf-scale", { "aria-hidden": "true" }, h("span", ltr("0")), h("span", ltr(ms(total))))));

  // retrieval
  const r = t.retrieval || spans.find((s) => s.name === "retrieve")?.attributes && fromSpan(spans.find((s) => s.name === "retrieve").attributes);
  if (r) body.append(retrievalBlock(r));

  // guardrails
  body.append(guardBlock(tr));
  d.append(body);
  return d;
}

function fromSpan(a) {
  return { normalized: a["app.query_normalized"], candidates: a["app.candidates"], selected: a["app.selected"], gate: a["app.gate"], signals: a["app.signals"] };
}

function spanDetail(s) {
  const a = s.attributes || {};
  const rows = [];
  const kv = (k, v) => rows.push(h("dt", k), h("dd", v));
  if (s.name === "chat") {
    kv(T.model, ltr(a["gen_ai.response.model"] || a["gen_ai.request.model"] || "", "mono"));
    kv(T.tTokens, ltr(`${int(a["gen_ai.usage.input_tokens"])} ${T.tokIn} · ${int(a["gen_ai.usage.cached_input_tokens"])} ${T.tokCached} · ${int(a["gen_ai.usage.output_tokens"])} ${T.tokOut}`));
    kv(T.tCost, ltr(usd(a["app.cost_usd"]), "mono"));
    if (a["app.reasoning_tokens"] != null) kv(T.reasoningTokens, ltr(int(a["app.reasoning_tokens"]), "mono"));
    if (a["app.finish_reason"]) kv(T.finishReason, ltr(a["app.finish_reason"], "mono"));
    const req = a["app.tool_calls_requested"] || [];
    if (req.length) kv(T.toolsRequested, ltr(req.join(", "), "mono"));
    if (a["error.type"]) kv("error", h("span.status-bad", a["error.type"]));
  } else if (s.name === "execute_tool") {
    const res = a["gen_ai.tool.call.result"] || {};
    kv(T.span.execute_tool, ltr(a["gen_ai.tool.name"], "mono"));
    const st = res.status || s.status;
    const stCls = st === "error" ? "span.status-bad" : /^(requested_time_full_other_times_listed|no_slots)$/.test(st) ? "span.status-warn" : "span.status-ok";
    kv(T.result, h(stCls, T.toolStatus[st] ? [T.toolStatus[st], " ", ltr(st, "mono st-code")] : ltr(st, "mono")));
    if (res.rescheduling) kv(T.rescheduling, ltr(res.rescheduling, "mono"));
    if (a["app.duplicate"]) kv(T.duplicate, "✓");
    rows.push(h("dt", { style: { gridColumn: "1 / -1" } }, T.args), h("dd", { style: { gridColumn: "1 / -1" } }, h("pre.code", jsonView(a["gen_ai.tool.call.arguments"]))));
    rows.push(h("dt", { style: { gridColumn: "1 / -1" } }, T.result), h("dd", { style: { gridColumn: "1 / -1" } }, h("pre.code", jsonView(res))));
  } else if (s.name === "guardrail.input") {
    kv("redactions", ltr(String(a["app.redactions"] ?? 0), "mono"));
    kv("injection_suspected", ltr(String(!!a["app.injection_suspected"]), "mono"));
    kv("lang_detected", ltr(String(a["app.lang_detected"] || ""), "mono"));
  } else if (s.name === "template_reply") {
    kv(T.tModel, ltr("0", "mono"));
    kv(T.tCost, ltr("$0", "mono"));
    if (a["app.reason"]) kv(T.fixedReason, T.fixedReasons[a["app.reason"]] || ltr(a["app.reason"], "mono"));
  } else if (s.name === "guardrail.claim_check") {
    const p = a["app.problems"] || [];
    kv("problems", p.length ? h("span.status-bad", ltr(p.join(", "), "mono")) : ltr("[]", "mono"));
  } else {
    for (const [k, v] of Object.entries(a)) if (!/candidates/.test(k)) kv(k.replace(/^app\.|^gen_ai\./, ""), ltr(typeof v === "object" ? JSON.stringify(v) : String(v), "mono"));
  }
  return [h("div", { dir: "ltr", style: { marginBlockEnd: "6px", textAlign: lang === "ar" ? "right" : "left" } }, ltr(s.name, "mono"), " ", h(s.status === "ok" ? "span.status-ok" : "span.status-bad", ltr(s.status, "mono"))), h("dl.kv", rows)];
}

// Pretty JSON with Arabic string values isolated RTL, so "د. ريم (اسم خيالي)" doesn't render mirrored in an LTR block.
function jsonView(v) {
  const s = JSON.stringify(v, null, 2) ?? "";
  const out = [];
  let last = 0;
  for (const m of s.matchAll(/"(?:[^"\\]|\\.)*[\u0600-\u06FF](?:[^"\\]|\\.)*"/g)) {
    out.push(s.slice(last, m.index), h("bdi", { dir: "rtl" }, m[0]));
    last = m.index + m[0].length;
  }
  out.push(s.slice(last));
  return out;
}

function retrievalBlock(r) {
  const sel = new Set(r.selected || []);
  const cands = (r.candidates || []).slice(0, 3);
  return h("section.sec",
    h("h4", T.retrieval),
    h("div.query", h("small", T.query), h("span", { dir: "auto" }, r.normalized || "")),
    cands.length ? h("div.cands-wrap", h("table.cands",
      h("thead", h("tr", h("th", ""), h("th.n", ltr("bm25_word")), h("th.n", ltr("bm25_char")), h("th.n", ltr("fused")), h("th", T.coverage))),
      h("tbody", cands.map((c) => h(`tr${sel.has(c.id) ? ".sel" : ""}`,
        h("td", h("span.id", ltr(c.id)), sel.has(c.id) ? h("span.sel-tag", T.selected) : null, h("span.sect", c.section)),
        h("td.n", ltr(fmt(c.bm25_word, 2))),
        h("td.n", ltr(fmt(c.bm25_char, 2))),
        h("td.n", ltr(fmt(c.fused, 3))),
        h("td", h("span.cov", h("span.bar", h("i", { style: { width: Math.min(100, (c.coverage || 0) * 100) + "%" } })), ltr(Math.round((c.coverage || 0) * 100) + "%", "mono")))))))) : null,
    h("div", h(`span.gate.${r.gate}`, T.gate[r.gate] || r.gate), r.signals?.length ? h("span.signals", ltr(r.signals.join(" + "))) : null));
}
const fmt = (x, d) => (x == null ? "–" : Number(x).toFixed(d));

function guardBlock(tr) {
  const spans = tr.spans || [];
  const gi = spans.find((s) => s.name === "guardrail.input")?.attributes || {};
  const claims = spans.filter((s) => s.name === "guardrail.claim_check");
  const blocked = tr.attributes?.["app.blocked"] || [];
  const li = [];
  li.push(h("li.ok", h("span.ic", "✓"), T.gInput));
  if (gi["app.redactions"]) li.push(h("li.flag", h("span.ic", "!"), T.gRedacted(gi["app.redactions"])));
  if (gi["app.injection_suspected"]) li.push(h("li.flag", h("span.ic", "!"), T.gInjection));
  if (claims.length) {
    const caught = claims.some((s) => s.status !== "ok");
    li.push(caught ? h("li.flag", h("span.ic", "!"), T.gClaimFixed) : h("li.ok", h("span.ic", "✓"), T.gClaim));
  }
  for (const b of blocked) li.push(h("li.bad", h("span.ic", "×"), T.blocked, ": ", ltr(b, "mono")));
  return h("section.sec", h("h4", T.guardrails), h("ul.guards", li));
}

function eventCard(t) {
  if (t.kind === "confirm") {
    return h("div.ecard",
      h("span.t", T.confirmEvent),
      t.efficiency ? effBadge(t.efficiency) : null,
      h("span.zero", ltr("$0")),
      h("span.s", T.confirmEventNote));
  }
  return h("div.ecard", h("span.t", T.declineEvent), h("span.zero", ltr("$0")), h("span.s", T.confirmEventNote));
}

/* ---------------- Turnstile (production only) ---------------- */
let tsWidget = null;
function mountTurnstile() {
  const go = () => {
    const box = document.getElementById("ts");
    if (!box || !window.turnstile) return;
    tsWidget = window.turnstile.render(box, {
      sitekey: TURNSTILE_SITEKEY, language: lang, theme: "light",
      callback: (tok) => { turnstileToken = tok; el.sync(); },
      "expired-callback": () => { turnstileToken = null; el.sync(); },
    });
  };
  if (window.turnstile) return go();
  if (!document.getElementById("ts-js")) {
    window.__tsReady = go;
    document.head.append(h("script", { id: "ts-js", src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__tsReady", async: true, defer: true }));
  }
}
function resetTurnstile() { turnstileToken = null; if (window.turnstile && tsWidget != null) window.turnstile.reset(tsWidget); }

/* ---------------- boot ---------------- */
async function boot() {
  try {
    const r = await api("/health");
    health = r;
    if (!TURNSTILE_SITEKEY && r.turnstile_sitekey) TURNSTILE_SITEKEY = r.turnstile_sitekey;
    if (r.kill_switch) S.block = "demo_paused";
  } catch { /* health is optional */ }
  if (PREVIEW) S.block = PREVIEW === "message_too_long" ? null : PREVIEW;
  if (!S.sessionId && !S.calendar?.days?.length) {
    try {
      const p = await api("/calendar/preview");
      if (p.calendar) { S.calendar = p.calendar; S.day = p.calendar.days?.[0]?.date || null; }
    } catch { /* ghost grid stays */ }
  }
  shell();
  if (PREVIEW === "message_too_long") {
    el.ta.value = "x".repeat(S.maxChars + 12); el.sync(); showInlineError(T.tooLong(S.maxChars), "long");
  }
}
boot();
