// Canonical Git-tracked component lifecycle; same-checkout coordination only.
import path from "node:path";
import { ConflictError, ValidationError } from "./errors.ts";
import {
  DEFAULT_COMPONENT_KINDS,
  resolveComponentFrom,
} from "./design-model.ts";
import { NAME_RE } from "./schema.ts";
import {
  assertSafePath,
  checkId,
  idPath,
  nowIso,
  UUID_RE,
  uuidv7,
} from "./storage-primitives.ts";
import {
  type CanonicalRecord,
  listJson,
  readJson,
  writeJson,
} from "./record-storage.ts";
import { withLock } from "./checkout-lock.ts";
import type { Component } from "./planning-types.ts";
import type { ProjectState } from "./project-config.ts";

export interface ComponentCreateInput {
  kind: string;
  name: string;
  parentId?: string | null;
  description?: string;
}
export interface ComponentPatch {
  kind?: string;
  name?: string;
  parentId?: string | null;
  description?: string;
}
export interface ComponentApi {
  create(input: ComponentCreateInput): Promise<Component>;
  update(ref: string, patch: ComponentPatch): Promise<Component>;
  get(id: string): Promise<Component>;
  list(): Promise<Component[]>;
  resolve(ref: string): Promise<Component>;
}
type StoredComponent = Component & CanonicalRecord;
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const fields = new Set(["kind", "name", "parentId", "description"]);
function validatePatch(raw: unknown): ComponentPatch {
  if (!isRecord(raw)) {
    throw new ValidationError("Component input must be an object");
  }
  for (const key of Object.keys(raw)) {
    if (!fields.has(key)) {
      throw new ValidationError(`Unknown or managed component field: ${key}`);
    }
  }
  const patch: ComponentPatch = {};
  if (raw.kind !== undefined) {
    if (typeof raw.kind !== "string" || !raw.kind.trim()) {
      throw new ValidationError("Component kind must be a nonempty string");
    }
    patch.kind = raw.kind;
  }
  if (raw.name !== undefined) {
    if (typeof raw.name !== "string" || !NAME_RE.test(raw.name)) {
      throw new ValidationError(
        `Invalid component name "${raw.name}" (letters, digits, _ and -; no dots)`,
      );
    }
    patch.name = raw.name;
  }
  if (raw.description !== undefined) {
    if (typeof raw.description !== "string") {
      throw new ValidationError("Component description must be a string");
    }
    patch.description = raw.description;
  }
  if (raw.parentId !== undefined) {
    if (
      raw.parentId !== null &&
      (typeof raw.parentId !== "string" || !raw.parentId.trim())
    ) throw new ValidationError("Component parent must be an id, name or null");
    patch.parentId = raw.parentId;
  }
  return patch;
}
/** Read validation leaves custom kinds and unknown extensions intact. Diagnostics
 * can report unknown kinds and dangling/cyclic parent links separately. */
export function decodeComponent(record: CanonicalRecord): StoredComponent {
  checkId(record.id);
  if (
    typeof record.name !== "string" || !NAME_RE.test(record.name) ||
    typeof record.kind !== "string" || !record.kind.trim() ||
    typeof record.description !== "string" ||
    !(record.parentId === null ||
      (typeof record.parentId === "string" && UUID_RE.test(record.parentId))) ||
    typeof record.createdAt !== "string" || typeof record.updatedAt !== "string"
  ) {
    throw new ValidationError(`Invalid persisted component: ${record.id}`, {
      id: record.id,
    });
  }
  return record as StoredComponent;
}
/** Validate proposed ancestry, including already-corrupted parent chains. */
function assertParent(
  components: readonly Component[],
  parentId: string | null,
  self?: string,
) {
  const byId = new Map(components.map((c) => [c.id, c])),
    seen = new Set<string>();
  for (let id = parentId; id;) {
    if (id === self || seen.has(id)) {
      throw new ValidationError(
        "Component parent would create or join a cycle",
        { id, parentId },
      );
    }
    seen.add(id);
    const parent = byId.get(id);
    if (!parent) {
      throw new ValidationError(
        `Component parent chain refers to missing component ${id}`,
        { id, parentId },
      );
    }
    id = parent.parentId;
  }
}
function assertUnique(
  all: readonly Component[],
  name: string,
  parentId: string | null,
  except?: string,
) {
  if (
    all.some((c) =>
      c.id !== except && c.parentId === parentId && c.name === name
    )
  ) throw new ConflictError(`A component named ${name} already exists here`);
}
export function componentApi(p: ProjectState): ComponentApi {
  const kinds = (): readonly string[] =>
    p.config.componentKinds ?? DEFAULT_COMPONENT_KINDS;
  const list = async () =>
    (await listJson(p, "components")).map(decodeComponent);
  const read = async (id: string) => {
    checkId(id);
    const file = idPath(path.join(p.dir, "components"), id);
    await assertSafePath(p.dir, file);
    const { value, revision } = await readJson(file);
    return { component: decodeComponent(value), revision };
  };
  return {
    list,
    async get(id) {
      return (await read(id)).component;
    },
    async resolve(ref) {
      return resolveComponentFrom(await list(), ref);
    },
    async create(input) {
      const patch = validatePatch(input),
        { kind, name, description = "", parentId: parentRef = null } = patch;
      if (!kind || !kinds().includes(kind)) {
        throw new ValidationError(
          `Component kind must be one of: ${kinds().join(", ")}`,
        );
      }
      if (!name) throw new ValidationError("Component name is required");
      return withLock(p, "component-hierarchy", async () => {
        const all = await list(),
          parentId = parentRef === null
            ? null
            : resolveComponentFrom(all, parentRef).id;
        assertParent(all, parentId);
        assertUnique(all, name, parentId);
        const now = nowIso();
        const rec: StoredComponent = {
          schemaVersion: 1,
          id: uuidv7(),
          kind,
          name,
          description,
          parentId,
          createdAt: now,
          updatedAt: now,
        };
        return writeJson(p, "components", rec, { create: true });
      });
    },
    async update(ref, rawPatch) {
      const patch = validatePatch(rawPatch);
      return withLock(p, "component-hierarchy", async () => {
        const all = await list(), resolved = resolveComponentFrom(all, ref);
        const { component: current, revision } = await read(resolved.id);
        const next: StoredComponent = {
          ...current,
          ...patch,
          updatedAt: nowIso(),
        };
        if (!kinds().includes(next.kind)) {
          throw new ValidationError(`Unknown component kind: ${next.kind}`);
        }
        if (patch.parentId !== undefined) {
          next.parentId = patch.parentId === null
            ? null
            : resolveComponentFrom(all, patch.parentId).id;
          if (next.parentId !== current.parentId) {
            assertParent(all, next.parentId, current.id);
          }
        }
        assertUnique(all, next.name, next.parentId, current.id);
        return writeJson(p, "components", next, { expectedRevision: revision });
      });
    },
  };
}
