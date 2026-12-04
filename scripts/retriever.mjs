// Node-side helper (dev server, eval harness): hybrid retriever when a key and fresh vectors exist.
import { readFileSync } from "node:fs";
import { Retriever } from "../src/rag.js";
import { KB } from "../src/kb.js";
import { openRouterEmbedder } from "../src/embed.js";

export function makeRetriever(apiKey) {
  if (!apiKey) return new Retriever();
  try {
    const v = JSON.parse(readFileSync(new URL("../src/kb-vectors.json", import.meta.url), "utf8"));
    if (v.ids.join() !== KB.map((c) => c.id).join()) return new Retriever();
    const embed = openRouterEmbedder({ apiKey });
    return new Retriever({ vectors: v.vectors, embed: (t) => embed(t, "q") });
  } catch { return new Retriever(); }
}
