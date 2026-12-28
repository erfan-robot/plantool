// Read-only serial batching of the canonical ready queue. External technical
// indexes and PR reservations are inputs, not dependencies of Plantool.
import type { ContextPacket, ContextTicketBrief } from "./agent-context.ts";
import { ConflictError, ValidationError } from "./errors.ts";
import type { NextTicket } from "./planning-types.ts";
import type { Project } from "./project-api-types.ts";
import type { ProjectChecks } from "./project-config.ts";

export interface NextBatchOptions {
  limit?: number;
  budget?: number;
  parentId?: string | null;
  /** Ticket IDs or keys already handled externally (e.g. open PRs). */
  exclude?: readonly string[];
}
type SharedRecords = {
  checks: ProjectChecks[];
  tickets: ContextTicketBrief[];
  relationships: ContextPacket["relationships"];
  comments: ContextPacket["comments"];
  documents: ContextPacket["documents"];
};
type SharedRefs = {
  checks?: number;
  ancestors: number[];
  descendants: number[];
  relationships: number[];
  comments: number[];
  documents: number[];
};
export interface BatchItem {
  row: NextTicket;
  context: Omit<ContextPacket, keyof SharedRefs>;
  refs: SharedRefs;
}
export interface BatchPacket {
  records: SharedRecords;
  items: BatchItem[];
}
export interface NextBatchResult {
  budget: number;
  /** Bytes of each standalone pretty-printed packet, not of its transport. */
  batchBytes: number[];
  batches: BatchPacket[];
  excluded: NextTicket[];
  unmatchedExclusions: string[];
  deferred: {
    row: NextTicket;
    reason: "context-budget" | "context-truncated" | "not-ready";
    minimumBytes?: number;
  }[];
  remainingReady: number;
  readyCount: number;
}
export interface BatchContextEntry {
  row: NextTicket;
  context: ContextPacket;
}
type Entry = BatchContextEntry;
type Host = Pick<Project, "next" | "context">;

export const batchBytes = (packet: BatchPacket): number =>
  new TextEncoder().encode(JSON.stringify(packet, null, 2)).length;

function pack(entries: readonly Entry[]): BatchPacket {
  const records: SharedRecords = {
    checks: [],
    tickets: [],
    relationships: [],
    comments: [],
    documents: [],
  };
  const maps = new Map<object, Map<string, number>>();
  const intern = <T>(list: T[], value: T): number => {
    let ids = maps.get(list);
    if (!ids) maps.set(list, ids = new Map());
    const key = JSON.stringify(value);
    const found = ids.get(key);
    if (found !== undefined) return found;
    const i = list.length;
    list.push(value);
    ids.set(key, i);
    return i;
  };
  return {
    records,
    items: entries.map(({ row, context: packet }) => {
      const {
        checks,
        ancestors,
        descendants,
        relationships,
        comments,
        documents,
        ...context
      } = packet;
      const refs: SharedRefs = {
        ...(checks !== undefined
          ? { checks: intern(records.checks, checks) }
          : {}),
        ancestors: ancestors.map((x) => intern(records.tickets, x)),
        descendants: descendants.map((x) => intern(records.tickets, x)),
        relationships: relationships.map((x) =>
          intern(records.relationships, x)
        ),
        comments: comments.map((x) => intern(records.comments, x)),
        documents: documents.map((x) => intern(records.documents, x)),
      };
      return { row, context, refs };
    }),
  };
}

/** Reconstruct the original planning packets, including omission metadata. */
export function unpackBatch(packet: BatchPacket): Entry[] {
  const get = <T>(list: readonly T[], i: number): T => {
    if (!Number.isSafeInteger(i) || i < 0 || i >= list.length) {
      throw new ValidationError("Invalid shared batch record reference");
    }
    return list[i];
  };
  return packet.items.map(({ row, context, refs }) => ({
    row,
    context: {
      ...context,
      ...(refs.checks !== undefined
        ? { checks: get(packet.records.checks, refs.checks) }
        : {}),
      ancestors: refs.ancestors.map((i) => get(packet.records.tickets, i)),
      descendants: refs.descendants.map((i) => get(packet.records.tickets, i)),
      relationships: refs.relationships.map((i) =>
        get(packet.records.relationships, i)
      ),
      comments: refs.comments.map((i) => get(packet.records.comments, i)),
      documents: refs.documents.map((i) => get(packet.records.documents, i)),
    },
  }));
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((x): x is string => typeof x === "string" && !!x)
    : [];
function affinity(entry: Entry): Set<string> {
  const { ticket, codePlan } = entry.context;
  return new Set([
    ...(ticket.parentId ? ["ancestor:" + ticket.parentId] : []),
    ...entry.context.ancestors.map((x) => "ancestor:" + x.id),
    ...strings(ticket.files).map((x) => "path:" + x),
    ...strings(ticket.refs).map((x) => "path:" + x),
    ...[
      ...(codePlan?.implements ?? []),
      ...(codePlan?.consumes ?? []),
      ...(codePlan?.changes ?? []),
    ]
      .map((x) => "component:" + x.id),
  ]);
}
function related(a: Entry, b: Entry): boolean {
  const one = affinity(a);
  return [...affinity(b)].some((x) => one.has(x));
}

/** Read-only projection. Rank once, preserve order, group only consecutive
 * related work; a shared path indicates serial context reuse, not parallel
 * conflict safety. Readiness is checked again, but this is not a reservation. */
export async function nextBatch(
  host: Host,
  options: NextBatchOptions = {},
): Promise<NextBatchResult> {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ValidationError("Batch options must be an object");
  }
  const { limit = 5, budget = 24000, parentId, exclude = [] } = options;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError(
      "Batch limit must be an integer from 1 through 100",
    );
  }
  if (!Number.isSafeInteger(budget) || budget < 512 || budget > 1048576) {
    throw new ValidationError(
      "Batch budget must be an integer from 512 through 1048576 bytes",
    );
  }
  if (
    !Array.isArray(exclude) ||
    exclude.some((x) => typeof x !== "string" || !x.trim())
  ) {
    throw new ValidationError("Batch exclusions must be ticket IDs or keys");
  }
  const excludedRefs = new Set(exclude.map((x) => x.trim()));
  const matched = new Set<string>();
  const all = await host.next({ limit: Infinity, parentId });
  const excluded: NextTicket[] = [];
  const candidates = all.filter((row) => {
    const found = [row.id, row.key].filter((x): x is string =>
      !!x && excludedRefs.has(x)
    );
    if (!found.length) return true;
    found.forEach((x) => matched.add(x));
    excluded.push(row);
    return false;
  });
  const result: NextBatchResult = {
    budget,
    batches: [],
    batchBytes: [],
    excluded,
    unmatchedExclusions: [...excludedRefs].filter((x) => !matched.has(x)),
    deferred: [],
    remainingReady: Math.max(0, candidates.length - limit),
    readyCount: all.length,
  };
  let group: Entry[] = [];
  const flush = () => {
    if (!group.length) return;
    const packet = pack(group);
    result.batches.push(packet);
    result.batchBytes.push(batchBytes(packet));
    group = [];
  };
  for (const row of candidates.slice(0, limit)) {
    let context: ContextPacket;
    try {
      // Preserve default context detail even when requested batch budget is
      // smaller; never squeeze the requirements merely to fill a batch.
      context = await host.context(row.id, { budget: Math.max(24000, budget) });
    } catch (error) {
      if (
        !(error instanceof ValidationError) ||
        typeof error.details.minimumBytes !== "number"
      ) throw error;
      result.deferred.push({
        row,
        reason: "context-budget",
        minimumBytes: error.details.minimumBytes,
      });
      continue;
    }
    if (!context.readiness.ready || context.ticket.status !== row.status) {
      result.deferred.push({ row, reason: "not-ready" });
      continue;
    }
    if (context.truncated) {
      result.deferred.push({ row, reason: "context-truncated" });
      continue;
    }
    const entry = { row, context }, min = batchBytes(pack([entry]));
    if (min > budget) {
      result.deferred.push({
        row,
        reason: "context-budget",
        minimumBytes: min,
      });
      continue;
    }
    if (
      group.length && (!group.some((a) => related(a, entry)) ||
        batchBytes(pack([...group, entry])) > budget)
    ) flush();
    group.push(entry);
  }
  flush();
  // Another local worktree or user may change the eligible queue while
  // contexts are loading. Never claim these reads are atomic.
  const finalRows = await host.next({ limit: Infinity, parentId });
  if (JSON.stringify(finalRows) !== JSON.stringify(all)) {
    throw new ConflictError(
      "Ready queue changed while preparing batches; retry",
    );
  }
  return result;
}
