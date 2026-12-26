import fs from "node:fs/promises";
import path from "node:path";
import { registryHome } from "./registry.ts";
import { checkId } from "./storage-primitives.ts";
import { isRepairableCacheError } from "./sqlite-errors.ts";
import type { DatabaseSync } from "node:sqlite";

/** Derived cache only. Canonical project records remain in Git-tracked .plan/. */
const SCHEMA_VERSION = 1;
export function cacheDir(projectId: string): string {
  checkId(projectId);
  return path.join(registryHome(), "cache", projectId);
}
const dbs = new Map<string, DatabaseSync>();
const openingDbs = new Map<string, Promise<DatabaseSync>>();
let generation = 0;
function errorCode(e: unknown): unknown {
  return typeof e === "object" && e !== null && "code" in e
    ? e.code
    : undefined;
}
/** SQLite is a built-in loaded only when the optional index is used. */
export async function openCache(projectId: string): Promise<DatabaseSync> {
  const dir = path.resolve(cacheDir(projectId));
  const existing = dbs.get(dir);
  if (existing) return existing;
  const pending = openingDbs.get(dir);
  if (pending) return pending;
  const epoch = generation;
  const opening = (async () => {
    const { DatabaseSync } = await import("node:sqlite");
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, "db.sqlite");
    const open = (): DatabaseSync => {
      const db = new DatabaseSync(file);
      try {
        db.exec(
          "PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;",
        );
        db.exec(
          `CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
          CREATE TABLE IF NOT EXISTS embeddings(model TEXT NOT NULL, text_hash TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY(model, text_hash));
          CREATE TABLE IF NOT EXISTS sources(root TEXT NOT NULL, model TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT NOT NULL, content_hash TEXT NOT NULL, PRIMARY KEY(root, model, source_type, source_id));
          CREATE TABLE IF NOT EXISTS chunks(root TEXT NOT NULL, model TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT NOT NULL, ord INTEGER NOT NULL, text_hash TEXT NOT NULL, text TEXT NOT NULL, title TEXT NOT NULL, ticket_id TEXT, PRIMARY KEY(root, model, source_type, source_id, ord));
          CREATE TABLE IF NOT EXISTS index_state(root TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 0, started_at TEXT, finished_at TEXT, error TEXT, sources INTEGER DEFAULT 0, chunks INTEGER DEFAULT 0, PRIMARY KEY(root, model));`,
        );
        const v = db.prepare("SELECT value FROM meta WHERE key='schema'").get();
        if (!v) {
          db.prepare("INSERT INTO meta(key, value) VALUES('schema', ?)").run(
            String(SCHEMA_VERSION),
          );
        } else if (Number(v.value) !== SCHEMA_VERSION) {
          throw Object.assign(new Error("schema changed"), { code: "SCHEMA" });
        }
        db.prepare("SELECT count(*) AS n FROM chunks").get();
        return db;
      } catch (e) {
        try {
          db.close();
        } catch { /* release Windows handles before recovery */ }
        throw e;
      }
    };
    let db: DatabaseSync;
    try {
      db = open();
    } catch (e) {
      // Busy, permission and unrelated I/O errors must never quarantine data.
      if (!isRepairableCacheError(e)) throw e;
      const stamp = Date.now();
      for (const ext of ["-wal", "-shm", ""]) {
        try {
          await fs.rename(file + ext, file + ext + ".broken-" + stamp);
        } catch (moveError) {
          if (errorCode(moveError) !== "ENOENT") throw moveError;
        }
      }
      db = open();
    }
    if (epoch !== generation) {
      db.close();
      throw new Error("Semantic cache was closed while opening");
    }
    dbs.set(dir, db);
    return db;
  })();
  openingDbs.set(dir, opening);
  try {
    return await opening;
  } finally {
    if (openingDbs.get(dir) === opening) openingDbs.delete(dir);
  }
}
export function closeCaches(): void {
  generation++;
  for (const db of dbs.values()) {
    try {
      db.close();
    } catch { /* already closed */ }
  }
  dbs.clear();
}
