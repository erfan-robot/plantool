// Canonical project configuration/initialization and project key lifecycle.
// JS orchestration imports these typed boundaries during migration.
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  PlanError,
  StorageError,
  UnsupportedSchemaVersionError,
  ValidationError,
} from "./errors.ts";
import { DEFAULT_STATUSES } from "./planning-types.ts";
import {
  listJson,
  type RecordStorageHost,
  writeJson,
} from "./record-storage.ts";
import {
  assertSafePath,
  canonical,
  checkId,
  deriveKey,
  exists,
  hash,
  KEY_RE,
  nowIso,
  UUID_RE,
  uuidv7,
} from "./storage-primitives.ts";

export const DOCUMENT_FOLDERS = ["goals", "plans", "decisions"] as const;
export const DESIGN_FOLDERS = ["components", "types", "contracts"] as const;
/** Declarative, project-specific verification instructions. Never executed by Plan. */
export interface ProjectChecks {
  quick?: string;
  full?: string;
}
export interface ProjectConfig extends Record<string, unknown> {
  schemaVersion: 1;
  projectId: string;
  statuses: string[];
  // Older projects may omit a key/name/time; the derived key is not written until keys init.
  key?: string;
  name?: string;
  createdAt?: string;
  properties?: Record<string, unknown>;
  componentKinds?: string[] | null;
  checks?: ProjectChecks;
}
export interface InitProjectOptions {
  cwd?: string;
  name?: string;
  key?: string;
}
export interface OpenProjectOptions {
  cwd?: string;
  cache?: boolean;
  /** Explicit selected root; never search ancestors. */
  exactRoot?: boolean;
}
export interface ProjectState extends RecordStorageHost {
  root: string;
  config: ProjectConfig;
  configRevision: string;
  key: string;
  cache: NonNullable<RecordStorageHost["cache"]> | null;
}
export interface ProjectKeysApi {
  init(
    options?: { key?: string },
  ): Promise<{ key: string; assigned: number; total: number }>;
  renumber(): Promise<{ changed: { id: string; from: string; to: string }[] }>;
}
type LockRunner = <T>(
  p: ProjectState,
  id: string,
  fn: () => Promise<T>,
) => Promise<T>;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function validateProjectConfig(value: unknown): ProjectConfig {
  if (!isRecord(value)) {
    throw new ValidationError("Project configuration must be an object");
  }
  if (value.schemaVersion !== 1) {
    throw new UnsupportedSchemaVersionError(
      `Unsupported project schema version: ${value.schemaVersion}`,
    );
  }
  try {
    checkId(value.projectId);
  } catch (e) {
    throw new ValidationError(
      `Invalid projectId in .plan/config.json: ${errorMessage(e)}`,
    );
  }
  if (
    !Array.isArray(value.statuses) || !value.statuses.length ||
    Array.from(value.statuses).some((x) =>
      typeof x !== "string" || !x.trim()
    ) ||
    new Set(value.statuses).size !== value.statuses.length
  ) {
    throw new ValidationError(
      "Project statuses must be a non-empty list of unique strings",
    );
  }
  if (
    value.key !== undefined &&
    (typeof value.key !== "string" || !KEY_RE.test(value.key))
  ) {
    throw new ValidationError(
      `Invalid project key in .plan/config.json: ${value.key}`,
    );
  }
  if (value.name !== undefined && typeof value.name !== "string") {
    throw new ValidationError("Project name must be text");
  }
  if (value.createdAt !== undefined && typeof value.createdAt !== "string") {
    throw new ValidationError("Project createdAt must be text");
  }
  if (value.properties !== undefined && !isRecord(value.properties)) {
    throw new ValidationError("Project properties must be an object");
  }
  if (
    value.componentKinds != null &&
    (!Array.isArray(value.componentKinds) ||
      Array.from(value.componentKinds).some((x) =>
        typeof x !== "string" || !x.trim()
      ))
  ) {
    throw new ValidationError(
      "Project componentKinds must be a list of nonempty strings",
    );
  }
  if (value.checks !== undefined) {
    const checks = value.checks;
    if (
      !isRecord(checks) || !Object.keys(checks).length ||
      Object.keys(checks).some((k) => k !== "quick" && k !== "full") ||
      Object.values(checks).some((v) =>
        typeof v !== "string" || !v.trim() || v.length > 512 ||
        /[\u0000-\u001f\u007f]/.test(v)
      )
    ) {
      throw new ValidationError(
        "Project checks must contain quick and/or full nonempty single-line commands (max 512 characters)",
      );
    }
  }
  // Unknown extension fields are preserved, not re-serialized into a new schema.
  return value as ProjectConfig;
}
function normalizedKey(value: unknown): string {
  const key = String(value).toUpperCase();
  if (!KEY_RE.test(key)) {
    throw new ValidationError(
      `Project key must be 2-10 letters or digits starting with a letter: ${value}`,
    );
  }
  return key;
}
export async function findProject(cwd = process.cwd()): Promise<string | null> {
  let dir = path.resolve(cwd);
  for (;;) {
    const marker = path.join(dir, ".plan", "config.json");
    if (await exists(marker)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
export async function initProject(
  { cwd = process.cwd(), name = path.basename(path.resolve(cwd)), key }:
    InitProjectOptions = {},
): Promise<ProjectConfig> {
  const root = path.resolve(cwd),
    dir = path.join(root, ".plan"),
    configPath = path.join(dir, "config.json");
  if (await exists(configPath)) {
    throw new ConflictError(`plantool is already initialized at ${root}`);
  }
  if (await exists(dir)) {
    const st = await fs.lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new ValidationError(".plan must not be a symlink or non-directory");
    }
    if ((await fs.readdir(dir)).length) {
      throw new ConflictError(
        `Refusing to initialize over existing data in ${dir}`,
      );
    }
  }
  // Validate before creating directories, so a bad key leaves no partial plan.
  const projectKey = key === undefined ? deriveKey(name) : normalizedKey(key);
  const config: ProjectConfig = {
    schemaVersion: 1,
    projectId: uuidv7(),
    name: String(name || "Project"),
    key: projectKey,
    statuses: [...DEFAULT_STATUSES],
    properties: {},
    createdAt: nowIso(),
  };
  await fs.mkdir(dir, { recursive: true });
  await assertSafePath(dir, configPath);
  await fs.writeFile(configPath, canonical(config), { flag: "wx" });
  for (
    const d of [
      "tickets",
      "comments",
      "relationships",
      ...DOCUMENT_FOLDERS,
      ...DESIGN_FOLDERS,
    ]
  ) {
    const target = path.join(dir, d);
    await assertSafePath(dir, target);
    await fs.mkdir(target, { recursive: true });
  }
  return config;
}
export async function loadProjectState(
  { cwd = process.cwd(), cache = false, exactRoot = false }:
    OpenProjectOptions = {},
): Promise<ProjectState> {
  const root = exactRoot ? path.resolve(cwd) : await findProject(cwd);
  if (!root) {
    throw new NotFoundError(`No .plan project found from ${path.resolve(cwd)}`);
  }
  const dir = path.join(root, ".plan");
  const st = await fs.lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) {
    throw new ValidationError(".plan must be a real directory");
  }
  let raw: unknown;
  let text: string;
  const file = path.join(dir, "config.json");
  try {
    await assertSafePath(dir, file);
    text = await fs.readFile(file, "utf8");
    raw = JSON.parse(text);
  } catch (e) {
    throw new ValidationError(
      `Cannot read .plan/config.json: ${errorMessage(e)}`,
      { path: ".plan/config.json" },
    );
  }
  const config = validateProjectConfig(raw);
  return {
    root,
    dir,
    config,
    configRevision: hash(text),
    key: config.key ?? deriveKey(config.name),
    cache: cache ? new Map() : null,
  };
}
export async function writeConfig(
  p: ProjectState,
  raw: unknown,
): Promise<void> {
  const config = validateProjectConfig(raw);
  const file = path.join(p.dir, "config.json"),
    temp = `${file}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
  await assertSafePath(p.dir, file);
  const text = canonical(config);
  const verifyRevision = async () => {
    if (hash(await fs.readFile(file, "utf8")) !== p.configRevision) {
      throw new ConflictError(
        "Project configuration changed since it was read; reopen the project and retry",
      );
    }
  };
  try {
    await verifyRevision();
    await fs.writeFile(temp, text, { flag: "wx" });
    await assertSafePath(p.dir, file);
    await verifyRevision();
    await fs.rename(temp, file);
  } catch (e) {
    await fs.rm(temp, { force: true }).catch(() => {});
    if (e instanceof PlanError) throw e;
    throw new StorageError(
      `Could not atomically write config: ${errorMessage(e)}`,
    );
  }
  p.config = config;
  p.configRevision = hash(text);
  p.key = config.key ?? deriveKey(config.name);
}
export async function ticketRef(
  p: RecordStorageHost & { key: string },
  ref: unknown,
): Promise<string> {
  if (typeof ref === "string" && UUID_RE.test(ref)) return ref;
  const text = String(ref ?? "").trim();
  if (!text) {
    throw new ValidationError(
      "A ticket id or key is required, for example POKE-12",
    );
  }
  const m = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/.exec(text);
  if (!m) {
    throw new ValidationError(`Invalid ticket reference: ${ref}`, { ref });
  }
  if (m[1].toUpperCase() !== p.key) {
    throw new NotFoundError(`Ticket ${ref} is not in project ${p.key}`, {
      ref,
    });
  }
  const n = Number(m[2]),
    hits = (await listJson(p, "tickets")).filter((t) => t.number === n);
  if (!hits.length) {
    throw new NotFoundError(`Ticket not found: ${ref}`, { ref });
  }
  if (hits.length > 1) {
    throw new ConflictError(
      `Ticket key ${ref} is used by ${hits.length} tickets; run plantool keys renumber`,
      { ref, ids: hits.map((t) => t.id) },
    );
  }
  return hits[0].id;
}
export function sortRecords(
  a: { id: string; createdAt?: unknown },
  b: { id: string; createdAt?: unknown },
): number {
  return String(a.createdAt).localeCompare(String(b.createdAt)) ||
    a.id.localeCompare(b.id);
}
const numberOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;
export function keysApi(p: ProjectState, lock: LockRunner): ProjectKeysApi {
  return {
    async init({ key } = {}) {
      return lock(p, "ticket-number", async () => {
        if (key !== undefined) {
          await writeConfig(p, { ...p.config, key: normalizedKey(key) });
        } else if (!p.config.key) {
          await writeConfig(p, { ...p.config, key: p.key });
        }
        const all = (await listJson(p, "tickets")).sort(sortRecords);
        let max = all.reduce((m, x) => Math.max(m, numberOf(x.number) ?? 0), 0),
          assigned = 0;
        for (const t of all) {
          if (numberOf(t.number) === null) {
            await writeJson(p, "tickets", { ...t, number: ++max });
            assigned++;
          }
        }
        return { key: p.key, assigned, total: all.length };
      });
    },
    async renumber() {
      return lock(p, "ticket-number", async () => {
        const all = (await listJson(p, "tickets")).sort(sortRecords);
        let max = all.reduce((m, x) => Math.max(m, numberOf(x.number) ?? 0), 0);
        const seen = new Set<number>(),
          changed: { id: string; from: string; to: string }[] = [];
        for (const t of all) {
          const n = numberOf(t.number);
          if (n === null) continue;
          if (seen.has(n)) {
            const next = ++max;
            await writeJson(p, "tickets", { ...t, number: next });
            changed.push({
              id: t.id,
              from: `${p.key}-${n}`,
              to: `${p.key}-${next}`,
            });
          } else seen.add(n);
        }
        return { changed };
      });
    },
  };
}
