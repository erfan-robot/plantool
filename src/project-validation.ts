// Canonical read-only diagnostics. Unlike normal APIs, validation can inspect
// healthy records even when a sibling record cannot be decoded.
import fs from "node:fs/promises";
import path from "node:path";
import { assertSafePath, checkId, ticketKey } from "./storage-primitives.ts";
import {
  type CanonicalRecord,
  folderStamp,
  readJson,
} from "./record-storage.ts";
import { DOCUMENT_FOLDERS, type ProjectState } from "./project-config.ts";
import { parseDocument, type PlanningDocument } from "./document-api.ts";
import {
  blockingCycleNodes,
  decodeComment,
  decodeRelationship,
  type RelationshipRecord,
} from "./comment-relation-api.ts";
import { decodeContract, decodeType } from "./schema-record-api.ts";
import { decodeComponent } from "./component-api.ts";
import { fieldWarnings } from "./fields.ts";
import type { ticketInputValidator } from "./ticket-model.ts";
import { ValidationError } from "./errors.ts";

export interface ProjectValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  counts: {
    tickets: number;
    documents: number;
    relationships: number;
    comments: number;
    components: number;
    types: number;
    contracts: number;
  };
}

type ValidationHost = Pick<ProjectState, "dir" | "config" | "key">;
type TicketValidator = ReturnType<typeof ticketInputValidator>;
type Scan<T> = { records: T[]; complete: boolean };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function scan<T>(
  p: ValidationHost,
  folder: string,
  extension: string,
  errors: string[],
  decode: (file: string) => Promise<T>,
): Promise<Scan<T>> {
  const records: T[] = [];
  let complete = true;
  try {
    const { files } = await folderStamp(p, folder, extension);
    for (const file of files) {
      try {
        await assertSafePath(p.dir, file);
        if (!(await fs.lstat(file)).isFile()) {
          throw new ValidationError("Canonical record is not a regular file");
        }
        records.push(await decode(file));
      } catch (error) {
        complete = false;
        errors.push(`${folder}/${path.basename(file)}: ${message(error)}`);
      }
    }
  } catch (error) {
    complete = false;
    errors.push(`${folder}: ${message(error)}`);
  }
  return { records, complete };
}

export async function validateProjectRecords(
  p: ValidationHost,
  validateTicket: TicketValidator,
): Promise<ProjectValidationResult> {
  const errors: string[] = [], warnings: string[] = [];
  const json = (folder: string) =>
    scan(
      p,
      folder,
      ".json",
      errors,
      async (file) => (await readJson(file)).value,
    );
  const ts = await json("tickets"),
    cs = await json("comments"),
    rs = await json("relationships"),
    cm = await json("components"),
    ty = await json("types"),
    co = await json("contracts");
  const tickets = ts.records,
    comments = cs.records,
    relations = rs.records,
    components = cm.records,
    types = ty.records,
    contracts = co.records;
  const documents: PlanningDocument[] = [];
  let documentsComplete = true;
  for (const kind of DOCUMENT_FOLDERS) {
    const result = await scan(
      p,
      kind,
      ".md",
      errors,
      async (file) => parseDocument(await fs.readFile(file, "utf8"), file),
    );
    documents.push(...result.records);
    documentsComplete &&= result.complete;
  }
  const check = (label: string, action: () => void): boolean => {
    try {
      action();
      return true;
    } catch (error) {
      errors.push(`${label}: ${message(error)}`);
      return false;
    }
  };
  const ids = new Set<string>(), ticketMap = new Map<string, CanonicalRecord>();
  for (const t of tickets) {
    if (ids.has(t.id)) errors.push(`Duplicate ticket id ${t.id}`);
    ids.add(t.id);
    ticketMap.set(t.id, t);
    check(`Ticket ${t.id}`, () => {
      checkId(t.id);
      validateTicket(t, p.config.statuses, { fields: p.config.fields }, true);
    });
  }
  for (const t of tickets) {
    if (
      ts.complete && typeof t.parentId === "string" && t.parentId &&
      !ids.has(t.parentId)
    ) {
      errors.push(`Missing parent ${t.parentId} for ${t.id}`);
    }
  }
  const done = new Set<string>();
  for (const t of tickets) {
    let n: string | null = t.id;
    const seen = new Set<string>();
    while (n) {
      if (seen.has(n)) {
        errors.push(`Parent cycle at ${n}`);
        break;
      }
      if (done.has(n)) break;
      seen.add(n);
      const parent: unknown = ticketMap.get(n)?.parentId;
      n = typeof parent === "string" ? parent : null;
    }
    for (const id of seen) done.add(id);
  }
  const docIds = new Set<string>(), unique = new Set(ids);
  const register = (id: string) => {
    check(`Entity ${id}`, () => checkId(id));
    if (unique.has(id)) errors.push(`Duplicate entity id ${id}`);
    unique.add(id);
  };
  for (const d of documents) {
    if (docIds.has(d.id)) errors.push(`Duplicate document id ${d.id}`);
    docIds.add(d.id);
    register(d.id);
  }
  for (
    const r of [
      ...comments,
      ...relations,
      ...components,
      ...types,
      ...contracts,
    ]
  ) register(r.id);
  const componentIds = new Set(components.map((c) => c.id));
  for (const c of components) {
    check(`Component ${c.id}`, () => decodeComponent(c));
    if (c.parentId != null) {
      check(`Component ${c.id} parent`, () => checkId(c.parentId));
      if (
        cm.complete && typeof c.parentId === "string" &&
        !componentIds.has(c.parentId)
      ) {
        errors.push(`Component ${c.id} refers to missing parent ${c.parentId}`);
      }
    }
  }
  const contractFor = new Set<string>();
  for (const k of contracts) {
    check(`Contract ${k.id}`, () => decodeContract(k));
    if (typeof k.componentId !== "string") {
      errors.push(`Contract ${k.id} has an invalid component id`);
      continue;
    }
    check(`Contract ${k.id} component`, () => checkId(k.componentId));
    if (cm.complete && !componentIds.has(k.componentId)) {
      errors.push(
        `Contract ${k.id} refers to missing component ${k.componentId}`,
      );
    }
    if (contractFor.has(k.componentId)) {
      errors.push(`Component ${k.componentId} has more than one contract`);
    }
    contractFor.add(k.componentId);
  }
  const typeNames = new Set<string>();
  for (const t of types) {
    check(`Type ${t.id}`, () => decodeType(t));
    if (typeof t.name !== "string" || !t.name.trim()) {
      errors.push(`Type ${t.id} has an invalid name`);
      continue;
    }
    if (typeNames.has(t.name)) errors.push(`Duplicate type name ${t.name}`);
    typeNames.add(t.name);
  }
  for (const t of tickets) {
    // The domain validator above reports malformed shapes; only traverse
    // well-formed references here, so one bad list cannot abort diagnostics.
    if (!isRecord(t.codePlan)) continue;
    for (const [key, list] of Object.entries(t.codePlan)) {
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        if (
          cm.complete && isRecord(entry) &&
          typeof entry.component === "string" &&
          !componentIds.has(entry.component)
        ) {
          errors.push(
            `Ticket ${t.id} codePlan.${key} refers to missing component ${entry.component}`,
          );
        }
      }
    }
  }
  for (const c of comments) {
    check(`Comment ${c.id}`, () => {
      decodeComment(c);
    });
    if (ts.complete && typeof c.ticketId === "string" && !ids.has(c.ticketId)) {
      errors.push(`Comment ${c.id} refers to missing ticket ${c.ticketId}`);
    }
  }
  for (const d of documents) {
    for (const target of d.links ?? []) {
      if (
        ts.complete && documentsComplete && !ids.has(target) &&
        !docIds.has(target)
      ) errors.push(`Document ${d.id} links to missing entity ${target}`);
    }
  }
  const edges: RelationshipRecord[] = [];
  for (const r of relations) {
    if (
      check(`Relationship ${r.id}`, () => {
        edges.push(decodeRelationship(r));
      })
    ) {
      if (
        ts.complete &&
        (!ids.has(edges.at(-1)!.sourceId) || !ids.has(edges.at(-1)!.targetId))
      ) errors.push(`Dangling relationship ${r.id}`);
    }
  }
  const cycles = blockingCycleNodes(edges);
  if (cycles.size) {
    errors.push(
      `Blocking dependency cycle involves ${[...cycles].sort().join(", ")}`,
    );
  }
  const byNumber = new Map<number, string[]>();
  for (const t of tickets) {
    if (typeof t.number === "number" && Number.isInteger(t.number)) {
      const list = byNumber.get(t.number) ?? [];
      list.push(t.id);
      byNumber.set(t.number, list);
    }
  }
  for (const [n, list] of byNumber) {
    if (list.length > 1) {
      warnings.push(
        `Ticket key ${p.key}-${n} is used by ${list.length} tickets (${
          list.join(", ")
        }); run plantool keys renumber`,
      );
    }
  }
  for (const t of tickets) {
    const key = ticketKey(p, { number: t.number }) ?? t.id;
    check(`Ticket ${key}`, () => {
      const extra = fieldWarnings(t, { fields: p.config.fields });
      if (extra.length) {
        warnings.push(
          `Ticket ${key} (${
            t.kind ?? "task"
          }) has fields that do not belong to its kind: ${extra.join(", ")}`,
        );
      }
    });
    if (isRecord(t.decision) && t.decision.pendingTransition !== undefined) {
      errors.push(
        `Ticket ${key}: interrupted or active decision transition; inspect decision.pendingTransition and Git changes before recovery (docs/evolution/DECISION-RECOVERY.md)`,
      );
    }
    if (t.status === "done" && !t.completedAt) {
      warnings.push(
        `Ticket ${key} is done without completedAt; run roadmap backfill-completion`,
      );
    }
    if (
      t.completedAt !== undefined &&
      (typeof t.completedAt !== "string" ||
        !Number.isFinite(Date.parse(t.completedAt)))
    ) errors.push(`Ticket ${key} has an invalid completedAt timestamp`);
  }
  const unnumbered = tickets.filter((t) => !Number.isInteger(t.number)).length;
  if (unnumbered) {
    warnings.push(
      `${unnumbered} ticket(s) have no number yet; run plantool keys init`,
    );
  }
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    counts: {
      tickets: tickets.length,
      documents: docIds.size,
      relationships: relations.length,
      comments: comments.length,
      components: components.length,
      types: types.length,
      contracts: contracts.length,
    },
  };
}
