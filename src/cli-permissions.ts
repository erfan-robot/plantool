/** Command roles for explicit scoped Deno invocations. Permissions themselves
 * are enforced by the caller's Deno flags, not by this command allowlist. */
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { checkoutLockPath } from "./checkout-lock.ts";

export type LocalRole = "read" | "edit";
export function localMode(arg?: string): LocalRole | null {
  return arg === "--local-read"
    ? "read"
    : arg === "--local-edit"
    ? "edit"
    : null;
}

const reads = new Set([
  "ticket list",
  "ticket show",
  "status list",
  "goal list",
  "goal show",
  "plan list",
  "plan show",
  "decision list",
  "decision show",
  "comment list",
  "relation list",
  "component list",
  "component show",
  "type list",
  "contract history",
  "contract show",
  "codeplan show",
]);
const readCommands = new Set([
  "tree",
  "timeline",
  "graph",
  "deps",
  "fields",
  "which",
  "check",
  "context",
  "validate",
  "--version",
  "-v",
  "-V",
  "version",
  "help",
  "--help",
  "-h",
]);
const edits = new Set([
  "ticket create",
  "ticket update",
  "ticket move",
  "status add",
  "goal create",
  "goal update",
  "plan create",
  "plan update",
  "decision create",
  "decision update",
  "comment add",
  "relation add",
  "relation remove",
]);
export function validateLocalCommand(role: LocalRole, args: readonly string[]) {
  const cmd = args[0] ?? "", pair = [cmd, args[1] ?? ""].join(" ");
  if (
    readCommands.has(cmd) || reads.has(pair) ||
    (role === "edit" && (cmd === "init" || edits.has(pair)))
  ) return;
  throw new Error(
    `Command not available in --local-${role}. Use docs/PERMISSIONS.md; registry, shared claims, semantic indexing, Git and serve require their separately chosen trusted mode.`,
  );
}
/** A data-only path calculation. The caller chooses whether to grant these
 * specific paths on a later invocation. Never runs a child or grants permission. */
export async function localScope() {
  const root = await fs.realpath(process.cwd());
  const plan = path.join(root, ".plan");
  const metadata = fileURLToPath(new URL("../package.json", import.meta.url));
  const lockDirectory = path.dirname(await checkoutLockPath({ root }, "scope"));
  return {
    root,
    plan,
    metadata,
    lockDirectory,
    readPaths: [root, metadata],
    editReadPaths: [root, metadata, lockDirectory],
    editWritePaths: [plan, lockDirectory],
  };
}

/** Fail closed for accidentally broad invocations. Deno queries cannot
 * enumerate additional scoped grants; the caller must use reviewed flags. */
export async function validateLocalPermissions(role: LocalRole) {
  const denied = role === "read"
    ? (["write", "env", "run", "net", "ffi"] as const)
    : (["run", "net", "ffi"] as const);
  for (const name of denied) {
    if ((await Deno.permissions.query({ name })).state !== "denied") {
      throw new Error(
        `--local-${role} requires --deny-${name}; see docs/PERMISSIONS.md`,
      );
    }
  }
  for (const name of ["read", "write", "env", "sys"] as const) {
    if ((await Deno.permissions.query({ name })).state === "granted") {
      throw new Error(
        `--local-${role} rejects unrestricted ${name}; see docs/PERMISSIONS.md`,
      );
    }
  }
}
