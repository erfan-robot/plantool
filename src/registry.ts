import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  StorageError,
  ValidationError,
} from "./errors.ts";
import {
  findProject,
  loadProjectState,
  type ProjectConfig,
  validateProjectConfig,
} from "./project-config.ts";
import { KEY_RE, UUID_RE, validIsoDate } from "./storage-primitives.ts";

/** Machine-local convenience index, never authoritative project data. */
export interface RegistryProject {
  root: string;
  config: ProjectConfig;
  key: string;
}
export interface RegistryEntry extends Record<string, unknown> {
  id: string;
  root: string;
  projectId: string;
  name: string;
  key: string;
  addedAt: string;
  lastSeenAt: string;
}
export interface RegistryListing extends RegistryEntry {
  available: boolean;
  problem?: string;
}
interface RegistryEnvelope extends Record<string, unknown> {
  schemaVersion: 1;
  projects: RegistryEntry[];
}
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const errorCode = (e: unknown): unknown => isRecord(e) ? e.code : undefined;
const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

export const registryHome = (): string =>
  process.env.PLANTOOL_HOME || path.join(os.homedir(), ".plan");
const normalize = (root: string): string => {
  const r = path.resolve(root);
  return process.platform === "win32" ? r.toLowerCase() : r;
};
export function entryId(root: string): string {
  return createHash("sha256").update(normalize(root)).digest("hex").slice(
    0,
    12,
  );
}
function requiredRef(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
    throw new ValidationError(
      "Project registry requires a non-empty path, id or key",
    );
  }
}

function parseEnvelope(raw: unknown): RegistryEnvelope {
  if (
    !isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.projects)
  ) {
    throw new ValidationError("Invalid project registry envelope");
  }
  const projects: RegistryEntry[] = [], ids = new Set<string>();
  for (const value of raw.projects as unknown[]) {
    if (
      !isRecord(value) ||
      typeof value.root !== "string" || !path.isAbsolute(value.root) ||
      value.root.includes("\0") ||
      typeof value.id !== "string" || value.id !== entryId(value.root) ||
      ids.has(value.id) ||
      typeof value.projectId !== "string" || !UUID_RE.test(value.projectId) ||
      typeof value.key !== "string" || !KEY_RE.test(value.key) ||
      (value.name !== undefined && typeof value.name !== "string") ||
      !validIsoDate(value.addedAt) || !validIsoDate(value.lastSeenAt)
    ) throw new ValidationError("Invalid or duplicate project registry entry");
    ids.add(value.id);
    // Older valid project configurations could omit a name; retain the derived key.
    projects.push({
      ...value,
      id: value.id,
      root: value.root,
      projectId: value.projectId,
      key: value.key,
      name: value.name ?? value.key,
      addedAt: value.addedAt,
      lastSeenAt: value.lastSeenAt,
    });
  }
  return { ...raw, schemaVersion: 1, projects };
}
async function read(home: string): Promise<RegistryEnvelope> {
  const file = path.join(home, "projects.json");
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new ValidationError("Registry must be a regular file");
    }
    return parseEnvelope(
      JSON.parse(await fs.readFile(file, "utf8")) as unknown,
    );
  } catch (e) {
    if (errorCode(e) === "ENOENT") return { schemaVersion: 1, projects: [] };
    throw new ValidationError(
      `Cannot read project registry ${file}: ${errorMessage(e)}`,
      { file },
    );
  }
}
async function write(home: string, data: RegistryEnvelope): Promise<void> {
  const file = path.join(home, "projects.json"),
    temp = `${file}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
  // Verify a complete valid envelope before publishing. Retain unknown metadata.
  const text = `${JSON.stringify(parseEnvelope(data), null, 2)}\n`;
  try {
    await fs.writeFile(temp, text, { flag: "wx", mode: 0o600 });
    await fs.rename(temp, file);
  } catch (e) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw new StorageError(
      `Could not atomically write project registry: ${errorMessage(e)}`,
      { file },
    );
  }
}

/** Age is not evidence that a writer died. Never steal this lock.
 * Snapshot the selected home, including symlink aliases, once for each mutation. */
async function locked<T>(
  home: string,
  fn: (physicalHome: string) => Promise<T>,
): Promise<T> {
  await fs.mkdir(home, { recursive: true });
  const physicalHome = await fs.realpath(home),
    lock = path.join(physicalHome, "projects.lock");
  for (let i = 0;; i++) {
    try {
      await fs.mkdir(lock, { mode: 0o700 });
      break;
    } catch (e) {
      if (errorCode(e) !== "EEXIST") throw e;
      if (i >= 100) {
        throw new ConflictError(
          "Project registry is locked by another plantool process; verify no writer is running before recovering a stale lock",
          { lock },
        );
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  }
  try {
    return await fn(physicalHome);
  } finally {
    await fs.rmdir(lock);
  }
}

export async function registerProject(
  project: RegistryProject,
): Promise<RegistryEntry> {
  requiredRef(project.root);
  const config = validateProjectConfig(project.config);
  if (typeof project.key !== "string" || !KEY_RE.test(project.key)) {
    throw new ValidationError("Invalid project registry key");
  }
  const root = path.resolve(project.root), id = entryId(root);
  return locked(path.resolve(registryHome()), async (home) => {
    const data = await read(home),
      current = data.projects.find((x) => x.id === id),
      now = new Date().toISOString();
    const entry: RegistryEntry = {
      ...current,
      id,
      root,
      projectId: config.projectId,
      name: config.name ?? project.key,
      key: project.key,
      addedAt: current?.addedAt ?? now,
      lastSeenAt: now,
    };
    data.projects = [...data.projects.filter((x) => x.id !== id), entry].sort((
      a,
      b,
    ) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
    await write(home, data);
    return entry;
  });
}
export async function addProjectPath(dir: string): Promise<RegistryEntry> {
  requiredRef(dir);
  const root = await findProject(path.resolve(dir));
  if (!root) {
    throw new NotFoundError(
      `No .plan project found at or above ${path.resolve(dir)}`,
    );
  }
  return registerProject(await loadProjectState({ cwd: root }));
}
export async function removeProject(ref: string): Promise<RegistryEntry> {
  requiredRef(ref);
  return locked(path.resolve(registryHome()), async (home) => {
    const data = await read(home),
      byPath = /[\\/]/.test(ref) || ref === "." ? entryId(ref) : null;
    const direct = data.projects.find((x) => x.id === ref || x.id === byPath);
    const byKey = data.projects.filter((x) => x.key === ref.toUpperCase());
    if (!direct && byKey.length > 1) {
      throw new ConflictError(
        `More than one registered project uses key ${ref}; use a registry id or path`,
      );
    }
    const hit = direct ?? byKey[0];
    if (!hit) throw new NotFoundError(`Project not in registry: ${ref}`);
    data.projects = data.projects.filter((x) => x.id !== hit.id);
    await write(home, data);
    return hit;
  });
}
async function availability(entry: RegistryEntry): Promise<RegistryListing> {
  try {
    const p = await loadProjectState({ cwd: entry.root });
    return {
      ...entry,
      name: p.config.name ?? p.key,
      key: p.key,
      available: normalize(p.root) === normalize(entry.root),
    };
  } catch (error) {
    return { ...entry, available: false, problem: errorMessage(error) };
  }
}
export async function listProjects(): Promise<RegistryListing[]> {
  const data = await read(path.resolve(registryHome()));
  return Promise.all(data.projects.map(availability));
}
export async function pruneProjects(): Promise<string[]> {
  const home = path.resolve(registryHome());
  // Avoid creating a home / acquiring a lock for an empty or unchanged registry.
  if (
    !(await Promise.all((await read(home)).projects.map(availability))).some(
      (e) => !e.available,
    )
  ) return [];
  return locked(home, async (physicalHome) => {
    const data = await read(physicalHome);
    // Recheck the latest entries under the same lock as registration and removal.
    const missing = (await Promise.all(data.projects.map(availability))).filter(
      (x) => !x.available,
    ).map((x) => x.id);
    if (missing.length) {
      const ids = new Set(missing);
      data.projects = data.projects.filter((x) => !ids.has(x.id));
      await write(physicalHome, data);
    }
    return missing;
  });
}
