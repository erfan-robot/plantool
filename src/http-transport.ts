import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import path from "node:path";
import { PlanError, ValidationError } from "./errors.ts";

export const BODY_LIMIT = 1_000_000;
export function csrfToken(): string {
  return randomBytes(32).toString("hex");
}
export function validatePort(port: number): void {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ValidationError(
      "Port must be an integer between 0 and 65535 (0 picks a free port)",
    );
  }
}
export function safeToken(
  value: string | string[] | undefined,
  expected: string,
): boolean {
  if (typeof value !== "string" || value.length !== expected.length) {
    return false;
  }
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export type RequestGuard = { ok: true; url: URL } | {
  ok: false;
  status: number;
  error: string;
};
export function guardRequest(
  req: IncomingMessage,
  port: number | undefined,
  token: string,
): RequestGuard {
  const host = req.headers.host;
  if (
    port === undefined || !host ||
    ![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)
  ) {
    return { ok: false, status: 403, error: "Invalid Host" };
  }
  if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method ?? "")) {
    if (
      req.headers.origin !== `http://${host}` ||
      !safeToken(req.headers["x-plantool-csrf"], token)
    ) {
      return {
        ok: false,
        status: 403,
        error: "Origin or CSRF validation failed",
      };
    }
  }
  if (req.method === "OPTIONS") {
    return { ok: false, status: 405, error: "CORS disabled" };
  }
  // Only accept origin-form request targets, never absolute/proxy-form or
  // network-path targets interpreted as another origin by the URL parser.
  if (!req.url?.startsWith("/") || req.url.startsWith("//")) {
    return { ok: false, status: 400, error: "Invalid request URL" };
  }
  try {
    const url = new URL(req.url, `http://${host}`);
    if (url.origin !== new URL(`http://${host}`).origin) {
      throw new Error("Unexpected origin");
    }
    return { ok: true, url };
  } catch {
    return { ok: false, status: 400, error: "Invalid request URL" };
  }
}
export async function listenLoopback(
  server: Server,
  port: number,
): Promise<number> {
  validatePort(port);
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      if ("code" in error && error.code === "EADDRINUSE") {
        const inUse = new PlanError(
          `Port ${port} is already in use at http://127.0.0.1:${port}; no additional plantool server was started. Close the existing process or choose another explicit port with --port N.`,
          "PORT_IN_USE",
        );
        inUse.cause = error;
        reject(inUse);
      } else reject(error);
    };
    server.once("error", onError);
    server.listen({ host: "127.0.0.1", port }, () => {
      server.off("error", onError);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Missing loopback listener address");
  }
  return address.port;
}
export async function body(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Continue consuming an oversized request without retaining its bytes so
  // the caller can send the validation response instead of resetting the socket.
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size <= BODY_LIMIT) chunks.push(bytes);
  }
  if (size > BODY_LIMIT) throw new ValidationError("Request body is too large");
  let value: unknown;
  try {
    const data = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
    value = JSON.parse(data || "{}");
  } catch {
    throw new ValidationError("Request body must be JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("Request body must be a JSON object");
  }
  return value as Record<string, unknown>; // verified object, property values remain unknown
}
export function send(
  res: ServerResponse,
  status: number,
  value: unknown,
): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(value));
}
export function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy":
      "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'",
  });
  res.end(html);
}
export function errorResponse(
  error: unknown,
  roots: Iterable<string>,
): { status: number; value: { error: string; code: string } } {
  const code =
    error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : "ERROR";
  const status = code === "NOT_FOUND" ? 404 : code === "VALIDATION" ? 400 : [
      "CONFLICT",
      "CYCLE",
      "OPEN_WORK",
      "STALE_SEARCH",
      "STALE_ROADMAP",
      "DUPLICATE_RELATION",
    ].includes(code)
    ? 409
    : 500;
  let message = error instanceof Error ? error.message : String(error);
  for (const root of [...roots].sort((a, b) => b.length - a.length)) {
    message = message.split(root + path.sep).join("").split(root).join(".");
  }
  return { status, value: { error: message, code } };
}
export function intParam(
  url: URL,
  name: string,
  fallback: number,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  return n;
}
export function boolParam(url: URL, name: string): boolean {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "false" || raw === "0") return false;
  if (raw === "true" || raw === "1") return true;
  throw new ValidationError(`${name} must be true or false`);
}
export function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new ValidationError("Invalid URL encoding");
  }
}
