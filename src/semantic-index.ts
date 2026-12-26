import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Ticket } from "./planning-types.ts";
import type {
  Embedder,
  IndexOptions,
  IndexResult,
  SemanticProjectHost,
  SemanticStatus,
} from "./semantic-api-types.ts";
import { cacheDir, openCache } from "./semantic-cache.ts";
import { getEmbedder } from "./embedder.ts";
import { ValidationError } from "./errors.ts";

const CHUNK_CHARS = 450;
const INDEX_FORMAT = 3;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const errorCode = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
export type SemanticSourceType =
  | "ticket"
  | "comment"
  | "goal"
  | "plan"
  | "decision";
export interface SemanticSource {
  type: SemanticSourceType;
  id: string;
  title: string;
  ticketId: string | null;
  chunks: string[];
}
export function modelOpt(
  p: Pick<SemanticProjectHost, "config">,
): { model?: string } {
  const semantic = p.config.semantic;
  return typeof semantic === "object" && semantic !== null &&
      "model" in semantic && typeof semantic.model === "string" &&
      semantic.model
    ? { model: semantic.model }
    : {};
}
/** Split at paragraph/sentence/word boundaries, with a hard maximum. */
export function splitText(text: unknown, max = CHUNK_CHARS): string[] {
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new ValidationError("Chunk size must be a positive integer");
  }
  const parts = String(text ?? "").replace(/\r\n/g, "\n").split(/\n\s*\n/).map(
    (s) => s.replace(/\s+/g, " ").trim(),
  ).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  const push = (s: string) => {
    if (s) out.push(s);
  };
  for (const p of parts) {
    const joined = (cur + " " + p).trim();
    if (joined.length <= max) {
      cur = joined;
      continue;
    }
    push(cur);
    cur = "";
    if (p.length <= max) {
      cur = p;
      continue;
    }
    let rest = p;
    while (rest.length > max) {
      let cut = rest.lastIndexOf(". ", max - 1);
      if (cut >= max * 0.5) cut++;
      else {
        cut = rest.lastIndexOf(" ", max);
        if (cut < max * 0.3 || cut === 0) cut = max;
      }
      push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    cur = rest;
  }
  push(cur);
  return out;
}
export async function projectSources(
  p: SemanticProjectHost,
): Promise<SemanticSource[]> {
  const tickets = await p.tickets.list({ limit: Infinity }),
    byId = new Map(tickets.map((t) => [t.id, t]));
  function pathOf(t: Ticket): string[] {
    const names: string[] = [], seen = new Set<string>();
    for (
      let cur = t.parentId ? byId.get(t.parentId) : undefined;
      cur && !seen.has(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    ) {
      seen.add(cur.id);
      names.unshift(cur.title);
    }
    return names;
  }
  const sources: SemanticSource[] = [];
  for (const t of tickets) {
    const header = [...pathOf(t), t.title].join(" › "), identity = t.title;
    const body = splitText(
      t.description,
      CHUNK_CHARS - Math.min(header.length, 200),
    ).map((b) => header + ": " + b);
    sources.push({
      type: "ticket",
      id: t.id,
      title: t.title,
      ticketId: t.id,
      chunks: [identity, ...body.filter((b) => b !== identity)],
    });
  }
  for (const c of await p.comments.list()) {
    const t = byId.get(c.ticketId),
      header = t ? `Comment on ${t.title}` : "Comment";
    sources.push({
      type: "comment",
      id: c.id,
      title: header,
      ticketId: c.ticketId,
      chunks: splitText(c.body, CHUNK_CHARS - 60).map((b) => header + ": " + b),
    });
  }
  for (
    const [kind, type] of [["goals", "goal"], ["plans", "plan"], [
      "decisions",
      "decision",
    ]] as const
  ) {
    for (const d of await p.documents.list(kind)) {
      const sections = String(d.body ?? "").split(/\n(?=#{1,6}\s)/),
        chunks: string[] = [];
      for (const s of sections) {
        const m = /^#{1,6}\s+(.*)\n?/.exec(s),
          heading = m ? m[1].trim() : "",
          text = m ? s.slice(m[0].length) : s;
        for (const b of splitText(text, CHUNK_CHARS - 80)) {
          chunks.push(d.title + (heading ? " › " + heading : "") + ": " + b);
        }
      }
      sources.push({
        type,
        id: d.id,
        title: d.title,
        ticketId: null,
        chunks: chunks.length ? chunks : [d.title],
      });
    }
  }
  return sources;
}
const sourceHash = (s: SemanticSource) =>
  hash(`format:${INDEX_FORMAT}\n${s.chunks.join("\n\u0000")}`);
function entries(s: SemanticSource): Array<[number, string]> {
  return [
    ...(s.type === "ticket" ? [[-1, s.chunks[0]] as [number, string]] : []),
    ...s.chunks.map((c, ord): [number, string] => [ord, c]),
  ];
}
const keyOf = (ord: number, text: string) =>
  ord === -1 ? hash("identity\u0000" + text) : hash(text);
const sourceKey = (type: string, id: string) => type + ":" + id;
function str(v: unknown): string {
  if (typeof v !== "string") throw new Error("Invalid semantic cache text");
  return v;
}
function count(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
    throw new Error("Invalid semantic cache count");
  }
  return v;
}
function nullable(v: unknown): string | null {
  return v === null ? null : str(v);
}
function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch { /* preserve original failure */ }
    throw e;
  }
}
export function validateVectors(
  value: unknown,
  n: number,
  dim: number,
): Float32Array[] {
  if (
    !Number.isSafeInteger(dim) || dim < 1 || !Array.isArray(value) ||
    value.length !== n
  ) throw new Error("Embedding response count or dimension mismatch");
  return value.map((v) => {
    if (
      !(v instanceof Float32Array) || v.length !== dim ||
      !v.every(Number.isFinite)
    ) throw new Error("Invalid embedding vector");
    return v;
  });
}
const running = new Map<string, Promise<IndexResult>>();
const scopeKey = (p: SemanticProjectHost) =>
  JSON.stringify([
    path.resolve(cacheDir(p.config.projectId)),
    path.resolve(p.root),
  ]);
/** Incremental derived index. Each deletion and batch is atomic; a failed batch never records its source hash. */
export async function updateIndex(
  p: SemanticProjectHost,
  { embedder, rebuild = false, onProgress }: IndexOptions = {},
  invalidate: (projectId: string, root: string, model: string) => void =
    () => {},
): Promise<IndexResult> {
  const key = scopeKey(p);
  const existing = running.get(key);
  if (existing) return existing;
  const job = (async () => {
    const e = embedder ?? await getEmbedder(modelOpt(p));
    if (
      !e.id || typeof e.id !== "string" || !Number.isSafeInteger(e.dim) ||
      e.dim < 1
    ) throw new ValidationError("Invalid embedder identity or dimension");
    const db = await openCache(p.config.projectId),
      root = path.resolve(p.root),
      model = e.id;
    db.prepare(
      `INSERT INTO index_state(root, model, status, started_at) VALUES(?, ?, 'indexing', ?) ON CONFLICT(root, model) DO UPDATE SET status='indexing', started_at=excluded.started_at, error=NULL`,
    ).run(root, model, new Date().toISOString());
    try {
      // Each committed change advances the cache generation in the same transaction.
      // An interrupted process cannot leave a valid-looking stale vector snapshot.
      const advance = () =>
        db.prepare(
          "UPDATE index_state SET generation=generation+1 WHERE root=? AND model=?",
        ).run(root, model);
      invalidate(p.config.projectId, root, model);
      if (rebuild) {
        transaction(db, () => {
          db.prepare("DELETE FROM chunks WHERE root=? AND model=?").run(
            root,
            model,
          );
          db.prepare("DELETE FROM sources WHERE root=? AND model=?").run(
            root,
            model,
          );
          advance();
        });
      }
      const sources = await projectSources(p);
      const known = new Map(
        db.prepare(
          "SELECT source_type, source_id, content_hash FROM sources WHERE root=? AND model=?",
        ).all(root, model).map(
          (r) => [sourceKey(str(r.source_type), str(r.source_id)), {
            type: str(r.source_type),
            id: str(r.source_id),
            hash: str(r.content_hash),
          }],
        ),
      );
      const wanted = new Set(sources.map((s) => sourceKey(s.type, s.id)));
      let changed = 0, embedded = 0;
      const delChunks = db.prepare(
        "DELETE FROM chunks WHERE root=? AND model=? AND source_type=? AND source_id=?",
      );
      const delSource = db.prepare(
        "DELETE FROM sources WHERE root=? AND model=? AND source_type=? AND source_id=?",
      );
      for (const [k, v] of known) {
        if (!wanted.has(k)) {
          transaction(db, () => {
            delChunks.run(root, model, v.type, v.id);
            delSource.run(root, model, v.type, v.id);
            advance();
          });
          changed++;
        }
      }
      const hasVec = db.prepare(
        "SELECT 1 FROM embeddings WHERE model=? AND text_hash=?",
      );
      const putVec = db.prepare(
        "INSERT OR IGNORE INTO embeddings(model, text_hash, vector) VALUES(?, ?, ?)",
      );
      const putChunk = db.prepare(
        "INSERT INTO chunks(root, model, source_type, source_id, ord, text_hash, text, title, ticket_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      const putSource = db.prepare(
        "INSERT INTO sources(root, model, source_type, source_id, content_hash) VALUES(?, ?, ?, ?, ?) ON CONFLICT(root, model, source_type, source_id) DO UPDATE SET content_hash=excluded.content_hash",
      );
      const todo = sources.filter((s) =>
        known.get(sourceKey(s.type, s.id))?.hash !== sourceHash(s)
      );
      for (let i = 0; i < todo.length; i += 32) {
        const batch = todo.slice(i, i + 32),
          pending = new Map<string, { text: string; identity: boolean }>();
        for (const s of batch) {
          for (const [ord, c] of entries(s)) {
            const k = keyOf(ord, c);
            if (!pending.has(k) && !hasVec.get(model, k)) {
              pending.set(k, { text: c, identity: ord === -1 });
            }
          }
        }
        const docs = [...pending].filter(([, v]) => !v.identity),
          ids = [...pending].filter(([, v]) => v.identity);
        const docVecs = docs.length
          ? validateVectors(
            await e.embed(docs.map(([, v]) => v.text)),
            docs.length,
            e.dim,
          )
          : [];
        const idVecs = ids.length
          ? validateVectors(
            await e.embed(ids.map(([, v]) => v.text), { query: true }),
            ids.length,
            e.dim,
          )
          : [];
        const texts = [...docs, ...ids], vecs = [...docVecs, ...idVecs];
        transaction(db, () => {
          texts.forEach(([k], j) => {
            const v = vecs[j];
            putVec.run(
              model,
              k,
              Buffer.from(v.buffer, v.byteOffset, v.byteLength),
            );
          });
          for (const s of batch) {
            delChunks.run(root, model, s.type, s.id);
            for (const [ord, c] of entries(s)) {
              putChunk.run(
                root,
                model,
                s.type,
                s.id,
                ord,
                keyOf(ord, c),
                c,
                s.title,
                s.ticketId,
              );
            }
            putSource.run(root, model, s.type, s.id, sourceHash(s));
          }
          advance();
        });
        invalidate(p.config.projectId, root, model);
        embedded += texts.length;
        changed += batch.length;
        onProgress?.({
          done: Math.min(i + 32, todo.length),
          total: todo.length,
        });
      }
      const counts = db.prepare(
        "SELECT (SELECT count(*) FROM sources WHERE root=? AND model=?) AS s, (SELECT count(*) FROM chunks WHERE root=? AND model=?) AS c",
      ).get(root, model, root, model);
      const s = count(counts?.s), c = count(counts?.c);
      db.prepare(
        `UPDATE index_state SET status='ready', finished_at=?, sources=?, chunks=? WHERE root=? AND model=?`,
      ).run(new Date().toISOString(), s, c, root, model);
      invalidate(p.config.projectId, root, model);
      return { changed, embedded, sources: s, chunks: c, model: e.model };
    } catch (err) {
      try {
        db.prepare(
          "UPDATE index_state SET status='error', error=? WHERE root=? AND model=?",
        ).run(message(err), root, model);
      } catch { /* original error */ }
      invalidate(p.config.projectId, root, model);
      throw err;
    }
  })();
  running.set(key, job);
  try {
    return await job;
  } finally {
    if (running.get(key) === job) running.delete(key);
  }
}
export async function semanticStatus(
  p: SemanticProjectHost,
  { load = false } = {},
): Promise<SemanticStatus> {
  let embedder: Embedder | null;
  try {
    embedder = load ? await getEmbedder(modelOpt(p)) : null;
  } catch (e) {
    return { available: false, reason: message(e), mode: "keyword" };
  }
  try {
    const key = scopeKey(p),
      missing = () => ({
        available: false,
        reason:
          "The semantic index has not been built yet (plantool index update).",
        mode: "keyword" as const,
        indexing: running.has(key),
      });
    // A keyword/status read must not create SQLite files on a fresh checkout.
    try {
      await fs.stat(path.join(cacheDir(p.config.projectId), "db.sqlite"));
    } catch (e) {
      if (errorCode(e) === "ENOENT") return missing();
      throw e;
    }
    const db = await openCache(p.config.projectId);
    const rows = db.prepare("SELECT * FROM index_state WHERE root=?").all(
      path.resolve(p.root),
    );
    const row = embedder
      ? rows.find((r) => r.model === embedder?.id)
      : rows.sort((a, b) =>
        String(b.finished_at).localeCompare(String(a.finished_at))
      )[0];
    if (!row) return missing();
    const status = str(row.status),
      generation = count(row.generation),
      finishedAt = nullable(row.finished_at);
    const available = status === "ready" ||
      (generation > 0 && finishedAt !== null && status === "indexing");
    return {
      available,
      mode: available && generation > 0 ? "hybrid" : "keyword",
      status,
      generation,
      sources: count(row.sources),
      chunks: count(row.chunks),
      finishedAt,
      error: nullable(row.error),
      indexing: running.has(key) || status === "indexing",
      model: embedder?.model,
    };
  } catch (e) {
    return {
      available: false,
      reason: "Cache database unavailable: " + message(e),
      mode: "keyword",
    };
  }
}
