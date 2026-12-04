-- D1 schema for the clinic-agent demo Worker.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  lang TEXT, outcome TEXT,
  model_calls INTEGER, tool_calls INTEGER, tool_errors INTEGER,
  input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER,
  cost_usd REAL, duration_ms INTEGER,
  rag_gate TEXT, blocked TEXT, injection INTEGER,
  trace_json TEXT
);
CREATE INDEX IF NOT EXISTS turns_ts ON turns(ts);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data TEXT
);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
CREATE TABLE IF NOT EXISTS ip_day (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, day)
);
CREATE TABLE IF NOT EXISTS budget (
  period TEXT PRIMARY KEY,
  spent REAL NOT NULL DEFAULT 0
);
