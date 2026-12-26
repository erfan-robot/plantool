// Machine-local coordination only; committed ticket JSON remains authoritative.
// Worktrees share a registry identified by the physical common Git directory.
import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { ConflictError, StorageError, ValidationError } from "./errors.ts";
import { hash, UUID_RE, validIsoDate } from "./storage-primitives.ts";
import type { Assignee } from "./planning-types.ts";

export interface ClaimHost {
  root: string;
}
export interface SharedClaim extends Assignee {
  worktree: string;
}
export interface SharedClaimOptions {
  force?: boolean;
  now?: number;
}
export interface SharedReleaseOptions {
  force?: boolean;
}
interface ClaimRegistry {
  schemaVersion: 1;
  claims: Record<string, SharedClaim>;
  [extension: string]: unknown;
}
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const code = (e: unknown): unknown => isRecord(e) ? e.code : undefined;
const normalized = (p: string): string =>
  process.platform === "win32"
    ? path.resolve(p).toLowerCase()
    : path.resolve(p);

async function optionalText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    throw e;
  }
}
async function physicalDir(dir: string): Promise<string> {
  const resolved = await fs.realpath(dir);
  if (!(await fs.stat(resolved)).isDirectory()) {
    throw new StorageError("Git or worktree directory is invalid", { dir });
  }
  return resolved;
}
/** Read Git's directory/gitfile/commondir format without invoking Git. */
export async function gitCommonDir(root: string): Promise<string | null> {
  for (let dir = path.resolve(root);; dir = path.dirname(dir)) {
    const dotGit = path.join(dir, ".git");
    let st;
    try {
      st = await fs.stat(dotGit);
    } catch (e) {
      if (code(e) !== "ENOENT") throw e;
    }
    if (st?.isDirectory()) return physicalDir(dotGit);
    if (st) {
      if (!st.isFile()) {
        throw new StorageError("Invalid .git entry", { path: dotGit });
      }
      const m = /^gitdir:\s*(.+)\s*$/m.exec(await fs.readFile(dotGit, "utf8"));
      if (!m?.[1].trim()) {
        throw new StorageError("Invalid Git worktree file", { path: dotGit });
      }
      const gitdir = await physicalDir(path.resolve(dir, m[1].trim()));
      const common = await optionalText(path.join(gitdir, "commondir"));
      if (common !== null && !common.trim()) {
        throw new StorageError("Empty Git commondir", { path: gitdir });
      }
      return common === null
        ? gitdir
        : physicalDir(path.resolve(gitdir, common.trim()));
    }
    if (path.dirname(dir) === dir) return null;
  }
}
async function registry(p: ClaimHost): Promise<string | null> {
  if (process.env.PLANTOOL_SHARED_CLAIMS === "0") return null;
  const common = await gitCommonDir(p.root);
  if (!common) return null;
  const home = process.env.PLANTOOL_HOME || path.join(os.homedir(), ".plan");
  return path.join(home, "claims", hash(normalized(common)).slice(0, 24));
}
function validAssignee(c: unknown): c is Assignee {
  return isRecord(c) && typeof c.agent === "string" && !!c.agent.trim() &&
    validIsoDate(c.claimedAt) && validIsoDate(c.expiresAt) &&
    Date.parse(c.expiresAt) > Date.parse(c.claimedAt);
}
function validClaim(c: unknown): c is SharedClaim {
  return isRecord(c) && validAssignee(c) && typeof c.worktree === "string" &&
    path.isAbsolute(c.worktree);
}
function validateRegistry(value: unknown, file: string): ClaimRegistry {
  if (
    !isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.claims) ||
    !Object.entries(value.claims).every(([id, c]) =>
      UUID_RE.test(id) && validClaim(c)
    )
  ) {
    throw new StorageError(
      "Invalid shared claim registry; repair it before claiming tickets",
      { file },
    );
  }
  // Existing extension fields, including claim extensions, are retained verbatim.
  return value as unknown as ClaimRegistry;
}
async function readRegistry(file: string): Promise<ClaimRegistry> {
  const raw = await optionalText(file);
  if (raw === null) return { schemaVersion: 1, claims: {} };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new StorageError(
      "Corrupt shared claim registry; repair it before claiming tickets",
      { file },
    );
  }
  return validateRegistry(value, file);
}
async function withRegistry<T>(
  dir: string,
  fn: (
    claims: Record<string, SharedClaim>,
    save: () => Promise<void>,
  ) => Promise<T>,
): Promise<T> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = path.join(dir, "claims.lock"),
    file = path.join(dir, "claims.json");
  for (let i = 0;; i++) {
    try {
      await fs.mkdir(lock, { mode: 0o700 });
      break;
    } catch (e) {
      if (code(e) !== "EEXIST") throw e;
      // Wall-clock age alone cannot prove that a suspended writer is dead.
      // Fail closed rather than stealing/removing a potentially live lock.
      if (i >= 100) {
        throw new ConflictError(
          "The shared claim registry is locked by another plantool process; verify no writer is running before recovering a stale lock",
          { lock },
        );
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try {
    const data = await readRegistry(file);
    let persisted = JSON.stringify(data, null, 2) + "\n";
    const save = async () => {
      const text = JSON.stringify(data, null, 2) + "\n";
      if (text === persisted) return;
      const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, text, { flag: "wx", mode: 0o600 });
        await fs.rename(temp, file);
        persisted = text;
      } finally {
        await fs.rm(temp, { force: true });
      }
    };
    const result = await fn(data.claims, save);
    await save();
    return result;
  } finally {
    await fs.rmdir(lock);
  }
}
async function sameWorktree(a: string, b: string): Promise<boolean> {
  const physical = async (p: string) => {
    try {
      return normalized(await fs.realpath(p));
    } catch (e) {
      if (code(e) === "ENOENT") return normalized(p);
      throw e;
    }
  };
  return await physical(a) === await physical(b);
}
const active = (c: SharedClaim, now: number): boolean =>
  Date.parse(c.expiresAt) > now;
function assertId(id: string) {
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    throw new ValidationError("Shared claim requires a canonical ticket UUID");
  }
}
function assertNow(now: number) {
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new ValidationError("Claim time must be finite");
  }
}
function assertOptions(options: SharedClaimOptions | SharedReleaseOptions) {
  if (
    !isRecord(options) ||
    (options.force !== undefined && typeof options.force !== "boolean")
  ) {
    throw new ValidationError("Claim options require a boolean force flag");
  }
}
/** Record a lease; preserve the legacy explicit force override. */
export async function sharedClaim(
  p: ClaimHost,
  id: string,
  assignee: Assignee,
  options: SharedClaimOptions = {},
): Promise<SharedClaim | null> {
  assertOptions(options);
  const { force = false, now = Date.now() } = options;
  assertId(id);
  assertNow(now);
  if (!validAssignee(assignee)) {
    throw new ValidationError("Invalid shared claim lease");
  }
  const dir = await registry(p);
  if (!dir) return null;
  const worktree = await fs.realpath(p.root);
  return withRegistry(dir, async (claims) => {
    for (const [tid, c] of Object.entries(claims)) {
      if (!active(c, now)) delete claims[tid];
    }
    const other = claims[id];
    if (other && !force && !await sameWorktree(other.worktree, worktree)) {
      throw new ConflictError(
        `Ticket is claimed by ${other.agent} in another worktree (${other.worktree}) until ${other.expiresAt}`,
        { id, claim: other },
      );
    }
    claims[id] = { ...assignee, worktree };
    return claims[id];
  });
}
/** Remove this worktree's lease (or any lease when explicitly forced). */
export async function sharedRelease(
  p: ClaimHost,
  id: string,
  options: SharedReleaseOptions = {},
): Promise<void> {
  assertOptions(options);
  assertId(id);
  const { force = false } = options;
  const dir = await registry(p);
  if (!dir) return;
  await withRegistry(dir, async (claims) => {
    if (
      claims[id] && (force || await sameWorktree(claims[id].worktree, p.root))
    ) delete claims[id];
  });
}
/** Read without rewriting. A missing registry is empty; a damaged one is not. */
export async function claimsElsewhere(
  p: ClaimHost,
  now = Date.now(),
): Promise<Map<string, SharedClaim>> {
  assertNow(now);
  const dir = await registry(p);
  if (!dir) return new Map();
  const data = await readRegistry(path.join(dir, "claims.json"));
  const result = new Map<string, SharedClaim>();
  for (const [id, c] of Object.entries(data.claims)) {
    if (active(c, now) && !await sameWorktree(c.worktree, p.root)) {
      result.set(id, c);
    }
  }
  return result;
}

/** Compare the entire recorded lease, not merely the agent name or checkout. */
function sameLease(a: Assignee | null | undefined, b: Assignee): boolean {
  return !!a && a.agent === b.agent && a.claimedAt === b.claimedAt &&
    a.expiresAt === b.expiresAt;
}
async function checkOwner(
  p: ClaimHost,
  id: string,
  current: SharedClaim | undefined,
  expected: Assignee | null | undefined,
  now: number,
  force: boolean,
) {
  if (!current || !active(current, now) || force) return;
  if (!await sameWorktree(current.worktree, p.root)) {
    throw new ConflictError(
      `Ticket is claimed by ${current.agent} in another worktree (${current.worktree}) until ${current.expiresAt}`,
      { id, claim: current },
    );
  }
  if (!sameLease(expected, current)) {
    throw new ConflictError(
      "Shared claim no longer matches the checkout lease; refresh or explicitly force",
      { id },
    );
  }
}

/** Publish a reservation before changing a ticket, and hold the registry lock
 * through the mutation. Restore the exact previous reservation only when the
 * caller proves the ticket write did not happen. Otherwise retain the new
 * lease: an uncertain write must not permit another worker to take the ticket.
 */
export async function withSharedClaim<T>(
  p: ClaimHost,
  id: string,
  expected: Assignee | null | undefined,
  assignee: Assignee,
  options: SharedClaimOptions,
  action: () => Promise<T>,
  unchanged: () => Promise<boolean>,
): Promise<T> {
  assertOptions(options);
  assertId(id);
  const { force = false, now = Date.now() } = options;
  assertNow(now);
  if (!validAssignee(assignee)) {
    throw new ValidationError("Invalid shared claim lease");
  }
  const dir = await registry(p);
  if (!dir) return action();
  const worktree = await fs.realpath(p.root);
  return withRegistry(dir, async (claims, save) => {
    const previous = claims[id];
    await checkOwner(p, id, previous, expected, now, force);
    // Expired entries other than the ticket being changed can be pruned.
    for (const [tid, c] of Object.entries(claims)) {
      if (tid !== id && !active(c, now)) delete claims[tid];
    }
    claims[id] = { ...assignee, worktree };
    await save();
    try {
      return await action();
    } catch (error) {
      // If the write may have happened, preserve the reservation. When we can
      // prove unchanged, restore the previous record under the very same lock.
      if (await unchanged().catch(() => false)) {
        if (previous) claims[id] = previous;
        else delete claims[id];
        await save();
      }
      throw error;
    }
  });
}
/** Guard release/finish through the ticket mutation. No implicit force or
 * clearing an unrelated lease; on an uncertain ticket failure keep the lease.
 */
export async function withSharedCompletion<T>(
  p: ClaimHost,
  id: string,
  expected: Assignee | null | undefined,
  options: SharedClaimOptions,
  action: () => Promise<T>,
): Promise<T> {
  assertOptions(options);
  assertId(id);
  const { force = false, now = Date.now() } = options;
  assertNow(now);
  const dir = await registry(p);
  if (!dir) return action();
  return withRegistry(dir, async (claims) => {
    const current = claims[id];
    await checkOwner(p, id, current, expected, now, force);
    const remove = current &&
      (force ||
        (sameLease(expected, current) &&
          await sameWorktree(current.worktree, p.root)));
    const result = await action();
    if (remove) delete claims[id];
    return result;
  });
}
