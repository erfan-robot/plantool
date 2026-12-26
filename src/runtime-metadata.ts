// Canonical package identity for CLI and MCP. File location is independent
// of the selected project and is read as data, not a package dependency.
import { readFileSync } from "node:fs";

export interface PackageMetadata {
  readonly name: string;
  readonly version: string;
}
export function parsePackageMetadata(value: unknown): PackageMetadata {
  if (
    typeof value !== "object" || value === null || Array.isArray(value) ||
    !("name" in value) || typeof value.name !== "string" ||
    !value.name.trim() ||
    !("version" in value) || typeof value.version !== "string" ||
    !value.version.trim()
  ) throw new Error("Missing package name or version");
  return { name: value.name, version: value.version };
}
export function packageMetadata(): PackageMetadata {
  const value: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  return parsePackageMetadata(value);
}
export function versionText(
  metadata: PackageMetadata = packageMetadata(),
): string {
  return `${metadata.name} ${metadata.version}`;
}
