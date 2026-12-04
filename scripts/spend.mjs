// Prints OpenRouter usage for the key in .env (never the key itself).
import { loadEnv } from "./env.mjs";
loadEnv();
const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${process.env.LLM_API_KEY}` } });
const j = (await r.json()).data || {};
console.log(JSON.stringify({ usage_usd: j.usage, limit_usd: j.limit, limit_remaining_usd: j.limit_remaining }));
