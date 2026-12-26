// Canonical Markdown document storage, shared by CLI, HTTP and project reads.
// This deliberately preserves the existing JSON-valued front matter format;
// it is not a YAML parser and needs no external dependencies.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ConflictError,
  NotFoundError,
  StorageError,
  UnsupportedSchemaVersionError,
  ValidationError,
} from "./errors.ts";
import {
  assertSafePath,
  checkId,
  exists,
  hash,
  idPath,
  nowIso,
  uuidv7,
} from "./storage-primitives.ts";
import {
  DOCUMENT_FOLDERS,
  type ProjectState,
  sortRecords,
} from "./project-config.ts";
import { cached, listJson } from "./record-storage.ts";

export type DocumentKind = typeof DOCUMENT_FOLDERS[number];
export interface DocumentMetadata extends Record<string, unknown> {
  schemaVersion: 1;
  id: string;
  title: string;
  status: string;
  links?: string[]; // Legacy Markdown may omit the links header.
  createdAt: string;
  updatedAt: string;
}
export interface PlanningDocument extends DocumentMetadata {
  body: string;
}
export interface DocumentPatch {
  title?: string;
  status?: string;
  body?: string;
  links?: string[];
}
export interface DocumentCreateInput extends DocumentPatch {
  title: string;
}
export interface DocumentVersion {
  document: PlanningDocument;
  revision: string;
}
export interface DocumentUpdateResult extends DocumentVersion {
  changed: boolean;
}
export interface DocumentUpdateOptions {
  expectedRevision?: string;
}
export interface DocumentApi {
  create(
    kind: DocumentKind,
    input: DocumentCreateInput,
  ): Promise<PlanningDocument>;
  list(
    kind: DocumentKind,
    options?: { body?: true },
  ): Promise<PlanningDocument[]>;
  list(
    kind: DocumentKind,
    options: { body: false },
  ): Promise<DocumentMetadata[]>;
  list(
    kind: DocumentKind,
    options: { body?: boolean },
  ): Promise<DocumentMetadata[]>;
  get(kind: DocumentKind, id: string): Promise<PlanningDocument>;
  getVersioned(kind: DocumentKind, id: string): Promise<DocumentVersion>;
  update(
    kind: DocumentKind,
    id: string,
    patch?: DocumentPatch,
    options?: DocumentUpdateOptions,
  ): Promise<DocumentUpdateResult>;
}
export type DocumentLock = <T>(
  key: string,
  action: () => Promise<T>,
) => Promise<T>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const errorCode = (error: unknown) => isRecord(error) ? error.code : undefined;
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function checkDocumentKind(kind: unknown): asserts kind is DocumentKind {
  if (!DOCUMENT_FOLDERS.some((value) => value === kind)) {
    throw new ValidationError(`Unknown document type: ${kind}`);
  }
}
function checkLinkIds(links: unknown): asserts links is string[] {
  if (!Array.isArray(links)) {
    throw new ValidationError("Document links must be an array of entity IDs");
  }
  for (const id of links) checkId(id);
}
const headerKeys = [
  "schemaVersion",
  "id",
  "title",
  "status",
  "links",
  "createdAt",
  "updatedAt",
] as const;
const fieldKeys = ["title", "status", "links", "body"] as const;
export function checkDocumentInput(
  input: unknown,
  create: true,
): asserts input is DocumentCreateInput;
export function checkDocumentInput(
  input: unknown,
  create: false,
): asserts input is DocumentPatch;
export function checkDocumentInput(
  input: unknown,
  create: boolean,
): asserts input is DocumentPatch {
  if (!isRecord(input)) {
    throw new ValidationError("Document input must be an object");
  }
  for (const key of Object.keys(input)) {
    if (!fieldKeys.some((name) => name === key)) {
      throw new ValidationError(`Unknown document field: ${key}`);
    }
  }
  if (
    (create || input.title !== undefined) &&
    (typeof input.title !== "string" || !input.title.trim())
  ) {
    throw new ValidationError("Document title is required");
  }
  if (input.body !== undefined && typeof input.body !== "string") {
    throw new ValidationError("Document body must be text");
  }
  if (input.status !== undefined && typeof input.status !== "string") {
    throw new ValidationError(`Unknown status: ${input.status}`);
  }
  if (input.links !== undefined) checkLinkIds(input.links);
}
function revisionOption(options: unknown): string | undefined {
  if (!isRecord(options)) {
    throw new ValidationError("Document update options must be an object");
  }
  if (
    options.expectedRevision !== undefined &&
    (typeof options.expectedRevision !== "string" ||
      !options.expectedRevision.trim())
  ) {
    throw new ValidationError(
      "expectedRevision must be a non-empty revision token",
    );
  }
  return options.expectedRevision as string | undefined;
}

export function parseDocument(text: string, file: string): PlanningDocument {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(
    text.replace(/\r\n/g, "\n"),
  );
  if (!match) throw new ValidationError(`Invalid Markdown metadata at ${file}`);
  const metadata: Record<string, unknown> = Object.create(null);
  for (const line of match[1].split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon), value = line.slice(colon + 1).trim();
    if (Object.hasOwn(metadata, key) || key === "body") {
      throw new ValidationError(
        `Duplicate or reserved Markdown metadata key: ${key}`,
        { path: file },
      );
    }
    try {
      metadata[key] = JSON.parse(value);
    } catch {
      metadata[key] = value;
    }
  }
  if (metadata.schemaVersion !== 1) {
    throw new UnsupportedSchemaVersionError(
      `Unsupported document schema version at ${file}`,
    );
  }
  checkId(metadata.id);
  if (metadata.id !== path.basename(file, ".md")) {
    throw new ValidationError(`Document id does not match filename: ${file}`, {
      id: metadata.id,
    });
  }
  if (
    typeof metadata.title !== "string" || !metadata.title.trim() ||
    typeof metadata.status !== "string" || !metadata.status ||
    typeof metadata.createdAt !== "string" ||
    typeof metadata.updatedAt !== "string"
  ) {
    throw new ValidationError(`Invalid document header fields at ${file}`);
  }
  if (metadata.links !== undefined) checkLinkIds(metadata.links);
  // Known fields have been validated; unknown extension header values stay
  // intact, including legacy plain-text header values and link duplicates.
  return { ...metadata, body: match[2] } as PlanningDocument;
}
function encodeDocument(
  document: PlanningDocument,
  storedBody: string,
): string {
  const headers = headerKeys.map((key) =>
    `${key}: ${
      JSON.stringify(key === "links" ? document.links ?? [] : document[key])
    }`
  );
  for (const [key, value] of Object.entries(document)) {
    if (key === "body" || headerKeys.some((name) => name === key)) continue;
    headers.push(`${key}: ${JSON.stringify(value)}`);
  }
  return `---\n${headers.join("\n")}\n---\n${storedBody}`;
}
const normalizedBody = (text: string) =>
  text.replace(/\r\n/g, "\n").replace(/\n+$/, "");

export function documentApi(p: ProjectState, lock: DocumentLock): DocumentApi {
  const fileOf = (kind: DocumentKind, id: string) =>
    idPath(path.join(p.dir, kind), id, ".md");
  const checkStatus = (status: unknown): void => {
    if (
      status !== undefined &&
      (typeof status !== "string" || !p.config.statuses.includes(status))
    ) {
      throw new ValidationError(`Unknown status: ${status}`);
    }
  };
  async function readText(file: string, id: string): Promise<string> {
    await assertSafePath(p.dir, file);
    try {
      if (!(await fs.lstat(file)).isFile()) {
        throw new ValidationError(
          `Planning document is not a regular file: ${file}`,
        );
      }
      return await fs.readFile(file, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        throw new NotFoundError(`Document not found: ${id}`, { id });
      }
      throw error;
    }
  }
  async function listUncached(kind: DocumentKind): Promise<PlanningDocument[]> {
    const base = path.join(p.dir, kind), out: PlanningDocument[] = [];
    await assertSafePath(p.dir, base);
    if (!await exists(base)) return out;
    for (
      const entry of (await fs.readdir(base, { withFileTypes: true }))
        .filter((x) => x.isDirectory()).sort((a, b) =>
          a.name.localeCompare(b.name)
        )
    ) {
      const shard = path.join(base, entry.name);
      await assertSafePath(p.dir, shard);
      for (
        const name of (await fs.readdir(shard)).filter((x) => x.endsWith(".md"))
          .sort()
      ) {
        const file = path.join(shard, name);
        out.push(
          parseDocument(await readText(file, path.basename(name, ".md")), file),
        );
      }
    }
    return out.sort(sortRecords);
  }
  async function listFull(kind: DocumentKind): Promise<PlanningDocument[]> {
    checkDocumentKind(kind);
    return cached(p, `doc:${kind}`, kind, ".md", () => listUncached(kind));
  }
  function list(
    kind: DocumentKind,
    options?: { body?: true },
  ): Promise<PlanningDocument[]>;
  function list(
    kind: DocumentKind,
    options: { body: false },
  ): Promise<DocumentMetadata[]>;
  function list(
    kind: DocumentKind,
    options: { body?: boolean },
  ): Promise<DocumentMetadata[]>;
  async function list(
    kind: DocumentKind,
    options: { body?: boolean } = {},
  ): Promise<DocumentMetadata[]> {
    if (
      !isRecord(options) ||
      (options.body !== undefined && typeof options.body !== "boolean")
    ) {
      throw new ValidationError("Document list body must be a boolean");
    }
    const docs = await listFull(kind);
    return options.body !== false
      ? docs
      : docs.map(({ body: _, ...metadata }) => metadata);
  }
  async function checkLinks(links: string[], previous: string[] = []) {
    checkLinkIds(links);
    const known = new Set((await listJson(p, "tickets")).map((t) => t.id));
    for (const kind of DOCUMENT_FOLDERS) {
      for (const document of await listFull(kind)) {
        known.add(document.id);
      }
    }
    const counts = (items: string[]) => {
      const result = new Map<string, number>();
      for (const item of items) result.set(item, (result.get(item) ?? 0) + 1);
      return result;
    };
    const before = counts(previous), after = counts(links);
    const unknown = [...after.keys()].filter((id) =>
      !known.has(id) && !before.has(id)
    );
    if (unknown.length) {
      throw new ValidationError(
        `Document links refer to unknown tickets or documents: ${
          unknown.join(", ")
        }`,
        { unknown },
      );
    }
    const duplicates = [...after].filter(([id, n]) =>
      n > 1 && n > (before.get(id) ?? 0)
    ).map(([id]) => id);
    if (duplicates.length) {
      throw new ValidationError(
        `Document already links to: ${duplicates.join(", ")}`,
        { duplicates },
      );
    }
  }
  async function getVersioned(
    kind: DocumentKind,
    id: string,
  ): Promise<DocumentVersion> {
    checkDocumentKind(kind);
    checkId(id);
    const file = fileOf(kind, id), text = await readText(file, id);
    return { document: parseDocument(text, file), revision: hash(text) };
  }
  return {
    async create(kind, input) {
      checkDocumentKind(kind);
      checkDocumentInput(input, true);
      checkStatus(input.status);
      const links = input.links ?? [];
      await checkLinks(links);
      const id = uuidv7(), date = nowIso();
      const value: PlanningDocument = {
        schemaVersion: 1,
        id,
        title: input.title.trim(),
        status: input.status ??
          (p.config.statuses.includes("todo") ? "todo" : p.config.statuses[0]),
        links,
        createdAt: date,
        updatedAt: date,
        body: input.body ?? "",
      };
      const file = fileOf(kind, id);
      await assertSafePath(p.dir, path.dirname(file));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await assertSafePath(p.dir, file);
      await fs.writeFile(file, encodeDocument(value, value.body + "\n"), {
        flag: "wx",
      });
      return value;
    },
    list,
    get: async (kind, id) => (await getVersioned(kind, id)).document,
    getVersioned,
    async update(kind, id, patch = {}, options = {}) {
      checkDocumentKind(kind);
      checkId(id);
      checkDocumentInput(patch, false);
      const expectedRevision = revisionOption(options);
      return lock(`document-write-${kind}-${id}`, async () => {
        const { document: current, revision } = await getVersioned(kind, id);
        if (expectedRevision !== undefined && expectedRevision !== revision) {
          throw new ConflictError(`Document changed since it was read: ${id}`, {
            id,
            revision,
          });
        }
        checkStatus(patch.status);
        const next: PlanningDocument = { ...current };
        if (patch.title !== undefined) next.title = patch.title.trim();
        if (patch.status !== undefined) next.status = patch.status;
        if (
          patch.body !== undefined &&
          normalizedBody(patch.body) !== normalizedBody(current.body)
        ) {
          next.body = normalizedBody(patch.body) + "\n";
        }
        if (patch.links !== undefined) {
          await checkLinks(patch.links, current.links ?? []);
          next.links = [...patch.links];
        }
        const same = next.title === current.title &&
          next.status === current.status &&
          next.body === current.body &&
          JSON.stringify(next.links ?? []) ===
            JSON.stringify(current.links ?? []);
        if (same) return { document: current, revision, changed: false };
        next.updatedAt = nowIso();
        const file = fileOf(kind, id),
          temp = `${file}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
        const text = encodeDocument(next, next.body);
        const verifyRevision = async () => {
          const latest = hash(await readText(file, id));
          if (latest !== revision) {
            throw new ConflictError(
              `Document changed since it was read: ${id}`,
              { id, revision: latest },
            );
          }
        };
        try {
          await verifyRevision();
          await fs.writeFile(temp, text, { flag: "wx" });
          await verifyRevision();
          await fs.rename(temp, file);
        } catch (error) {
          await fs.rm(temp, { force: true }).catch(() => {});
          if (
            error instanceof ConflictError ||
            error instanceof ValidationError || error instanceof NotFoundError
          ) throw error;
          throw new StorageError(
            `Could not atomically write ${file}: ${errorMessage(error)}`,
          );
        }
        return {
          document: parseDocument(text, file),
          revision: hash(text),
          changed: true,
        };
      });
    },
  };
}
