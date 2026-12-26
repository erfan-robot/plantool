import { createHash, type Hash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { findProject } from "./project-config.ts";
import { openProject } from "./project.ts";
import type { Project } from "./project-api-types.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import {
  addProjectPath,
  entryId,
  listProjects,
  registerProject,
  type RegistryEntry,
  type RegistryListing,
  removeProject,
} from "./registry.ts";

const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);
export interface VersionParts {
  tree: string;
  documents: string;
  comments: string;
  config: string;
}
export interface ProjectVersion {
  version: string;
  parts: VersionParts;
}
const groups = {
  tree: ["tickets", "relationships", "components", "types", "contracts"],
  documents: ["goals", "plans", "decisions"],
  comments: ["comments"],
} as const;
async function fingerprint(dir: string, hash: Hash): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() =>
    null
  );
  if (!entries) {
    hash.update(`${dir}:missing\n`);
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      await fingerprint(full, hash);
      continue;
    }
    if (e.name.endsWith(".tmp")) continue;
    const stat = await fs.stat(full).catch(() => null);
    if (stat) hash.update(`${e.name}:${stat.size}:${stat.mtimeMs}\n`);
  }
}
async function groupFingerprint(
  project: Project,
  folders: readonly string[],
): Promise<string> {
  const hash = createHash("sha256");
  for (const folder of folders) {
    await fingerprint(path.join(project.dir, folder), hash);
  }
  return hash.digest("hex").slice(0, 16);
}

// Each context owns exactly one optional semantic-index poller. Disposal
// prevents a pending async poll from starting new index work after removal.
export class ServerProjectContext {
  private cached: { at: number; value: ProjectVersion } | null = null;
  private pendingVersion: Promise<ProjectVersion> | null = null;
  private timer: ReturnType<typeof setInterval>;
  private disposed = false;
  private polling = false;
  private lastIndexVersion: string | null = null;
  private semanticEnabled = false;
  private runningIndex = false;
  lastIndexError?: string;
  constructor(readonly project: Project) {
    this.timer = setInterval(() => {
      void this.refreshSemantic();
    }, 10000);
    this.timer.unref?.();
  }
  get indexing(): boolean {
    return this.runningIndex;
  }
  get closed(): boolean {
    return this.disposed;
  }
  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
  }
  async version(): Promise<ProjectVersion> {
    if (this.cached && Date.now() - this.cached.at < 2000) {
      return this.cached.value;
    }
    if (this.pendingVersion) return this.pendingVersion;
    this.pendingVersion = this.computeVersion();
    try {
      return await this.pendingVersion;
    } finally {
      this.pendingVersion = null;
    }
  }
  private async computeVersion(): Promise<ProjectVersion> {
    const tree = await groupFingerprint(this.project, groups.tree);
    const documents = await groupFingerprint(this.project, groups.documents);
    const comments = await groupFingerprint(this.project, groups.comments);
    const config = await fs.stat(path.join(this.project.dir, "config.json"))
      .catch(() => null);
    const parts: VersionParts = {
      tree,
      documents,
      comments,
      config: config ? `${config.size}:${config.mtimeMs}` : "missing",
    };
    const value = {
      version: createHash("sha256").update(JSON.stringify(parts)).digest("hex")
        .slice(0, 16),
      parts,
    };
    this.cached = { at: Date.now(), value };
    return value;
  }
  enableIndex(): void {
    if (this.disposed) return;
    this.semanticEnabled = true;
    this.startIndex();
  }
  private startIndex(): void {
    if (this.disposed || this.runningIndex) return;
    this.runningIndex = true;
    // Already-started index writes finish normally; disposal cancels future work.
    void Promise.resolve().then(() => {
      if (!this.disposed) return this.project.semantic.update();
    }).catch((e) => {
      this.lastIndexError = errorMessage(e);
    }).finally(() => {
      this.runningIndex = false;
    });
  }
  async refreshSemantic(): Promise<void> {
    if (this.disposed || this.polling) return;
    this.polling = true;
    try {
      if (!this.semanticEnabled) {
        this.semanticEnabled = !!(await this.project.semantic.status())
          .generation;
      }
      if (this.disposed || !this.semanticEnabled || this.runningIndex) return;
      const { parts } = await this.version();
      const key = parts.tree + parts.documents + parts.comments;
      if (!this.disposed && key !== this.lastIndexVersion) {
        this.lastIndexVersion = key;
        this.startIndex();
      }
    } catch {
      /* Optional indexing must not break the local web server. */
    } finally {
      this.polling = false;
    }
  }
}

interface UnregisteredProject {
  id: string;
  root: string;
  projectId: string;
  name: string;
  key: string;
  available: true;
  unregistered: true;
}
type ProjectEntry = RegistryListing | UnregisteredProject;
type ProjectOverview =
  | ProjectEntry & {
    tickets?: number;
    open?: number;
    inProgress?: number;
    updatedAt?: string | null;
    statuses?: string[];
  }
  | (Omit<ProjectEntry, "available"> & { available: false; problem: string });
export type ScopedRequest =
  | { ok: true; context: ServerProjectContext; pathname: string }
  | { ok: false; error: string; code?: string };

export class ServerProjects {
  private readonly contexts = new Map<string, ServerProjectContext>();
  private readonly pending = new Map<string, Promise<ServerProjectContext>>();
  private closed = false;
  readonly defaultId: string | null;
  readonly defaultContext: ServerProjectContext | null;
  private constructor(project: Project | null) {
    this.defaultId = project ? entryId(project.root) : null;
    this.defaultContext = project ? new ServerProjectContext(project) : null;
    if (this.defaultId && this.defaultContext) {
      this.contexts.set(this.defaultId, this.defaultContext);
    }
  }
  static async open(cwd: string, register: boolean): Promise<ServerProjects> {
    const root = await findProject(cwd);
    const p = root ? await openProject({ cwd: root, cache: true }) : null;
    if (p && register) await registerProject(p).catch(() => {});
    return new ServerProjects(p);
  }
  roots(): string[] {
    return [...this.contexts.values()].map((c) => c.project.root);
  }
  dispose(): void {
    this.closed = true;
    for (const c of this.contexts.values()) c.dispose();
    this.contexts.clear();
    this.pending.clear();
  }
  async contextFor(id: string): Promise<ServerProjectContext> {
    if (this.closed) throw new NotFoundError("Server is closed");
    const current = this.contexts.get(id);
    if (current) return current;
    const existing = this.pending.get(id);
    if (existing) return existing;
    const opening = this.openContext(id);
    this.pending.set(id, opening);
    try {
      return await opening;
    } finally {
      if (this.pending.get(id) === opening) this.pending.delete(id);
    }
  }
  private async openContext(id: string): Promise<ServerProjectContext> {
    // openContext reaches an await before the owning promise enters pending.
    await Promise.resolve();
    const owner = this.pending.get(id);
    const entry = (await listProjects()).find((x) => x.id === id);
    if (!entry) throw new NotFoundError(`Unknown project: ${id}`);
    if (!entry.available) {
      throw new NotFoundError(
        `Project is not available at ${entry.root}: ${
          entry.problem ?? "missing .plan/"
        }`,
      );
    }
    const project = await openProject({ cwd: entry.root, cache: true });
    if (this.closed || !owner || this.pending.get(id) !== owner) {
      throw new NotFoundError(`Unknown project: ${id}`);
    }
    const ctx = new ServerProjectContext(project);
    this.contexts.set(id, ctx);
    return ctx;
  }
  async entries(): Promise<ProjectEntry[]> {
    const list: ProjectEntry[] = await listProjects();
    if (
      this.defaultId && this.defaultContext &&
      !list.some((x) => x.id === this.defaultId)
    ) {
      const p = this.defaultContext.project;
      list.push({
        id: this.defaultId,
        root: p.root,
        projectId: p.config.projectId,
        name: p.config.name ?? p.key,
        key: p.key,
        available: true,
        unregistered: true,
      });
    }
    return list.sort((a, b) =>
      a.name.localeCompare(b.name) || a.root.localeCompare(b.root)
    );
  }
  async overview(): Promise<
    { projects: ProjectOverview[]; defaultProjectId: string | null }
  > {
    const projects = await Promise.all(
      (await this.entries()).map(async (e): Promise<ProjectOverview> => {
        if (!e.available) return e;
        try {
          const c = await this.contextFor(e.id);
          const tickets = await c.project.tickets.list({ limit: Infinity });
          const open = tickets.filter((x) =>
            x.status !== "done" && x.status !== "cancelled"
          ).length;
          const updated = tickets.reduce((m, x) =>
            x.updatedAt > m ? x.updatedAt : m, "");
          return {
            ...e,
            tickets: tickets.length,
            open,
            inProgress: tickets.filter((x) =>
              x.status === "in_progress"
            ).length,
            updatedAt: updated || null,
            statuses: c.project.config.statuses,
          };
        } catch (error) {
          return { ...e, available: false, problem: errorMessage(error) };
        }
      }),
    );
    return { projects, defaultProjectId: this.defaultId };
  }
  async add(input: Record<string, unknown>): Promise<RegistryEntry> {
    if (typeof input.path !== "string" || !input.path.trim()) {
      throw new ValidationError("A project path is required");
    }
    return await addProjectPath(input.path.trim());
  }
  async remove(id: string): Promise<RegistryEntry> {
    // A failed registry mutation never evicts a usable context. The launch
    // checkout is still the default even when it is no longer registered.
    const removed = await removeProject(id);
    if (id !== this.defaultId) {
      this.pending.delete(id);
      this.contexts.get(id)?.dispose();
      this.contexts.delete(id);
    }
    return removed;
  }
  async scope(pathname: string): Promise<ScopedRequest> {
    const match = /^\/api\/projects\/([0-9a-f]{12})(\/.*)$/.exec(pathname);
    if (match) {
      return {
        ok: true,
        context: await this.contextFor(match[1]),
        pathname: "/api" + match[2],
      };
    }
    if (pathname.startsWith("/api/")) {
      if (!this.defaultContext || this.closed) {
        return {
          ok: false,
          error: "No default project; use /api/projects/:id/...",
          code: "NOT_FOUND",
        };
      }
      return { ok: true, context: this.defaultContext, pathname };
    }
    return { ok: false, error: "Not found" };
  }
}
