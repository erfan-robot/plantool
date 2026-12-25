// Canonical ready-queue ranking and narrow data-load adapter.
// Public exports use the same ranker without touching local claim metadata.
import { NotFoundError, ValidationError } from "./errors.ts";
import {
  type NextTicket,
  type Priority,
  PRIORITY_RANK,
  type Ticket,
} from "./planning-types.ts";
import {
  isFinished,
  leaseActive,
  readinessOf,
  type WorkGraph,
} from "./work-graph.ts";

export interface NextOptions {
  limit?: number;
  parentId?: string | null;
  now?: number;
  includeSharedClaims?: boolean;
}
interface NormalizedNextOptions {
  limit: number;
  parentId: string | null;
  now: number;
  includeSharedClaims: boolean;
}
export interface NextHost {
  graph(): Promise<WorkGraph>;
  resolveTicket(ref: string): Promise<string>;
  /** Only ids are needed, never the name or worktree of another claimant. */
  claimsElsewhere(now: number): Promise<ReadonlySet<string>>;
  ticketKey(ticket: Ticket): string | null;
}
export interface NextRankOptions {
  now: number;
  limit: number;
  parentId: string | null;
  claimedElsewhere: ReadonlySet<string>;
  ticketKey(ticket: Ticket): string | null;
}

function normalizeOptions(options: NextOptions): NormalizedNextOptions {
  if (
    typeof options !== "object" || options === null || Array.isArray(options)
  ) throw new ValidationError("Next options must be an object");
  const {
    limit = 5,
    parentId = null,
    now = Date.now(),
    includeSharedClaims = true,
  } = options;
  // Infinity is intentionally supported by finish() and the read-only exporter.
  // Nonnegative slicing was the original behavior for negative numeric limits.
  if (limit !== Infinity && !Number.isInteger(limit)) {
    throw new ValidationError("Next limit must be an integer or Infinity");
  }
  if (parentId !== null && (typeof parentId !== "string" || !parentId.trim())) {
    throw new ValidationError("Next parentId must be a ticket id or key");
  }
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new ValidationError("Next now must be a finite timestamp");
  }
  if (typeof includeSharedClaims !== "boolean") {
    throw new ValidationError("Next includeSharedClaims must be a boolean");
  }
  return {
    limit: Math.max(0, limit),
    parentId: parentId?.trim() ?? null,
    now,
    includeSharedClaims,
  };
}
function priority(value: string | undefined): Priority {
  return value && Object.hasOwn(PRIORITY_RANK, value)
    ? value as Priority
    : "normal";
}

/** Pure, deterministic Next projection. The work graph caches inherited reasons
 * during repeated queries; no storage or claim registry is accessed here. */
export function rankNext(g: WorkGraph, options: NextRankOptions): NextTicket[] {
  const { limit, parentId, now, claimedElsewhere, ticketKey } = options;
  let pool = g.tickets;
  if (parentId) {
    const parent = g.byId.get(parentId);
    if (!parent) throw new NotFoundError(`Ticket not found: ${parentId}`);
    pool = [parent, ...g.descendants(parentId)];
  }
  const candidates = pool.filter((t) =>
    !claimedElsewhere.has(t.id) &&
    (t.status === "todo" ||
      (t.status === "in_progress" && t.assignee && !leaseActive(t, now)))
  );
  const rows: NextTicket[] = [];
  for (const t of candidates) {
    if (!readinessOf(g, t, now).ready) continue;
    const ancestors = g.ancestors(t.id);
    // Explicit priority wins, otherwise inherit from nearest explicit ancestor.
    const source = [t, ...ancestors].find((x) =>
      x.priority && x.priority !== "normal"
    );
    const effectivePriority = priority(source?.priority);
    const seen = new Set<string>(),
      stack = [t.id, ...ancestors.map((a) => a.id)].flatMap((id) =>
        g.blocksOut.get(id) ?? []
      );
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of g.blocksOut.get(id) ?? []) stack.push(next);
    }
    const unblocks = [...seen].filter((id) =>
      !isFinished(g.byId.get(id))
    ).length;
    const parent = t.parentId ? g.byId.get(t.parentId) : null;
    const focus = !!parent && ((g.children.get(parent.id) ?? []).some((s) =>
      s.id !== t.id && s.status === "in_progress"
    ) || parent.status === "in_progress");
    const reasons = [
      `priority ${effectivePriority}${
        effectivePriority !== t.priority ? " (inherited)" : ""
      }`,
    ];
    if (unblocks) reasons.push(`unblocks ${unblocks} ticket(s)`);
    if (focus) reasons.push("continues active work in the same parent");
    if (t.status === "in_progress" && t.assignee) {
      reasons.push(`lease of ${t.assignee.agent} expired`);
    }
    rows.push({
      id: t.id,
      key: ticketKey(t),
      title: t.title,
      kind: t.kind ?? "task",
      status: t.status,
      priority: priority(t.priority),
      effectivePriority,
      unblocks,
      focus,
      path: ancestors.map((a) => a.title).reverse(),
      createdAt: t.createdAt,
      reasons,
    });
  }
  rows.sort((a, b) =>
    PRIORITY_RANK[b.effectivePriority] - PRIORITY_RANK[a.effectivePriority] ||
    b.unblocks - a.unblocks || Number(b.focus) - Number(a.focus) ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  );
  return rows.slice(0, Math.max(0, limit));
}

export async function nextTicketsFrom(
  host: NextHost,
  raw: NextOptions = {},
): Promise<NextTicket[]> {
  const { includeSharedClaims, parentId, ...options } = normalizeOptions(raw);
  const scope = parentId ? await host.resolveTicket(parentId) : null;
  const graph = await host.graph();
  // Never read the local registry for public committed-only views.
  const claimedElsewhere = includeSharedClaims
    ? await host.claimsElsewhere(options.now)
    : new Set<string>();
  return rankNext(graph, {
    ...options,
    parentId: scope,
    claimedElsewhere,
    ticketKey: (t) => host.ticketKey(t),
  });
}
