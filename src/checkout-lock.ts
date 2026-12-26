// Same-checkout process coordination. Distinct from the shared worktree registry.
// Never infer that a writer is dead merely because wall-clock time has elapsed.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConflictError, StorageError, ValidationError } from "./errors.ts";
import { hash, UUID_RE } from "./storage-primitives.ts";

export interface CheckoutLockHost {
  root: string;
}
export interface TicketLockHost extends CheckoutLockHost {
  resolveTicket(ref: string): Promise<string>;
}
const errorCode = (e: unknown): unknown =>
  typeof e === "object" && e !== null && "code" in e ? e.code : undefined;

/** The internal namespace accepts only bounded, non-path identifiers. */
export async function checkoutLockPath(
  p: CheckoutLockHost,
  key: string,
): Promise<string> {
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(key)) {
    throw new ValidationError("Invalid checkout lock key");
  }
  const physical = await fs.realpath(p.root);
  const identity = process.platform === "win32"
    ? physical.toLowerCase()
    : physical;
  // V2 distinguishes this non-stealing implementation from older lock clients.
  return path.join(
    os.tmpdir(),
    `plantool-locks-v2-${hash(identity).slice(0, 24)}`,
    `${hash(key)}.lock`,
  );
}
export async function withLock<T>(
  p: CheckoutLockHost,
  key: string,
  action: () => T | Promise<T>,
): Promise<T> {
  if (typeof action !== "function") {
    throw new ValidationError("Checkout lock requires an action");
  }
  const lock = await checkoutLockPath(p, key);
  const dir = path.dirname(lock);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new StorageError("Invalid checkout lock directory", { dir });
  }
  for (let i = 0;; i++) {
    try {
      await fs.mkdir(lock, { mode: 0o700 });
      break;
    } catch (e) {
      if (errorCode(e) !== "EEXIST") throw e;
      if (i >= 100) {
        throw new ConflictError(
          `Checkout lock ${key} is held by another plantool process; verify no writer is running before recovering a stale lock`,
          { key, lock },
        );
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try {
    return await action();
  } finally {
    await fs.rmdir(lock);
  }
}
/** Resolve the reference before taking a lock; use that same UUID in the action. */
export async function withTicketLock<T>(
  p: TicketLockHost,
  ref: string,
  action: (id: string) => T | Promise<T>,
): Promise<T> {
  if (typeof ref !== "string" || !ref.trim()) {
    throw new ValidationError("A ticket id or key is required");
  }
  const id = await p.resolveTicket(ref.trim());
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    throw new ValidationError("Invalid resolved ticket UUID");
  }
  // Workflow ownership and ticket-write locks are intentionally distinct:
  // workflow operations call the canonical ticket API, which takes ticket-write.
  return withLock(p, `ticket-workflow-${id.toLowerCase()}`, () => action(id));
}
