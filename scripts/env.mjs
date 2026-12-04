// Loads KEY=VALUE lines from ./.env into process.env without printing anything.
// Existing environment variables win. Never log values from this file.
import { readFileSync } from "node:fs";

export function loadEnv(path = new URL("../.env", import.meta.url)) {
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
