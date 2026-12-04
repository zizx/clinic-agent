// Monthly budget ($2) with a daily slice, enforced BEFORE each model call.
// Two implementations with the same interface: in-memory (tests, local dev) and D1 (Worker).

export const BUDGET = { monthlyUsd: 2.0, dailyUsd: 0.07, reservePerCallUsd: 0.002 };

function keys(nowMs) {
  const d = new Date(nowMs + 3 * 3600 * 1000); // Riyadh
  const month = d.toISOString().slice(0, 7);
  const day = d.toISOString().slice(0, 10);
  return { month, day };
}

export class MemoryBudget {
  constructor(limits = BUDGET) { this.limits = limits; this.spent = new Map(); }
  async status(nowMs = Date.now()) {
    const { month, day } = keys(nowMs);
    const m = this.spent.get(`m:${month}`) || 0, d = this.spent.get(`d:${day}`) || 0;
    return { month, day, month_spent: m, day_spent: d, month_limit: this.limits.monthlyUsd, day_limit: this.limits.dailyUsd,
      available: m + this.limits.reservePerCallUsd <= this.limits.monthlyUsd && d + this.limits.reservePerCallUsd <= this.limits.dailyUsd };
  }
  async canSpend(nowMs = Date.now()) { return (await this.status(nowMs)).available; }
  async record(usd, nowMs = Date.now()) {
    const { month, day } = keys(nowMs);
    this.spent.set(`m:${month}`, (this.spent.get(`m:${month}`) || 0) + usd);
    this.spent.set(`d:${day}`, (this.spent.get(`d:${day}`) || 0) + usd);
  }
}

/**
 * D1-backed budget. Table: budget(period TEXT PRIMARY KEY, spent REAL NOT NULL DEFAULT 0).
 * reserve() is atomic: UPDATE ... WHERE spent + ? <= limit RETURNING spent.
 */
export class D1Budget {
  constructor(db, limits = BUDGET) { this.db = db; this.limits = limits; }
  async ensure(period) {
    await this.db.prepare("INSERT OR IGNORE INTO budget(period, spent) VALUES (?, 0)").bind(period).run();
  }
  async status(nowMs = Date.now()) {
    const { month, day } = keys(nowMs);
    const rows = await this.db.prepare("SELECT period, spent FROM budget WHERE period IN (?, ?)").bind(`m:${month}`, `d:${day}`).all();
    const get = (p) => (rows.results || []).find((r) => r.period === p)?.spent || 0;
    const m = get(`m:${month}`), d = get(`d:${day}`);
    return { month, day, month_spent: m, day_spent: d, month_limit: this.limits.monthlyUsd, day_limit: this.limits.dailyUsd,
      available: m + this.limits.reservePerCallUsd <= this.limits.monthlyUsd && d + this.limits.reservePerCallUsd <= this.limits.dailyUsd };
  }
  async canSpend(nowMs = Date.now()) {
    const { month, day } = keys(nowMs);
    await this.ensure(`m:${month}`); await this.ensure(`d:${day}`);
    const r = this.limits.reservePerCallUsd;
    const m = await this.db.prepare("UPDATE budget SET spent = spent + ? WHERE period = ? AND spent + ? <= ? RETURNING spent").bind(r, `m:${month}`, r, this.limits.monthlyUsd).first();
    if (!m) return false;
    const d = await this.db.prepare("UPDATE budget SET spent = spent + ? WHERE period = ? AND spent + ? <= ? RETURNING spent").bind(r, `d:${day}`, r, this.limits.dailyUsd).first();
    if (!d) { await this.db.prepare("UPDATE budget SET spent = spent - ? WHERE period = ?").bind(r, `m:${month}`).run(); return false; }
    return true; // reservation held; record() replaces it with the real cost
  }
  async record(usd, nowMs = Date.now()) {
    const { month, day } = keys(nowMs);
    const delta = usd - this.limits.reservePerCallUsd;
    await this.db.batch([
      this.db.prepare("UPDATE budget SET spent = spent + ? WHERE period = ?").bind(delta, `m:${month}`),
      this.db.prepare("UPDATE budget SET spent = spent + ? WHERE period = ?").bind(delta, `d:${day}`)
    ]);
  }
}
