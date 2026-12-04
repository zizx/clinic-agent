// /clinic-agent/stats/ : aggregates from GET /api/stats. Counts and measurements only.
import { STR } from "./i18n.js";
import { h, ltr, api, initialLang, applyLang, langSwitch, brandMark, usd, int, pct, ms } from "./common.js";

let T = applyLang(initialLang());
let lang = document.documentElement.lang;
let data = null;
let failed = false;
const root = document.getElementById("app");

function render() {
  root.replaceChildren(
    h("div.banner", { role: "note" }, h("span.tag", T.demoTag), h("span", T.banner, " ", h("a", { href: "../privacy/" }, T.privacy))),
    h("header.top",
      h("a.brand", { href: "../try/", "aria-label": T.clinic }, brandMark(), h("span", h("span.brand-name", T.clinic), h("span.brand-sub", T.product))),
      h("div.spacer"),
      h("a.top-link", { href: "../try/", "aria-label": T.back }, backIcon(), h("span.tl-text", T.back)),
      langSwitch(lang, (c) => { T = applyLang(c); lang = c; render(); }, T.langLabel)),
    h("main.stats-main", { id: "main" },
      h("div.stats-intro", h("h1", T.statsTitle), h("p", T.statsLead)),
      failed ? h("div.stats-state", { role: "alert" }, T.loadFail) : data ? body(data) : loading()));
}

function loading() {
  return h("div", { "aria-busy": "true" },
    h("div.hero-metric", h("span.sr-only", T.loading), h("span.skel", { style: { height: "64px", width: "60%", opacity: ".25" } }), h("div.rail")),
    h("div.mgrid", [4, 4, 4].map((n) => h(`div.m`, h("span.skel", { style: { width: "50%" } }), h("span.skel", { style: { height: "40px", width: "70%", marginTop: "12px" } })))));
}

function body(d) {
  const b = d.budget || {};
  const share = b.limit_usd ? Math.min(1, (b.spent_usd || 0) / b.limit_usd) : 0;
  const [p1, p2, p3] = T.usedOf("§", usd(b.limit_usd));
  const parts = [p1, p2, p3].filter((x) => x !== undefined).map((x) => (x === "§" ? h("span.amt", ltr(usd(b.spent_usd))) : h("span.rest", x)));

  const hero = h("section.hero-metric", { "aria-label": T.statsTitle },
    h("p.big", parts),
    h("div.rail", { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(b.limit_usd || 0), "aria-valuenow": String(b.spent_usd || 0), "aria-label": T.statsTitle },
      h("i", { style: { width: share * 100 + "%" } })),
    h("div.hero-meta",
      h("span", T.today(usd(b.today_spent_usd), usd(b.today_limit_usd))),
      h(`span.avail${b.available_now ? "" : ".off"}`, h("i", { "aria-hidden": "true" }), b.available_now ? T.available : T.unavailable)));

  const t = d.tools || {}, r = d.rag || {}, tok = d.tokens || {};
  const cost = d.cost_per_conversation_usd || {}, lat = d.latency_ms || {};
  const blocks = Object.entries(d.guardrails || {}).sort((a, z) => z[1] - a[1]);
  const maxBlock = Math.max(1, ...blocks.map(([, n]) => n));
  const langs = Object.entries(d.languages || {});
  const langTotal = langs.reduce((a, [, n]) => a + n, 0) || 1;
  const langColor = { ar: "var(--accent)", en: "var(--brass)", unknown: "var(--line-2)" };

  const metric = (cls, label, value, sub) => h(`div.m${cls}`, h("p.lbl", label), value, sub ? h("p.sub", sub) : null);
  const val = (v, small) => h("p.val", ltr(v), small ? h("small", small) : null);
  const pair = (a, b) => h("div.pair", a, b);
  const one = (v, cap) => h("div", h("p.val", ltr(v)), h("span", cap));

  return h("div",
    hero,
    h("div.mgrid",
      metric(".w3.accent.half", T.mConversations, val(int(d.demo_conversations))),
      metric(".w3.half", T.mMessages, val(int(d.visitor_messages))),
      metric(".w6", T.mCost, pair(one(usd(cost.median), T.median), one(usd(cost.p90), T.p90))),

      metric(".w6", T.mLatency, pair(one(ms(lat.p50), T.p50), one(ms(lat.p95), T.p95))),
      metric(".w3.half", T.mCache, val(pct(tok.cache_hit_rate))),
      metric(".w3.half", T.mToolErr, val(pct(t.error_rate, 1)), t.calls != null ? ltr(`${int(t.errors)} / ${int(t.calls)}`) : null),

      metric(".w3.half", T.mMinimum, val(t.confirmed_with_minimum_calls || "–")),
      metric(".w3.half", T.mKnowledge, val(pct(r.knowledge_used_rate))),
      metric(".w3.half", T.mModelCalls, val(t.model_calls_per_message ?? "–")),
      metric(".w3.half", T.mHandovers, val(int(d.handovers))),

      metric(".w6", T.mBlocks, blocks.length
        ? h("ul.bars", blocks.map(([k, n]) => h("li", h("span", ltr(k, "mono")), h("span.bar", h("i", { style: { width: (n / maxBlock) * 100 + "%" } })), h("span.n", ltr(int(n))))))
        : h("p.sub", T.none)),

      metric(".w6", T.mLangs, langs.length
        ? [h("div.stack", { "aria-hidden": "true" }, langs.map(([k, n]) => h("i", { style: { width: (n / langTotal) * 100 + "%", background: langColor[k] || "var(--ink-3)" } }))),
           h("div.stack-key", langs.map(([k, n]) => h("span", h("i", { style: { background: langColor[k] || "var(--ink-3)" } }), T.langName[k] || k, " ", ltr(pct(n / langTotal), "mono"))))]
        : h("p.sub", T.noData))),
    h("div.foot-meta",
      h("span", T.period, ": ", d.period ? (T.periodText[d.period] || d.period) : "–"),
      h("span", T.model, ": ", ltr(d.model || "–", "mono")),
      h("span", T.prompt, ": ", ltr(d.prompt_version || "–", "mono"))));
}

function backIcon() {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true"); s.classList.add("tl-icon", "flip-rtl");
  s.innerHTML = '<path d="M9.5 3.5 5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
  return s;
}

render();
api("/stats").then((d) => { data = d; render(); }).catch(() => { failed = true; render(); });
