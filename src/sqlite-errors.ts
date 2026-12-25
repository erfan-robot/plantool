// SQLite's cache is derived data, but only confirmed corruption may be
// quarantined. Node exposes SQLite's numeric result code; Deno 2.9's
// node:sqlite compatibility layer exposes ERR_SQLITE_ERROR plus the
// canonical SQLite diagnostic instead.
export function isRepairableCacheError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, errcode, message } = error as {
    code?: unknown;
    errcode?: unknown;
    message?: unknown;
  };
  if (code === "SCHEMA") return true;
  if (typeof errcode === "number") return errcode === 11 || errcode === 26;
  return code === "ERR_SQLITE_ERROR" &&
    (message === "file is not a database" ||
      message === "database disk image is malformed");
}
