// HTTP layer shared by the Cloudflare Worker and the local dev server.
// Uses only standard Request/Response.

import { newSession, runTurn, confirmAction, declineAction } from "./agent.js";
import { calendarView, newSandbox } from "./sandbox.js";
import { hashIp, turnRow, SESSIONS_PER_IP_PER_DAY } from "./store.js";
import { computeStats, monthStartMs } from "./stats.js";
import { LIMITS } from "./guards.js";

export function createApp({ turnstileSiteKey = null, store, budget, llm, retriever, price, promptVersion, ipSalt = "dev-salt", turnstileSecret = null, allowedOrigin = "*", now = () => Date.now(), randomId, killSwitch = false, fetchImpl = fetch }) {
  const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": allowedOrigin, "access-control-allow-headers": "content-type" }
  });

  async function body(req) { try { return await req.json(); } catch { return {}; } }

  async function verifyTurnstile(token, ip) {
    if (!turnstileSecret) return true; // local dev only
    if (!token) return false;
    const form = new FormData();
    form.append("secret", turnstileSecret); form.append("response", token); if (ip) form.append("remoteip", ip);
    const r = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const j = await r.json().catch(() => ({}));
    return j.success === true;
  }

  async function loadSession(id) {
    if (!id || typeof id !== "string" || id.length > 64) return null;
    return store.getSession(id);
  }

  const publicTurn = (r) => ({
    ok: r.ok, error: r.error, reply: r.reply, lang: r.lang, pending: r.pending, handover: r.handover,
    efficiency: r.efficiency, retrieval: r.retrieval, trace: r.trace, calendar: r.calendar, turns_left: r.turns_left
  });

  return async function handle(req) {
    const url = new URL(req.url);
    const nowMs = now();
    if (req.method === "OPTIONS") return json({}, 204);
    const ip = req.headers.get("cf-connecting-ip") || "local";

    if (url.pathname === "/api/health") return json({ ok: true, kill_switch: killSwitch, prompt_version: promptVersion, model: llm.model, turnstile_sitekey: turnstileSiteKey });

    // Read-only calendar for the first page load: no session, no model call, no cost.
    if (url.pathname === "/api/calendar/preview" && req.method === "GET") {
      return json({ ok: true, preview: true, calendar: calendarView(newSandbox("preview"), { nowMs }) });
    }

    if (url.pathname === "/api/stats" && req.method === "GET") {
      const since = monthStartMs(nowMs);
      const [turns, events, b] = await Promise.all([store.turnsSince(since), store.eventsSince(since), budget.status(nowMs)]);
      return json(computeStats({ turns, events, budget: b, promptVersion, model: llm.model }));
    }

    if (req.method !== "POST") return json({ ok: false, error: "not_found" }, 404);
    if (killSwitch) return json({ ok: false, error: "demo_paused", mode: "recorded" }, 503);
    const b = await body(req);

    if (url.pathname === "/api/session") {
      if (!(await verifyTurnstile(b.turnstile_token, ip))) return json({ ok: false, error: "bot_check_failed" }, 403);
      const ipHash = await hashIp(ip, ipSalt);
      if ((await store.sessionsToday(ipHash, nowMs)) >= SESSIONS_PER_IP_PER_DAY) return json({ ok: false, error: "daily_session_limit", mode: "recorded" }, 429);
      const status = await budget.status(nowMs);
      if (!status.available) return json({ ok: false, error: "budget_exhausted", mode: "recorded", budget: status }, 429);
      const id = (randomId ? randomId() : crypto.randomUUID()).replace(/-/g, "");
      const s = newSession(id, nowMs);
      await store.putSession(s, nowMs);
      await store.addSessionForIp(ipHash, nowMs);
      return json({ ok: true, session_id: id, turns_left: LIMITS.maxTurnsPerSession, max_chars: LIMITS.maxInputChars, calendar: calendarView(s.sandbox, { nowMs }) });
    }

    const s = await loadSession(b.session_id);
    if (!s) return json({ ok: false, error: "unknown_session" }, 404);

    if (url.pathname === "/api/chat") {
      const r = await runTurn(s, String(b.message ?? ""), { llm, retriever, budget, price, promptVersion, nowMs, randomId });
      if (r.ok || r.trace) {
        await store.putSession(s, nowMs);
        await store.logTurn(turnRow(s.id, r, nowMs));
        if (r.handover) await store.logEvent({ session_id: s.id, ts: nowMs, kind: "handover", data: { reason: r.handover.reason } });
      }
      const recorded = r.error === "budget_exhausted" || r.error === "provider_unavailable";
      const status = r.ok ? 200 : r.error === "budget_exhausted" ? 429 : r.error === "provider_unavailable" ? 503 : 400;
      return json({ ...publicTurn(r), mode: recorded ? "recorded" : "live" }, status);
    }

    if (url.pathname === "/api/confirm") {
      const r = confirmAction(s, String(b.pending_id || ""), { nowMs });
      await store.putSession(s, nowMs);
      if (r.ok) await store.logEvent({ session_id: s.id, ts: nowMs, kind: "confirm", data: { efficiency: r.efficiency, status: r.result.status } });
      return json(r, r.ok ? 200 : 409);
    }

    if (url.pathname === "/api/decline") {
      const r = declineAction(s, String(b.pending_id || ""), { nowMs });
      await store.putSession(s, nowMs);
      return json(r, r.ok ? 200 : 409);
    }

    return json({ ok: false, error: "not_found" }, 404);
  };
}
