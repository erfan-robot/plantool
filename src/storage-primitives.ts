// Canonical storage primitives. Deno's built-in compatibility APIs preserve
// existing synchronous revision hashing and platform-specific path semantics.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ValidationError } from "./errors.ts";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const REQUEST_KEY_RE = /^[A-Za-z0-9._:-]{16,128}$/;
export const KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;

export function uuidv7(now = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let ms = BigInt(now);
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(ms & 255n);
    ms >>= 8n;
  }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${
    h.slice(16, 20)
  }-${h.slice(20)}`;
}

export const nowIso = (): string => new Date().toISOString();
export function validIsoDate(
  value: unknown,
  allowDateOnly = false,
): value is string {
  if (typeof value !== "string") return false;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (
    !(allowDateOnly && dateOnly) &&
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/
      .test(value)
  ) return false;
  if (!Number.isFinite(Date.parse(value))) return false;
  return new Date(value.slice(0, 10) + "T00:00:00.000Z").toISOString().slice(
    0,
    10,
  ) === value.slice(0, 10);
}
export const idPath = (base: string, id: string, ext = ".json"): string =>
  path.join(base, id.slice(0, 2), `${id}${ext}`);
/** Match the exact historical on-disk JSON bytes including final newline. */
export const canonical = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;
export const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex");
function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record).sort().filter((key) => record[key] !== undefined).map(
        (key) => [key, sortJsonKeys(record[key])],
      ),
    );
  }
  return value;
}
export const stableJson = (value: unknown): string | undefined =>
  JSON.stringify(sortJsonKeys(value));
export function checkId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    throw new ValidationError(`Invalid UUIDv7 id: ${id}`, { id });
  }
}
/** Derives a Jira-like project key: initials of several words, otherwise the first letters of one word. */
export function deriveKey(name: unknown): string {
  const words = String(name ?? "").normalize("NFKD").replace(
    /[^A-Za-z0-9]+/g,
    " ",
  ).trim().split(/\s+/).filter(Boolean);
  let key = words.length > 1
    ? words.map((w) => w[0]).join("")
    : (words[0] ?? "").slice(0, 4);
  key = key.toUpperCase().replace(/^[0-9]+/, "");
  if (key.length < 2) key = (key + "PM").slice(0, 2);
  return key.slice(0, 10);
}
export const ticketKey = (
  p: { key: string },
  t?: { number?: unknown } | null,
): string | null =>
  t && Number.isInteger(t.number) ? `${p.key}-${t.number}` : null;

const errorCode = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
export async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
export async function assertSafePath(
  root: string,
  target: string,
): Promise<void> {
  const rel = path.relative(root, target);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ValidationError("Resolved storage path escapes .plan", {
      path: target,
    });
  }
  // A checkout's .plan must remain a real directory even after opening it.
  try {
    const st = await fs.lstat(root);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new ValidationError(
        "Canonical storage root must be a real directory",
        { path: root },
      );
    }
  } catch (e) {
    if (errorCode(e) !== "ENOENT") throw e;
  }
  let cur = root;
  for (const part of rel.split(path.sep)) {
    cur = path.join(cur, part);
    try {
      const st = await fs.lstat(cur);
      if (st.isSymbolicLink()) {
        throw new ValidationError(
          `Symbolic links are not allowed in canonical storage: ${cur}`,
        );
      }
    } catch (e) {
      if (errorCode(e) === "ENOENT") break;
      throw e;
    }
  }
}
