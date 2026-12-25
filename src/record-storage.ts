// Canonical Git-tracked JSON record IO. No storage engines, external packages or
// project API dependencies. Kept separate from higher-level ticket validation.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ConflictError,
  NotFoundError,
  PlanError,
  StorageError,
  UnsupportedSchemaVersionError,
  ValidationError,
} from "./errors.ts";
import {
  assertSafePath,
  canonical,
  checkId,
  exists,
  hash,
  idPath,
} from "./storage-primitives.ts";

export interface CanonicalRecord extends Record<string, unknown> {
  schemaVersion: 1;
  id: string;
}
interface CacheEntry {
  stamp: string;
  value: readonly unknown[];
}
export interface RecordStorageHost {
  dir: string;
  cache?: Map<string, CacheEntry> | null;
}
export interface RevisionedRecord {
  value: CanonicalRecord;
  revision: string;
}
export interface WriteRecordOptions {
  expectedRevision?: string;
  create?: boolean;
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const errorCode = (error: unknown): unknown =>
  isRecord(error) ? error.code : undefined;
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export async function readJson(file: string): Promise<RevisionedRecord> {
  try {
    const text = await fs.readFile(file, "utf8");
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) {
      throw new ValidationError(
        `Invalid JSON at ${file}: record must be an object`,
        { path: file },
      );
    }
    if (value.schemaVersion !== 1) {
      throw new UnsupportedSchemaVersionError(
        `Unsupported record schema version in ${
          path.relative(process.cwd(), file)
        }`,
      );
    }
    const expected = path.basename(file, ".json");
    if (value.id !== expected) {
      throw new ValidationError(`Record id does not match filename: ${file}`, {
        expected,
        actual: value.id,
      });
    }
    // The base schema and filename identity have been validated; domain
    // validators remain responsible for record-specific fields and UUIDs.
    return { value: value as CanonicalRecord, revision: hash(text) };
  } catch (e) {
    if (e instanceof PlanError) throw e;
    if (errorCode(e) === "ENOENT") {
      throw new NotFoundError(
        `Record not found: ${path.basename(file, ".json")}`,
        { id: path.basename(file, ".json") },
      );
    }
    throw new ValidationError(`Invalid JSON at ${file}: ${errorMessage(e)}`, {
      path: file,
    });
  }
}
export async function writeJson<T extends CanonicalRecord>(
  p: RecordStorageHost,
  folder: string,
  record: T,
  { expectedRevision, create = false }: WriteRecordOptions = {},
): Promise<T> {
  checkId(record.id);
  if (record.schemaVersion !== 1) {
    throw new UnsupportedSchemaVersionError(
      `Unsupported record schema version: ${record.schemaVersion}`,
    );
  }
  const file = idPath(path.join(p.dir, folder), record.id);
  await assertSafePath(p.dir, path.dirname(file));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await assertSafePath(p.dir, file);
  if (create) {
    try {
      await fs.writeFile(file, canonical(record), { flag: "wx" });
    } catch (e) {
      if (errorCode(e) === "EEXIST") {
        throw new ConflictError(`Record already exists: ${record.id}`);
      }
      throw new StorageError(errorMessage(e));
    }
    return record;
  }
  const current = await readJson(file);
  if (expectedRevision && expectedRevision !== current.revision) {
    throw new ConflictError(`Record changed since it was read: ${record.id}`, {
      id: record.id,
    });
  }
  const temp = `${file}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temp, canonical(record), { flag: "wx" });
    // Recheck the revision immediately before replacing. The ticket API
    // also holds its existing project/worktree lock; this is not a distributed CAS.
    await assertSafePath(p.dir, file);
    if (
      expectedRevision && (await readJson(file)).revision !== expectedRevision
    ) {
      throw new ConflictError(
        `Record changed since it was read: ${record.id}`,
        { id: record.id },
      );
    }
    await fs.rename(temp, file);
  } catch (e) {
    await fs.rm(temp, { force: true }).catch(() => {});
    if (e instanceof PlanError) throw e;
    throw new StorageError(
      `Could not atomically write ${file}: ${errorMessage(e)}`,
    );
  }
  return record;
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const x of Object.values(value)) deepFreeze(x);
  }
  return value;
}
/** Cache stamp includes physical file identity and ctime: Git/atomic renames
 * may replace a same-size file while preserving its original mtime. */
export async function folderStamp(
  p: RecordStorageHost,
  folder: string,
  ext: string,
): Promise<{ stamp: string; files: string[] }> {
  const base = path.join(p.dir, folder);
  await assertSafePath(p.dir, base);
  if (!await exists(base)) return { stamp: "missing", files: [] };
  const files: string[] = [], parts: string[] = [];
  for (
    const shard of (await fs.readdir(base, { withFileTypes: true })).filter(
      (x) => x.isDirectory(),
    ).sort((a, b) => a.name.localeCompare(b.name))
  ) {
    const shardPath = path.join(base, shard.name);
    await assertSafePath(p.dir, shardPath);
    const entries = (await fs.readdir(shardPath, { withFileTypes: true }))
      .filter((x) => x.name.endsWith(ext)).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
    const stats = await Promise.all(
      entries.map((e) => fs.lstat(path.join(shardPath, e.name))),
    );
    entries.forEach((e, i) => {
      const st = stats[i];
      files.push(path.join(shardPath, e.name));
      parts.push(
        `${shard.name}/${e.name}:${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}:${
          st.isFile() ? "f" : "x"
        }`,
      );
    });
  }
  return { stamp: parts.join("|"), files };
}
/** A cache key belongs to a single typed caller/folder/extension. Return a
 * disposable list but immutable cached record objects; do not cache changes mid-load. */
export async function cached<T>(
  p: RecordStorageHost,
  key: string,
  folder: string,
  ext: string,
  load: () => Promise<T[]>,
): Promise<T[]> {
  if (!p.cache) return load();
  const { stamp } = await folderStamp(p, folder, ext);
  const hit = p.cache.get(key);
  if (hit && hit.stamp === stamp) return [...hit.value] as T[];
  const value = await load();
  const after = await folderStamp(p, folder, ext);
  if (after.stamp === stamp) {
    p.cache.set(key, { stamp, value: deepFreeze(value) });
  } else p.cache.delete(key);
  return [...value];
}
export async function listJson(
  p: RecordStorageHost,
  folder: string,
): Promise<CanonicalRecord[]> {
  return cached(
    p,
    `json:${folder}`,
    folder,
    ".json",
    () => listJsonUncached(p, folder),
  );
}
async function listJsonUncached(
  p: RecordStorageHost,
  folder: string,
): Promise<CanonicalRecord[]> {
  const base = path.join(p.dir, folder);
  await assertSafePath(p.dir, base);
  if (!await exists(base)) return [];
  const files: string[] = [];
  for (
    const shard of (await fs.readdir(base, { withFileTypes: true })).filter(
      (x) => x.isDirectory(),
    ).sort((a, b) => a.name.localeCompare(b.name))
  ) {
    const shardPath = path.join(base, shard.name);
    await assertSafePath(p.dir, shardPath);
    for (
      const entry of (await fs.readdir(shardPath, { withFileTypes: true }))
        .filter((x) => x.name.endsWith(".json")).sort((a, b) =>
          a.name.localeCompare(b.name)
        )
    ) {
      const file = path.join(shardPath, entry.name);
      if (entry.isSymbolicLink() || !entry.isFile()) {
        throw new ValidationError(
          `Canonical record is not a regular file: ${file}`,
        );
      }
      files.push(file);
    }
  }
  const out: CanonicalRecord[] = [];
  for (let i = 0; i < files.length; i += 128) {
    const batch = await Promise.all(files.slice(i, i + 128).map(readJson));
    out.push(...batch.map((record) => record.value));
  }
  return out;
}
/** Legacy internal generic store, also used by the design API. */
export const _store = {
  list: (p: RecordStorageHost, folder: string) => listJson(p, folder),
  async get(
    p: RecordStorageHost,
    folder: string,
    id: string,
  ): Promise<CanonicalRecord> {
    checkId(id);
    const file = idPath(path.join(p.dir, folder), id);
    await assertSafePath(p.dir, file);
    return (await readJson(file)).value;
  },
  create: <T extends CanonicalRecord>(
    p: RecordStorageHost,
    folder: string,
    rec: T,
  ) => writeJson(p, folder, rec, { create: true }),
  write: <T extends CanonicalRecord>(
    p: RecordStorageHost,
    folder: string,
    rec: T,
  ) => writeJson(p, folder, rec),
};
