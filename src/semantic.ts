import path from "node:path";
import { getEmbedder } from "./embedder.ts";

import {
  modelOpt,
  semanticStatus,
  updateIndex as updateSemanticIndex,
} from "./semantic-index.ts";
import { openCache } from "./semantic-cache.ts";
export { cacheDir, closeCaches, openCache } from "./semantic-cache.ts";
export { projectSources, semanticStatus, splitText } from "./semantic-index.ts";
import type { DatabaseSync } from "node:sqlite";
import type {
  Embedder,
  IndexOptions,
  SemanticProjectHost,
  SemanticSearchOptions,
  SemanticSearchResult,
  SimilarHit,
  SimilarOptions,
} from "./semantic-api-types.ts";
import type { HybridSearchResult } from "./semantic-read-types.ts";
import { type KeywordSearchType, SEARCH_TYPES } from "./keyword-search.ts";
import type { SemanticSourceType } from "./semantic-index.ts";
import { validateVectors } from "./semantic-index.ts";
interface IndexScope {
  root: string;
  config: { projectId: string };
}
interface VectorIdentity {
  id: string;
  dim: number;
}
interface VectorRow {
  source_type: SemanticSourceType;
  source_id: string;
  ord: number;
  text: string;
  title: string;
  ticket_id: string | null;
}
interface VectorIndex {
  generation: number;
  dim: number;
  matrix: Float32Array;
  rows: VectorRow[];
}
type RankedHit = SemanticSearchResult["hits"][number];
interface FusedHit {
  id: string;
  type: string;
  title: string;
  score: number;
  matchedBy: string[];
  similarity?: number;
  [field: string]: unknown;
}
const vectorCache = new WeakMap<DatabaseSync, Map<string, VectorIndex>>();
const invalidCache = () =>
  new Error(
    "Invalid semantic cache vector or metadata; remove the derived cache and rebuild",
  );
export function updateIndex(p: SemanticProjectHost, options?: IndexOptions) {
  return updateSemanticIndex(p, options);
}
function sourceType(v: unknown): v is KeywordSearchType {
  return SEARCH_TYPES.some((t) => t === v);
}
function validGeneration(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}
async function vectors(
  p: IndexScope,
  embedder: VectorIdentity,
): Promise<VectorIndex> {
  const root = path.resolve(p.root), key = JSON.stringify([root, embedder.id]);
  const db = await openCache(p.config.projectId);
  const gen =
    db.prepare("SELECT generation FROM index_state WHERE root=? AND model=?")
      .get(root, embedder.id)?.generation ?? 0;
  if (
    !validGeneration(gen) || !Number.isSafeInteger(embedder.dim) ||
    embedder.dim < 1
  ) throw invalidCache();
  let cache = vectorCache.get(db);
  if (!cache) {
    cache = new Map();
    vectorCache.set(db, cache);
  }
  const hit = cache.get(key);
  if (hit && hit.generation === gen && hit.dim === embedder.dim) return hit;
  const raw = db.prepare(
    `SELECT c.source_type, c.source_id, c.ord, c.text, c.title, c.ticket_id, e.vector FROM chunks c LEFT JOIN embeddings e ON e.model=c.model AND e.text_hash=c.text_hash WHERE c.root=? AND c.model=? ORDER BY c.source_type,c.source_id,c.ord`,
  ).all(root, embedder.id);
  const dim = embedder.dim, matrix = new Float32Array(raw.length * dim);
  const rows = raw.map((r, i): VectorRow => {
    const { source_type, source_id, ord, text, title, ticket_id, vector } = r;
    if (
      !sourceType(source_type) || typeof source_id !== "string" ||
      typeof ord !== "number" || !Number.isSafeInteger(ord) || ord < -1 ||
      typeof text !== "string" || typeof title !== "string" ||
      (ticket_id !== null && typeof ticket_id !== "string") ||
      !(vector instanceof Uint8Array) || vector.byteLength !== dim * 4
    ) throw invalidCache();
    const decoded = new Float32Array(new Uint8Array(vector).buffer);
    if (!decoded.every(Number.isFinite)) throw invalidCache();
    matrix.set(decoded, i * dim);
    return { source_type, source_id, ord, text, title, ticket_id };
  });
  const value = { generation: gen, dim, matrix, rows };
  cache.set(key, value);
  return value;
}
function scoreAll(index: VectorIndex, q: Float32Array) {
  const { matrix, dim, rows } = index, out = new Float32Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    let s = 0;
    const o = i * dim;
    for (let d = 0; d < dim; d++) s += matrix[o + d] * q[d];
    out[i] = s;
  }
  return out;
}
function bestPerSource(
  index: VectorIndex,
  scores: Float32Array,
  filter: (row: VectorRow) => boolean = () => true,
) {
  const best = new Map<string, RankedHit>();
  index.rows.forEach((r, i) => {
    if (!filter(r)) return;
    const k = `${r.source_type}:${r.source_id}`;
    const cur = best.get(k);
    if (!cur || scores[i] > cur.score) {
      best.set(k, {
        type: r.source_type,
        id: r.source_id,
        title: r.title,
        ticketId: r.ticket_id,
        snippet: r.text,
        score: scores[i],
      });
    }
  });
  return [...best.values()].sort((a, b) =>
    b.score - a.score || a.title.localeCompare(b.title) ||
    a.type.localeCompare(b.type) || a.id.localeCompare(b.id)
  );
}

/** Pure semantic ranking of a query. */
export async function semanticSearch(
  p: SemanticProjectHost,
  query: string,
  { types, limit = 50, embedder }: SemanticSearchOptions = {},
): Promise<SemanticSearchResult> {
  const q = String(query ?? "").trim();
  if (!q) {
    throw Object.assign(new Error("Search query is required"), {
      code: "VALIDATION",
    });
  }
  embedder ??= await getEmbedder(modelOpt(p));
  const index = await vectors(p, embedder);
  const [qv] = validateVectors(
    await embedder.embed([q], { query: true }),
    1,
    embedder.dim,
  );
  const wanted = types?.length ? new Set(types) : null;
  return {
    generation: index.generation,
    hits: bestPerSource(
      index,
      scoreAll(index, qv),
      (r) => r.ord >= 0 && (!wanted || wanted.has(r.source_type)),
    ).slice(0, limit),
  };
}

/**
 * Hybrid search: reciprocal rank fusion of keyword and semantic rankings (k = 60), deterministic
 * tie-breaks. Falls back to keyword ranking with an explanation when the semantic side is unavailable.
 */
export async function hybridSearch(
  p: SemanticProjectHost,
  query: string,
  { types, embedder }: Omit<SemanticSearchOptions, "limit"> = {},
): Promise<HybridSearchResult> {
  const keyword = await p.search(query, {
    types: types?.map((t) => {
      if (!sourceType(t)) {
        throw Object.assign(new Error("Invalid search type"), {
          code: "VALIDATION",
        });
      }
      return t;
    }),
  });
  let semantic: SemanticSearchResult | null = null,
    reason: string | null = null;
  try {
    const st = await semanticStatus(p);
    if ((!st.generation || !st.available) && !embedder) {
      throw new Error(st.reason ?? "Semantic index not built yet");
    }
    semantic = await semanticSearch(p, query, { types, embedder, limit: 100 });
  } catch (e) {
    reason = e instanceof Error ? e.message : String(e);
  }
  if (!semantic) {
    return {
      mode: "keyword",
      fallbackReason: reason,
      generation: null,
      hits: keyword.map((h) => ({ ...h, matchedBy: ["keyword"] })),
    };
  }
  const K = 60, fused = new Map<string, FusedHit>();
  keyword.forEach((h, i) =>
    fused.set(`${h.type}:${h.id}`, {
      ...h,
      score: 1 / (K + i + 1),
      matchedBy: ["keyword"],
    })
  );
  semantic.hits.forEach((h, i) => {
    if (h.score < 0.25) return; // too weak to count as a semantic match
    const k = `${h.type}:${h.id}`, cur = fused.get(k), add = 1 / (K + i + 1);
    if (cur) {
      cur.score += add;
      cur.matchedBy.push("semantic");
      cur.similarity = h.score;
    } else {fused.set(k, {
        id: h.id,
        type: h.type,
        title: h.title,
        ticketId: h.ticketId ?? undefined,
        snippet: h.snippet,
        similarity: h.score,
        score: add,
        matchedBy: ["semantic"],
      });}
  });
  const hits = [...fused.values()].sort((a, b) =>
    b.score - a.score || String(a.title).localeCompare(String(b.title)) ||
    a.type.localeCompare(b.type) || a.id.localeCompare(b.id)
  );
  return { mode: "hybrid", generation: semantic.generation, hits };
}

/** Tickets whose text is close to the given ticket; ancestors and descendants are excluded. */
// Calibrated on the first plan of this repository (a planted duplicate scored z 3.7, related siblings up to 3.0) and checked on the
// fixture plan of bench/search-eval.mjs (PLAN-7): plain z reaches 3.5 for 6% of related pairs and 0% of unrelated ones.
export const OVERLAP_Z = 3.5;
/** How far each score stands above the mean of all scores, in standard deviations. */
export function strengths(values: number[]) {
  const n = values.length || 1;
  const mean = values.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(values.reduce((s, x) => s + (x - mean) ** 2, 0) / n) ||
    1;
  return values.map((x) => (x - mean) / sd);
}
export async function similarTickets(
  p: SemanticProjectHost,
  ticketRef: string,
  { limit = 5, minScore = 0, minStrength = -Infinity, embedder }:
    SimilarOptions = {},
): Promise<SimilarHit[]> {
  const id = await p.resolveTicket(ticketRef);
  embedder ??= await getEmbedder(modelOpt(p));
  const index = await vectors(p, embedder);
  const mine = index.rows.map((r, i) => [r, i] as const).filter(([r]) =>
    r.source_type === "ticket" && r.source_id === id && r.ord === -1
  );
  if (!mine.length) {
    throw Object.assign(
      new Error("This ticket is not indexed yet; run plantool index update"),
      { code: "NOT_INDEXED" },
    );
  }
  const tickets = await p.tickets.list({ limit: Infinity });
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const lineage = new Set([id]);
  for (let cur = byId.get(id)?.parentId; cur; cur = byId.get(cur)?.parentId) {
    if (lineage.has(cur)) break;
    lineage.add(cur);
  }
  const stack = [id];
  while (stack.length) {
    const x = stack.pop()!;
    for (const t of tickets) {
      if (t.parentId === x && !lineage.has(t.id)) {
        lineage.add(t.id);
        stack.push(t.id);
      }
    }
  }
  const best = new Map<string, number>();
  for (const [, i] of mine) {
    const q = index.matrix.subarray(i * index.dim, (i + 1) * index.dim);
    const scores = scoreAll(index, q);
    index.rows.forEach((r, j) => {
      if (
        r.source_type !== "ticket" || r.ord !== -1 || lineage.has(r.source_id)
      ) return;
      const cur = best.get(r.source_id) ?? 0;
      if (scores[j] > cur) best.set(r.source_id, scores[j]);
    });
  }
  const rels = (await p.relations.list(id)).map((r) =>
    [r.sourceId === id ? r.targetId : r.sourceId, r.type] as const
  );
  const linked = new Map(rels);
  // Models differ in how they spread scores, so "likely overlap" is judged relative to this ticket's
  // own distribution: how many standard deviations a candidate stands above the mean of all others.
  // `robust` (median and MAD, the create hint's measure) is reported beside it; see bench/search-eval.mjs and PLAN-7.
  const values = [...best.values()],
    z = strengths(values),
    rz = robustStrengths(values);
  return [...best].map(([tid, score], i) => [tid, score, z[i], rz[i]] as const)
    .filter(([, s, z]) => s >= minScore && z >= minStrength).sort((a, b) =>
      b[1] - a[1] || a[0].localeCompare(b[0])
    ).slice(0, limit)
    .map(([tid, score, z, rz]) => {
      const t = byId.get(tid);
      return {
        id: tid,
        key: p.ticketKey(t),
        title: t?.title,
        status: t?.status,
        score: Math.round(score * 1000) / 1000,
        strength: Math.round(z * 100) / 100,
        robust: Math.round(rz * 100) / 100,
        likelyOverlap: z >= OVERLAP_Z && !linked.has(tid),
        relation: linked.get(tid) ?? null,
      };
    });
}

/**
 * Tickets close in meaning to a free-text idea, before a ticket exists. Compares the query with each ticket's
 * identity vector (the same symmetric embedding that similarTickets uses). Nothing is excluded.
 */
export async function similarToText(
  p: SemanticProjectHost,
  text: string,
  { limit = 5, minScore = 0, minStrength = -Infinity, embedder }:
    SimilarOptions = {},
): Promise<SimilarHit[]> {
  const q = String(text ?? "").trim();
  if (!q) {
    throw Object.assign(new Error("Text is required"), { code: "VALIDATION" });
  }
  embedder ??= await getEmbedder(modelOpt(p));
  const index = await vectors(p, embedder);
  const [qv] = validateVectors(
    await embedder.embed([q], { query: true }),
    1,
    embedder.dim,
  );
  const scores = scoreAll(index, qv);
  const entries = index.rows.map((r, j) => [r, j] as const).filter(([r]) =>
    r.source_type === "ticket" && r.ord === -1
  ).map(([r, j]) => [r.source_id, scores[j]] as const);
  const values = entries.map(([, s]) => s),
    z = strengths(values),
    rz = robustStrengths(values);
  const tickets = await p.tickets.list({ limit: Infinity });
  const byId = new Map(tickets.map((t) => [t.id, t]));
  return entries.map(([tid, score], i) => [tid, score, z[i], rz[i]] as const)
    .filter(([, s, z]) => s >= minScore && z >= minStrength)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit)
    .map(([tid, score, z, rz]) => {
      const t = byId.get(tid);
      return {
        id: tid,
        key: p.ticketKey(t),
        title: t?.title,
        status: t?.status,
        score: Math.round(score * 1000) / 1000,
        strength: Math.round(z * 100) / 100,
        robust: Math.round(rz * 100) / 100,
        likelyOverlap: z >= OVERLAP_Z,
        relation: null,
      };
    });
}

// The create hint asks a wider question than `likelyOverlap`: is anything related at all? Related tickets often come
// in groups (the parts of a header), and a group raises the mean and the deviation until none of its members
// stands out. Median and median absolute deviation ignore the group. Checked with multilingual-e5-small on 20 unrelated
// titles: related tickets reached 3.8-5.0 whether one or four were present, unrelated ones stayed below 2.5
// (plain z dropped from 3.6 to 2.3 with four related tickets; a fixed 0.86 flagged unrelated short titles).
export const HINT_STRENGTH = 3.5;
export const MIN_HINT_POPULATION = 10;
/** How far each score stands above the median, in robust standard deviations (1.4826 x median absolute deviation). */
export function robustStrengths(values: number[]) {
  const median = (a: number[]) => {
    const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0;
  };
  const mid = median(values),
    mad = median(values.map((x) => Math.abs(x - mid))) * 1.4826;
  return values.map((x) => (mad ? (x - mid) / mad : 0));
}

/**
 * Tickets that stand out as close in meaning to a new ticket, without a stored index: suited to small and medium projects.
 * A candidate counts when it stands HINT_STRENGTH robust deviations above the median of all candidates. Absolute scores
 * are not comparable between models, so there is no fixed threshold.
 * Returns [] when the model is not available or the project has fewer than MIN_HINT_POPULATION other tickets (too few
 * to say what "usual" is), so callers can always fall back to keyword hints. This is a hint, not a decision.
 */
interface HintTicket {
  title: string;
  description?: string;
}
interface HintProject {
  root?: string;
  config: Record<string, unknown> & { projectId?: string };
}
type HintEmbedder =
  & Pick<Embedder, "embed">
  & Partial<Pick<Embedder, "id" | "dim">>;
interface HintOptions {
  limit?: number;
  minStrength?: number;
  minPopulation?: number;
  maxTickets?: number;
  embedder?: HintEmbedder;
}
function unavailable(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e &&
    e.code === "SEMANTIC_UNAVAILABLE";
}
export async function relatedByEmbedding<T extends HintTicket & { id: string }>(
  p: HintProject,
  ticket: HintTicket,
  others: T[],
  {
    limit = 3,
    minStrength = HINT_STRENGTH,
    minPopulation = MIN_HINT_POPULATION,
    maxTickets = 2000,
    embedder,
  }: HintOptions = {},
): Promise<{ ticket: T; score: number; strength: number }[]> {
  if (others.length < minPopulation || others.length > maxTickets) return [];
  try {
    embedder ??= await getEmbedder(modelOpt(p));
  } catch (e) {
    if (unavailable(e)) return [];
    throw e;
  }
  const textOf = (x: HintTicket) =>
    [x.title, x.description].filter(Boolean).join("\n").slice(0, 600);
  // With a semantic index, the other tickets' identity vectors (titles) are already stored: reuse them and embed only
  // the new ticket and any ticket the index does not know yet. Without an index every ticket is embedded as before.
  let stored = new Map<string, Float32Array>();
  try {
    if (p.root && p.config.projectId && embedder.id && embedder.dim) {
      stored = await identityVectors({
        root: p.root,
        config: { projectId: p.config.projectId },
      }, { id: embedder.id, dim: embedder.dim });
    }
  } catch { /* use fresh embeddings */ }
  const useIndex = stored.size > 0;
  const textOfNew = useIndex ? ((x: HintTicket) => x.title ?? "") : textOf;
  const missing = useIndex ? others.filter((x) => !stored.has(x.id)) : others;
  let vectors: Float32Array[];
  try {
    const result = await embedder.embed([
      textOfNew(ticket),
      ...missing.map(textOfNew),
    ], { query: true });
    vectors = validateVectors(
      result,
      missing.length + 1,
      embedder.dim ?? result[0]?.length ?? 0,
    );
  } catch (e) {
    if (unavailable(e)) return [];
    throw e;
  }
  const fresh = new Map(missing.map((x, i) => [x.id, vectors[i + 1]] as const));
  const cos = (a: Float32Array, b: Float32Array) => {
    let d = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
      d += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return na && nb ? d / Math.sqrt(na * nb) : 0;
  };
  const vecOf = (x: T) => {
    const v = stored.get(x.id) ?? fresh.get(x.id);
    if (!v || v.length !== vectors[0].length) throw invalidCache();
    return v;
  };
  const scores = others.map((x) => cos(vectors[0], vecOf(x)));
  const z = robustStrengths(scores);
  return others.map((x, i) => ({ ticket: x, score: scores[i], strength: z[i] }))
    .filter((r) => r.strength >= minStrength).sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Identity vectors (ticket titles) stored by the index, keyed by ticket id. Empty when the index has none for this model. */
async function identityVectors(p: IndexScope, embedder: VectorIdentity) {
  const index = await vectors(p, embedder);
  const out = new Map<string, Float32Array>();
  index.rows.forEach((r, i) => {
    if (r.source_type === "ticket" && r.ord === -1) {
      out.set(
        r.source_id,
        index.matrix.subarray(i * index.dim, (i + 1) * index.dim),
      );
    }
  });
  return out;
}
