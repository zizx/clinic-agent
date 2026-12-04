// Storage for sessions, turn logs and per-IP limits.
// MemoryStore: tests and local dev. D1Store: Cloudflare Worker (schema in schema.sql).
// Privacy: no raw IP is stored, only a salted SHA-256 hash; logs are deleted after 30 days.

export const RETENTION_DAYS = 30;
export const SESSIONS_PER_IP_PER_DAY = 2;

export async function hashIp(ip, salt) {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const d = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function riyadhDay(nowMs) { return new Date(nowMs + 3 * 3600 * 1000).toISOString().slice(0, 10); }

export function turnRow(sessionId, result, nowMs) {
  const t = result.trace?.totals || {};
  const attrs = result.trace?.attributes || {};
  return {
    session_id: sessionId,
    ts: nowMs,
    lang: attrs["app.lang"] || null,
    outcome: attrs["app.outcome"] || null,
    model_calls: t.model_calls || 0,
    tool_calls: t.tool_calls || 0,
    tool_errors: t.tool_errors || 0,
    input_tokens: t.input_tokens || 0,
    cached_input_tokens: t.cached_input_tokens || 0,
    output_tokens: t.output_tokens || 0,
    cost_usd: t.cost_usd || 0,
    duration_ms: t.duration_ms || 0,
    rag_gate: result.retrieval?.gate || null,
    blocked: JSON.stringify(attrs["app.blocked"] || []),
    injection: result.trace?.spans?.find((s) => s.name === "guardrail.input")?.attributes?.["app.injection_suspected"] ? 1 : 0,
    trace_json: JSON.stringify(result.trace || {})
  };
}

export class MemoryStore {
  constructor() { this.sessions = new Map(); this.turns = []; this.ipDay = new Map(); this.events = []; }
  async getSession(id) { const s = this.sessions.get(id); return s ? structuredClone(s) : null; }
  async putSession(s, nowMs = Date.now()) { this.sessions.set(s.id, structuredClone({ ...s, updated_ms: nowMs })); }
  async sessionsToday(ipHash, nowMs = Date.now()) { return this.ipDay.get(`${ipHash}:${riyadhDay(nowMs)}`) || 0; }
  async addSessionForIp(ipHash, nowMs = Date.now()) {
    const k = `${ipHash}:${riyadhDay(nowMs)}`; this.ipDay.set(k, (this.ipDay.get(k) || 0) + 1);
  }
  async logTurn(row) { this.turns.push(row); }
  async logEvent(row) { this.events.push(row); }
  async turnsSince(sinceMs) { return this.turns.filter((t) => t.ts >= sinceMs); }
  async eventsSince(sinceMs) { return this.events.filter((e) => e.ts >= sinceMs); }
  async purge(nowMs = Date.now()) {
    const cut = nowMs - RETENTION_DAYS * 86400000;
    this.turns = this.turns.filter((t) => t.ts >= cut);
    this.events = this.events.filter((e) => e.ts >= cut);
    for (const [k, s] of this.sessions) if ((s.updated_ms || 0) < cut) this.sessions.delete(k);
    const keep = riyadhDay(nowMs - 86400000);
    for (const k of [...this.ipDay.keys()]) if (k.split(":").pop() < keep) this.ipDay.delete(k);
  }
}

export class D1Store {
  constructor(db) { this.db = db; }
  async getSession(id) {
    const r = await this.db.prepare("SELECT data FROM sessions WHERE id = ?").bind(id).first();
    return r ? JSON.parse(r.data) : null;
  }
  async putSession(s, nowMs = Date.now()) {
    await this.db.prepare("INSERT INTO sessions(id, data, updated_ms) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_ms = excluded.updated_ms")
      .bind(s.id, JSON.stringify(s), nowMs).run();
  }
  async sessionsToday(ipHash, nowMs = Date.now()) {
    const r = await this.db.prepare("SELECT n FROM ip_day WHERE ip_hash = ? AND day = ?").bind(ipHash, riyadhDay(nowMs)).first();
    return r?.n || 0;
  }
  async addSessionForIp(ipHash, nowMs = Date.now()) {
    await this.db.prepare("INSERT INTO ip_day(ip_hash, day, n) VALUES (?, ?, 1) ON CONFLICT(ip_hash, day) DO UPDATE SET n = n + 1")
      .bind(ipHash, riyadhDay(nowMs)).run();
  }
  async logTurn(row) {
    const cols = Object.keys(row);
    await this.db.prepare(`INSERT INTO turns(${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).bind(...cols.map((c) => row[c])).run();
  }
  async logEvent(row) {
    await this.db.prepare("INSERT INTO events(session_id, ts, kind, data) VALUES (?, ?, ?, ?)").bind(row.session_id, row.ts, row.kind, JSON.stringify(row.data || {})).run();
  }
  async turnsSince(sinceMs) {
    const r = await this.db.prepare("SELECT session_id, ts, lang, outcome, model_calls, tool_calls, tool_errors, input_tokens, cached_input_tokens, output_tokens, cost_usd, duration_ms, rag_gate, blocked, injection FROM turns WHERE ts >= ?").bind(sinceMs).all();
    return r.results || [];
  }
  async eventsSince(sinceMs) {
    const r = await this.db.prepare("SELECT session_id, ts, kind, data FROM events WHERE ts >= ?").bind(sinceMs).all();
    return (r.results || []).map((e) => ({ ...e, data: JSON.parse(e.data || "{}") }));
  }
  async purge(nowMs = Date.now()) {
    const cut = nowMs - RETENTION_DAYS * 86400000;
    await this.db.batch([
      this.db.prepare("DELETE FROM turns WHERE ts < ?").bind(cut),
      this.db.prepare("DELETE FROM events WHERE ts < ?").bind(cut),
      this.db.prepare("DELETE FROM sessions WHERE updated_ms < ?").bind(cut),
      this.db.prepare("DELETE FROM ip_day WHERE day < ?").bind(riyadhDay(nowMs - 86400000))
    ]);
  }
}
