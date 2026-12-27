// Canonical in-memory dependency graph. No storage or platform dependency.
// Explicit and implicit provider edges retain their original ordering.
import { CycleError } from "./errors.ts";
import { decisionReasons } from "./decision-model.ts";
import type { Ticket } from "./planning-types.ts";
import type { RelationshipRecord } from "./comment-relation-api.ts";

export interface ProviderEdge {
  sourceId: string;
  targetId: string;
  component: string;
  stage: "mock" | "full";
}
export interface WorkGraphDesign {
  providerEdges: readonly ProviderEdge[];
  names: ReadonlyMap<string, string>;
}
export interface WorkGraph<D extends WorkGraphDesign = WorkGraphDesign> {
  tickets: readonly Ticket[];
  byId: ReadonlyMap<string, Ticket>;
  children: ReadonlyMap<string | null, readonly Ticket[]>;
  blockersOf: ReadonlyMap<string, readonly string[]>;
  blocksOut: ReadonlyMap<string, readonly string[]>;
  ancestors(id: string): Ticket[];
  descendants(id: string): Ticket[];
  openBlockers(id: string): Ticket[];
  isProviderEdge(source: string, target: string): boolean;
  design: D;
  explicitEdges: readonly RelationshipRecord[];
  /** A ticket whose parent chain loops, including descendants of the loop. */
  invalidAncestry: ReadonlySet<string>;
  ancestorReadinessCache: Map<string, readonly string[]>;
}
export interface WorkReadiness {
  ready: boolean;
  reasons: string[];
  openChildren: string[];
  blockers: string[];
}
export const isFinished = (
  t:
    | (Pick<Ticket, "status"> & Partial<Pick<Ticket, "decision">>)
    | null
    | undefined,
): boolean =>
  !t?.decision?.pendingTransition &&
  (t?.status === "done" || t?.status === "cancelled");
export const leaseActive = (
  t: Pick<Ticket, "assignee">,
  now: number,
): boolean => !!t.assignee?.expiresAt && Date.parse(t.assignee.expiresAt) > now;

function append<K, V>(index: Map<K, V[]>, key: K, value: V) {
  const values = index.get(key) ?? [];
  values.push(value);
  index.set(key, values);
}

/** O(tickets + edges) graph construction; iterative parent-chain classification. */
export function buildWorkGraph<D extends WorkGraphDesign>(
  tickets: readonly Ticket[],
  relations: readonly RelationshipRecord[],
  design: D,
): WorkGraph<D> {
  const explicitEdges = relations.filter((r) => r.type === "blocks");
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const children = new Map<string | null, Ticket[]>();
  for (const t of tickets) append(children, t.parentId, t);
  const blockersOf = new Map<string, string[]>(),
    blocksOut = new Map<string, string[]>(),
    providerOf = new Map<string, Set<string>>();
  for (const e of design.providerEdges) {
    const providers = providerOf.get(e.targetId) ?? new Set<string>();
    providers.add(e.sourceId);
    providerOf.set(e.targetId, providers);
  }
  for (const edge of [...explicitEdges, ...design.providerEdges]) {
    append(blockersOf, edge.targetId, edge.sourceId);
    append(blocksOut, edge.sourceId, edge.targetId);
  }
  const invalidAncestry = new Set<string>(), classified = new Set<string>();
  for (const t of tickets) {
    let id: string | null = t.id;
    const chain = new Set<string>();
    while (id && byId.has(id) && !classified.has(id) && !chain.has(id)) {
      chain.add(id);
      id = byId.get(id)!.parentId;
    }
    const invalid = !!id && (chain.has(id) || invalidAncestry.has(id));
    for (const node of chain) {
      classified.add(node);
      if (invalid) invalidAncestry.add(node);
    }
  }
  function ancestors(id: string): Ticket[] {
    const out: Ticket[] = [], seen = new Set([id]);
    let cur = byId.get(id)?.parentId;
    while (cur && !seen.has(cur)) {
      const parent = byId.get(cur);
      if (!parent) break;
      seen.add(cur);
      out.push(parent);
      cur = parent.parentId;
    }
    return out;
  }
  function descendants(id: string): Ticket[] {
    const out: Ticket[] = [],
      stack = [...(children.get(id) ?? [])],
      seen = new Set([id]);
    while (stack.length) {
      const t = stack.pop()!;
      if (seen.has(t.id)) {
        throw new CycleError("Existing parent cycle detected", { id: t.id });
      }
      seen.add(t.id);
      out.push(t);
      for (const child of children.get(t.id) ?? []) stack.push(child);
    }
    return out;
  }
  const openBlockers = (id: string) =>
    [...new Set(blockersOf.get(id) ?? [])].map((x) => byId.get(x)).filter((
      t,
    ): t is Ticket => !!t && !isFinished(t));
  return {
    tickets,
    byId,
    children,
    blockersOf,
    blocksOut,
    ancestors,
    descendants,
    openBlockers,
    isProviderEdge: (source, target) => !!providerOf.get(target)?.has(source),
    design,
    explicitEdges,
    invalidAncestry,
    ancestorReadinessCache: new Map(),
  };
}

/** Reasons are root-to-leaf, as in the original workflow. Cache only acyclic
 * paths; invalid ancestry must not accidentally make a ticket eligible. */
function inheritedReasons(g: WorkGraph, id: string): readonly string[] {
  const cache = g.ancestorReadinessCache;
  const cached = cache.get(id);
  if (cached) return cached;
  const extra = (t: Ticket): string[] => {
    const reasons: string[] = [];
    if (t.decision?.pendingTransition) {
      reasons.push(`ancestor ${t.id} decision transition requires recovery`);
    }
    if (t.status === "in_planning") {
      reasons.push(`ancestor ${t.id} is in planning`);
    }
    if (t.status === "cancelled") reasons.push(`ancestor ${t.id} is cancelled`);
    const ab = g.openBlockers(t.id);
    if (ab.length) {
      reasons.push(
        `ancestor ${t.id} is blocked by ${ab.map((t) => t.id).join(", ")}`,
      );
    }
    return reasons;
  };
  if (g.invalidAncestry.has(id)) {
    return [
      "parent cycle detected",
      ...g.ancestors(id).reverse().flatMap(extra),
    ];
  }
  const chain: Ticket[] = [];
  let cur = g.byId.get(id)?.parentId;
  while (cur && !cache.has(cur)) {
    const row = g.byId.get(cur);
    if (!row) break;
    chain.push(row);
    cur = row.parentId;
  }
  let inherited: readonly string[] = cur ? cache.get(cur) ?? [] : [];
  const add = (a: Ticket) => {
    const reasons = extra(a);
    if (reasons.length) inherited = [...inherited, ...reasons];
  };
  if (cur && cache.has(cur)) {
    const ancestor = g.byId.get(cur);
    if (ancestor) add(ancestor);
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const a = chain[i];
    cache.set(a.id, inherited);
    add(a);
  }
  cache.set(id, inherited);
  return inherited;
}

export function readinessOf(
  g: WorkGraph,
  ticket: Ticket,
  now = Date.now(),
): WorkReadiness {
  const reasons: string[] = [];
  if (isFinished(ticket)) reasons.push(`ticket is ${ticket.status}`);
  if (ticket.status === "in_planning") {
    reasons.push("ticket is still in planning");
  }
  const openChildren = (g.children.get(ticket.id) ?? []).filter((c) =>
    !isFinished(c) && !(ticket.kind === "decision" && c.kind === "option")
  );
  reasons.push(...decisionReasons(g, ticket));
  if (openChildren.length) {
    reasons.push(`${openChildren.length} open child ticket(s)`);
  }
  const own = g.openBlockers(ticket.id);
  const viaProvider = own.filter((t) => g.isProviderEdge(t.id, ticket.id)),
    explicit = own.filter((t) => !viaProvider.includes(t));
  if (explicit.length) {
    reasons.push(`blocked by ${explicit.map((t) => t.id).join(", ")}`);
  }
  if (viaProvider.length) {
    reasons.push(
      `waits for provider ticket(s) ${viaProvider.map((t) => t.id).join(", ")}`,
    );
  }
  reasons.push(...inheritedReasons(g, ticket.id));
  if (
    ticket.status === "in_progress" && ticket.assignee &&
    leaseActive(ticket, now)
  ) {
    reasons.push(
      `claimed by ${ticket.assignee.agent} until ${ticket.assignee.expiresAt}`,
    );
  }
  return {
    ready: reasons.length === 0,
    reasons,
    openChildren: openChildren.map((t) => t.id),
    blockers: own.map((t) => t.id),
  };
}
