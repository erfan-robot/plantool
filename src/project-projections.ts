// Canonical IO adapters for project projections. Keep record loading and
// validation shared with the ticket/comment/relation APIs, in disk order.
import path from "node:path";
import {
  contextFrom,
  type ContextHost,
  type ContextOptions,
} from "./agent-context.ts";
import {
  type KeywordSearchHost,
  type KeywordSearchOptions,
  type KeywordSearchPageOptions,
  searchPageFrom,
  searchProjectFrom,
} from "./keyword-search.ts";
import {
  buildTreeFrom,
  type RoadmapHost,
  roadmapStructureFrom,
} from "./roadmap-structure.ts";
import {
  backfillCompletionFrom,
  type CompletionBackfillOptions,
  timelineFrom,
  type TimelineHost,
  type TimelineTicket,
} from "./roadmap-timeline.ts";
import {
  readinessOf,
  withLock,
  workGraph,
  type WorkGraphProject,
} from "./workflow.ts";
import { resolvedCodePlan } from "./design-api.ts";
import { validateCodePlanShape } from "./design-model.ts";
import { validatePlanningFields } from "./decision-model.ts";
import { validateProjectRecords } from "./project-validation.ts";
import { ticketInputValidator } from "./ticket-model.ts";
import { decodeTicketRecord, type TicketApi } from "./ticket-api.ts";
import {
  type CommentApi,
  decodeComment,
  decodeRelationship,
  type RelationshipApi,
} from "./comment-relation-api.ts";
import {
  type CanonicalRecord,
  listJson,
  type RecordStorageHost,
  writeJson,
} from "./record-storage.ts";
import {
  DESIGN_FOLDERS,
  loadProjectState,
  type ProjectState,
  ticketRef,
} from "./project-config.ts";
import { idPath, ticketKey } from "./storage-primitives.ts";
import { ValidationError } from "./errors.ts";
import type {
  FullTreeRow,
  RoadmapStructureOptions,
  TimelineOptions,
  TreeOptions,
  TreeResult,
  TreeRow,
} from "./planning-types.ts";
import type { DecisionApi } from "./decision-api.ts";
import type { DocumentApi } from "./document-api.ts";
import type { BlueprintApi } from "./blueprints.ts";
import type { ChecklistApi } from "./checklists.ts";

export const validateTicketInput = ticketInputValidator({
  validateCodePlanShape,
  validatePlanningFields,
});

type ReadProject =
  & Pick<ProjectState, "root" | "config" | "key">
  & RecordStorageHost;
type RoadmapProject = ReadProject & WorkGraphProject & {
  tickets: Pick<TicketApi, "list" | "get">;
};
type SearchProject = ReadProject & { documents: Pick<DocumentApi, "list"> };
type ContextProject = SearchProject & RoadmapProject & {
  comments: Pick<CommentApi, "list">;
  relations: Pick<RelationshipApi, "list">;
  decisions: Pick<DecisionApi, "evaluate">;
  blueprints: Pick<BlueprintApi, "expected">;
  checklists: Pick<ChecklistApi, "coverage">;
};

async function readTickets(p: ReadProject) {
  return (await listJson(p, "tickets")).map((record) =>
    decodeTicketRecord(record, p, validateTicketInput)
  );
}

function roadmapHost(p: RoadmapProject): RoadmapHost {
  return {
    tickets: () => readTickets(p),
    relations: async () =>
      (await listJson(p, "relationships")).map(decodeRelationship),
    getTicket: (ref) => p.tickets.get(ref),
    resolveTicket: (ref) => ticketRef(p, ref),
    ticketKey: (ticket) => ticketKey(p, ticket),
    graph: () => workGraph(p),
    statuses: p.config.statuses,
    designState: async () => {
      const out: string[] = [];
      for (const folder of DESIGN_FOLDERS) {
        out.push(
          ...(await listJson(p, folder)).map((x) =>
            `${folder}:${x.id}:${x.updatedAt ?? x.createdAt}`
          ),
        );
      }
      return out;
    },
  };
}

export function buildTree(
  p: RoadmapProject,
  id?: string | null,
  options?: TreeOptions & { fields?: "full"; withTotal?: false },
): Promise<FullTreeRow[]>;
export function buildTree(
  p: RoadmapProject,
  id: string | null,
  options: TreeOptions & { fields: "row"; withTotal?: false },
): Promise<TreeRow[]>;
export function buildTree(
  p: RoadmapProject,
  id?: string | null,
  options?: TreeOptions,
): Promise<TreeResult>;
export function buildTree(
  p: RoadmapProject,
  id?: string | null,
  options?: TreeOptions,
): Promise<TreeResult> {
  return buildTreeFrom(roadmapHost(p), id, options);
}
export function roadmapStructure(
  p: RoadmapProject,
  id?: string | null,
  options?: RoadmapStructureOptions,
) {
  return roadmapStructureFrom(roadmapHost(p), id, options);
}
// Historic completion projections only require these fields. In particular,
// older outcome strings and invalid date strings must not disappear or prevent
// a dry-run repair report. Never turn this tolerant snapshot into a write.
function timelineTicket(record: CanonicalRecord): TimelineTicket {
  const {
    id,
    number,
    title,
    status,
    kind,
    parentId,
    updatedAt,
    completedAt,
    completedAtSource,
    outcome,
  } = record;
  if (
    typeof title !== "string" || typeof status !== "string" ||
    typeof updatedAt !== "string" ||
    (kind != null && typeof kind !== "string") ||
    (parentId != null && typeof parentId !== "string") ||
    (completedAt != null && typeof completedAt !== "string") ||
    (completedAtSource != null && typeof completedAtSource !== "string")
  ) {
    throw new ValidationError("Invalid timeline record: " + id, { id });
  }
  return {
    id,
    title,
    status,
    updatedAt,
    number: typeof number === "number" ? number : undefined,
    kind: kind ?? undefined,
    parentId: parentId ?? null,
    completedAt: completedAt ?? undefined,
    completedAtSource: completedAtSource ?? undefined,
    outcome,
  };
}
function timelineHost(p: ReadProject): TimelineHost {
  return {
    tickets: async () => (await listJson(p, "tickets")).map(timelineTicket),
    ticketKey: (ticket) => ticketKey(p, ticket),
  };
}
export function timeline(p: ReadProject, options?: TimelineOptions) {
  return timelineFrom(timelineHost(p), options);
}
export function backfillCompletion(
  p: ReadProject & { tickets: Pick<TicketApi, "getVersioned"> },
  options?: CompletionBackfillOptions,
) {
  return backfillCompletionFrom({
    ...timelineHost(p),
    lock: (name, fn) => withLock(p, name, fn),
    getVersioned: (id) => p.tickets.getVersioned(id),
    writeTicket: async (ticket, revision) => {
      await writeJson(p, "tickets", ticket, { expectedRevision: revision });
    },
  }, options);
}
export function validateProject(
  p: Pick<ProjectState, "dir" | "config" | "key">,
) {
  return validateProjectRecords(p, validateTicketInput);
}
function recordPath(
  p: ReadProject,
  folder: string,
  id: string,
  ext?: ".md",
): string {
  return path.relative(p.root, idPath(path.join(p.dir, folder), id, ext)).split(
    path.sep,
  ).join("/");
}
function keywordSearchHost(p: SearchProject): KeywordSearchHost {
  return {
    tickets: () => readTickets(p),
    comments: async () => (await listJson(p, "comments")).map(decodeComment),
    documents: (kind) => p.documents.list(kind),
    ticketKey: (ticket) => ticketKey(p, ticket),
    recordPath: (folder, id, ext) => recordPath(p, folder, id, ext),
  };
}
export function searchProject(
  p: SearchProject,
  query: string,
  options?: KeywordSearchOptions,
) {
  return searchProjectFrom(keywordSearchHost(p), query, options);
}
export function searchPage(
  p: SearchProject,
  query: string,
  options?: KeywordSearchPageOptions,
) {
  return searchPageFrom(keywordSearchHost(p), query, options);
}
export function contextFor(
  p: ContextProject,
  id: string,
  options?: ContextOptions,
) {
  const host: ContextHost = {
    ...keywordSearchHost(p),
    // Refresh only the declared commands; don't overwrite a live handle's
    // configuration revision or silently attach to a replaced project.
    checks: async () => {
      const fresh = await loadProjectState({ cwd: p.root });
      if (
        fresh.root !== p.root || fresh.config.projectId !== p.config.projectId
      ) {
        throw new ValidationError(
          "Project identity changed; reopen the project",
        );
      }
      return fresh.config.checks;
    },
    recordPath: (folder, id, ext) => recordPath(p, folder, id, ext),
    resolveTicket: (ref) => ticketRef(p, ref),
    getTicket: (ref) => p.tickets.get(ref),
    relationships: (ref) => p.relations.list(ref),
    comments: (ref) => p.comments.list(ref),
    readiness: async (ticket) => readinessOf(await workGraph(p), ticket),
    resolvedCodePlan: (ticket) => resolvedCodePlan(p, ticket),
    decision: (ref) => p.decisions.evaluate(ref),
    expected: (ref) => p.blueprints.expected(ref),
    checklist: (ref) => p.checklists.coverage(ref),
  };
  return contextFrom(host, id, options);
}
