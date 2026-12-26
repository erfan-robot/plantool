// Canonical Git-tracked comments and relationship records.
import fs from "node:fs/promises";
import path from "node:path";
import {
  CycleError,
  NotFoundError,
  PlanError,
  ValidationError,
} from "./errors.ts";
import {
  RELATION_TYPES,
  type RelationType,
  type Ticket,
} from "./planning-types.ts";
import { type ProjectState, sortRecords, ticketRef } from "./project-config.ts";
import { type CanonicalRecord, listJson, writeJson } from "./record-storage.ts";
import {
  assertSafePath,
  checkId,
  idPath,
  nowIso,
  uuidv7,
} from "./storage-primitives.ts";

export interface CommentRecord extends CanonicalRecord {
  ticketId: string;
  body: string;
  author?: string | null; // Legacy comments may omit attribution.
  createdAt: string;
}
export interface CommentInput {
  body: string;
  author?: string;
}
export interface CommentApi {
  add(ticketId: string, input: CommentInput): Promise<CommentRecord>;
  list(ticketId?: string): Promise<CommentRecord[]>;
}
export interface RelationshipRecord extends CanonicalRecord {
  sourceId: string;
  targetId: string;
  type: RelationType;
  createdAt: string;
}
export interface RelationshipApi {
  add(
    sourceId: string,
    targetId: string,
    type: RelationType,
  ): Promise<RelationshipRecord>;
  list(id?: string): Promise<RelationshipRecord[]>;
  remove(id: string): Promise<void>;
}
export type RelationLock = <T>(
  key: string,
  action: () => Promise<T>,
) => Promise<T>;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isRelationType = (type: unknown): type is RelationType =>
  RELATION_TYPES.some((candidate) => candidate === type);
export function checkReference(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ValidationError("Ticket reference must be text");
  }
}
export function checkCommentInput(
  input: unknown,
): asserts input is CommentInput {
  if (
    !isRecord(input) || typeof input.body !== "string" || !input.body.trim()
  ) {
    throw new ValidationError("Comment body is required");
  }
  if (input.author !== undefined && typeof input.author !== "string") {
    throw new ValidationError("Comment author must be text");
  }
}
export function checkRelationType(type: unknown): asserts type is RelationType {
  if (!isRelationType(type)) {
    throw new ValidationError(`Unknown relationship type: ${type}`);
  }
}
export function decodeComment(record: CanonicalRecord): CommentRecord {
  checkId(record.id);
  checkId(record.ticketId);
  if (
    typeof record.body !== "string" || !record.body.trim() ||
    typeof record.createdAt !== "string" ||
    (record.author != null && typeof record.author !== "string")
  ) {
    throw new ValidationError(`Invalid comment record: ${record.id}`, {
      id: record.id,
    });
  }
  return record as CommentRecord; // Retain legacy extension fields, not just core metadata.
}
export function decodeRelationship(
  record: CanonicalRecord,
): RelationshipRecord {
  checkId(record.id);
  checkId(record.sourceId);
  checkId(record.targetId);
  if (
    record.sourceId === record.targetId || !isRelationType(record.type) ||
    typeof record.createdAt !== "string"
  ) {
    throw new ValidationError(`Invalid relationship record: ${record.id}`, {
      id: record.id,
    });
  }
  return record as RelationshipRecord;
}
export function commentApi(
  p: ProjectState,
  getTicket: (id: string) => Promise<Ticket>,
): CommentApi {
  return {
    async add(ref, input) {
      checkReference(ref);
      checkCommentInput(input);
      const ticketId = await ticketRef(p, ref);
      await getTicket(ticketId);
      const record: CommentRecord = {
        schemaVersion: 1,
        id: uuidv7(),
        ticketId,
        body: input.body,
        author: input.author ?? "local",
        createdAt: nowIso(),
      };
      return writeJson(p, "comments", record, { create: true });
    },
    async list(ref) {
      if (ref !== undefined) checkReference(ref);
      const id = ref === undefined ? undefined : await ticketRef(p, ref);
      // A dangling but well-formed legacy reference remains visible for
      // diagnostics and repair; existence is enforced only on a new write.
      return (await listJson(p, "comments")).map(decodeComment)
        .filter((record) => id === undefined || record.ticketId === id).sort(
          sortRecords,
        );
    },
  };
}

type BlockingEdge = { sourceId: string; targetId: string; type: string };
function blockingAdjacency(
  records: readonly BlockingEdge[],
): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  for (const edge of records) {
    if (edge.type !== "blocks") continue;
    const targets = adjacency.get(edge.sourceId) ?? [];
    targets.push(edge.targetId);
    adjacency.set(edge.sourceId, targets);
  }
  return adjacency;
}
export function wouldBlockCycle(
  records: readonly BlockingEdge[],
  source: string,
  target: string,
): boolean {
  const adjacency = blockingAdjacency(records),
    stack = [target],
    seen = new Set<string>();
  while (stack.length) {
    const node = stack.pop()!;
    if (node === source) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    stack.push(...(adjacency.get(node) ?? []));
  }
  return false;
}
/** Iterative cycle diagnostics; preserve back-edge endpoints from the legacy
 * validator. Project validation will filter malformed record shapes separately. */
export function blockingCycleNodes(
  relations: readonly BlockingEdge[],
): Set<string> {
  const adjacency = blockingAdjacency(relations),
    color = new Map<string, 1 | 2>(),
    cyclic = new Set<string>();
  for (const start of adjacency.keys()) {
    if (color.has(start)) continue;
    const stack = [{ id: start, index: 0 }];
    color.set(start, 1);
    while (stack.length) {
      const frame = stack[stack.length - 1],
        edges = adjacency.get(frame.id) ?? [];
      if (frame.index >= edges.length) {
        color.set(frame.id, 2);
        stack.pop();
        continue;
      }
      const next = edges[frame.index++], state = color.get(next);
      if (state === 1) {
        cyclic.add(frame.id);
        cyclic.add(next);
      } else if (state === undefined) {
        color.set(next, 1);
        stack.push({ id: next, index: 0 });
      }
    }
  }
  return cyclic;
}
export function relationApi(
  p: ProjectState,
  lock: RelationLock,
): RelationshipApi {
  const readAll = async () =>
    (await listJson(p, "relationships")).map(decodeRelationship);
  return {
    async add(source, target, type) {
      checkReference(source);
      checkReference(target);
      checkRelationType(type);
      const sourceId = await ticketRef(p, source),
        targetId = await ticketRef(p, target);
      if (sourceId === targetId) {
        throw new ValidationError("Relationship endpoints must differ");
      }
      return lock("relationships", async () => {
        const ids = new Set((await listJson(p, "tickets")).map((t) => t.id));
        if (!ids.has(sourceId) || !ids.has(targetId)) {
          throw new NotFoundError("Relationship endpoint not found");
        }
        const records = await readAll();
        const same = records.find((r) =>
          r.sourceId === sourceId && r.targetId === targetId && r.type === type
        );
        if (same) {
          throw new PlanError(
            "This relationship already exists",
            "DUPLICATE_RELATION",
            { relationshipId: same.id },
          );
        }
        if (type === "blocks" && wouldBlockCycle(records, sourceId, targetId)) {
          throw new CycleError(
            "Blocking relationship would create a dependency cycle",
          );
        }
        const record: RelationshipRecord = {
          schemaVersion: 1,
          id: uuidv7(),
          sourceId,
          targetId,
          type,
          createdAt: nowIso(),
        };
        return writeJson(p, "relationships", record, { create: true });
      });
    },
    async list(ref) {
      if (ref !== undefined) checkReference(ref);
      const id = ref === undefined ? undefined : await ticketRef(p, ref);
      return (await readAll()).filter((r) =>
        id === undefined || r.sourceId === id || r.targetId === id
      ).sort(sortRecords);
    },
    async remove(id) {
      checkId(id);
      await lock("relationships", async () => {
        const file = idPath(path.join(p.dir, "relationships"), id);
        await assertSafePath(p.dir, file);
        try {
          if (!(await fs.lstat(file)).isFile()) {
            throw new ValidationError(
              "Relationship record is not a regular file",
              { id },
            );
          }
          await fs.rm(file);
        } catch (error) {
          if (isRecord(error) && error.code === "ENOENT") {
            throw new NotFoundError(`Relationship not found: ${id}`);
          }
          throw error;
        }
      });
    },
  };
}
