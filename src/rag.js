// Lightweight hybrid Arabic/English retrieval that runs fully inside the Worker.
// BM25 on words + BM25 on character 4-grams, optionally fused with dense vectors
// (cohere/embed-5-fast via OpenRouter, chunk vectors bundled) using reciprocal-rank fusion. A confidence gate decides
// whether anything is sent to the model at all.

import { tokenize, charNgrams, normalizeArabic, setEnglishVocab } from "./normalize.js";
import { KB, chunkText } from "./kb.js";

class BM25 {
  constructor(docs, k1 = 1.2, b = 0.75) {
    this.k1 = k1; this.b = b;
    this.docs = docs.map((terms) => {
      const tf = new Map();
      for (const t of terms) tf.set(t, (tf.get(t) || 0) + 1);
      return { tf, len: terms.length };
    });
    this.avgLen = this.docs.reduce((a, d) => a + d.len, 0) / Math.max(1, this.docs.length);
    this.df = new Map();
    for (const d of this.docs) for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.N = this.docs.length;
  }
  idf(t) {
    const df = this.df.get(t) || 0;
    return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
  }
  /** IDF-weighted share of the query's terms that appear in doc i (unknown terms count at max IDF). */
  coverage(queryTerms, i) {
    const uniq = [...new Set(queryTerms)];
    if (!uniq.length) return 0;
    const maxIdf = Math.log(1 + (this.N + 0.5) / 0.5);
    let hit = 0, all = 0;
    for (const t of uniq) {
      const w = this.df.has(t) ? this.idf(t) : maxIdf;
      all += w;
      if (this.docs[i].tf.has(t)) hit += w;
    }
    return all ? hit / all : 0;
  }
  scores(queryTerms) {
    const uniq = [...new Set(queryTerms)];
    return this.docs.map((d) => {
      let s = 0;
      for (const t of uniq) {
        const f = d.tf.get(t);
        if (!f) continue;
        s += this.idf(t) * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * d.len / this.avgLen));
      }
      return s;
    });
  }
}

function rankOf(scores) {
  const order = scores.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
  const ranks = new Map();
  order.forEach(([, i], r) => ranks.set(i, r + 1));
  return ranks;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

export class Retriever {
  /**
   * @param {object} opts
   * @param {Array} [opts.chunks]          knowledge-base chunks
   * @param {Array<number[]>} [opts.vectors] precomputed chunk embeddings (same order), optional
   * @param {(text:string)=>Promise<number[]>} [opts.embed] query embedder, optional
   */
  constructor({ chunks = KB, vectors = null, embed = null, denseFloor = 0.1, denseStrong = 0.15 } = {}) {
    // Cosine scales differ by embedding model; floors are calibrated on the seen sets (see CHANGELOG).
    this.denseFloor = denseFloor; this.denseStrong = denseStrong;
    this.chunks = chunks;
    this.vectors = vectors;
    this.embed = embed;
    const texts = chunks.map(chunkText);
    setEnglishVocab(chunks.flatMap((c) => String(c.en).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3)));
    this.wordIndex = new BM25(texts.map(tokenize));
    this.charIndex = new BM25(texts.map((t) => charNgrams(t, 4)));
  }

  /**
   * @returns {Promise<{query_raw, query_normalized, query_terms, candidates, selected, gate}>}
   */
  async search(query, { k = 3, maxSelected = 2, rrfK = 60, minFused = 0.028, minWordScore = 1.0, minCoverage = 0.3, strongWordScore = 3.5 } = {}) {
    const terms = tokenize(query);
    const wordScores = this.wordIndex.scores(terms);
    const charScores = this.charIndex.scores(charNgrams(query, 4));
    let denseScores = null;
    if (this.embed && this.vectors) {
      try {
        const qv = await this.embed(query);
        denseScores = this.vectors.map((v) => cosine(qv, v));
      } catch { denseScores = null; }
    }
    const rankings = [rankOf(wordScores), rankOf(charScores)];
    if (denseScores) rankings.push(rankOf(denseScores.map((s) => (s > this.denseFloor ? s : 0))));

    const fused = this.chunks.map((_, i) => rankings.reduce((acc, r) => acc + (r.has(i) ? 1 / (rrfK + r.get(i)) : 0), 0));
    const order = fused.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, k);

    const candidates = order.map(([s, i]) => ({
      id: this.chunks[i].id,
      section: this.chunks[i].section,
      fused: round(s),
      bm25_word: round(wordScores[i]),
      bm25_char: round(charScores[i]),
      dense: denseScores ? round(denseScores[i]) : null,
      coverage: round(this.wordIndex.coverage(terms, i))
    }));

    // Confidence gate: need a lexical (word) hit or strong agreement across signals.
    const selected = [];
    for (const c of candidates) {
      if (selected.length >= maxSelected) break;
      const strongLexical = c.bm25_word >= minWordScore && (c.coverage >= minCoverage || c.bm25_word >= strongWordScore);
      const strongDense = c.dense !== null && c.dense >= this.denseStrong;
      if (c.fused >= minFused && (strongLexical || strongDense)) selected.push(c.id);
    }
    return {
      query_raw: query,
      query_normalized: normalizeArabic(query),
      query_terms: terms,
      candidates,
      selected,
      gate: selected.length ? "pass" : "no_confident_match",
      signals: denseScores ? ["bm25_word", "bm25_char4", "dense"] : ["bm25_word", "bm25_char4"]
    };
  }

  chunkById(id) { return this.chunks.find((c) => c.id === id); }
}

function round(x) { return Math.round(x * 1000) / 1000; }
