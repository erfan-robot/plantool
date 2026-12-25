import { NotFoundError, PlanError, ValidationError } from "./errors.ts";
import { hash } from "./storage-primitives.ts";
import { isFinished, type ProviderEdge, type WorkGraph } from "./work-graph.ts";
import type {
  DependencyEdge,
  DependencyNode,
  DependencyOptions,
  DependencyResult,
  GraphNode,
  RelationGraphOptions,
  RelationGraphResult,
  Ticket,
} from "./planning-types.ts";
import type { RelationshipRecord } from "./comment-relation-api.ts";

interface GraphHost {
  resolveTicket(ref: string): Promise<string>;
  ticketKey(ticket: Ticket): string | null;
}
export interface DependencyHost extends GraphHost {
  graph(): Promise<WorkGraph>;
}
export interface RelationGraphHost extends GraphHost {
  tickets(): Promise<readonly Ticket[]>;
  relations(): Promise<readonly RelationshipRecord[]>;
}
function validateOptions(options: RelationGraphOptions) {
  if (
    typeof options !== "object" || options === null || Array.isArray(options)
  ) throw new ValidationError("Graph options must be an object");
  const { root, limit = 200 } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new ValidationError("limit must be an integer from 1 to 200");
  }
  if (
    root !== undefined && root !== null &&
    (typeof root !== "string" || !root.trim())
  ) throw new ValidationError("root must be a ticket id or key");
  return { root: root?.trim() ?? null, limit };
}
function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const values = map.get(key) ?? [];
  values.push(value);
  map.set(key, values);
}
function getRequired<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error("Graph invariant: missing indexed value");
  }
  return value;
}

const EDGE_LIMIT = 500;
const compare = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true });

/** Read-only, bounded dependency projection. Edges point from blocker to blocked ticket. */
export async function dependenciesFrom(
  p: DependencyHost,
  options: DependencyOptions = {},
): Promise<DependencyResult> {
  const { root, limit } = validateOptions(options);
  const { includeFinished = false, snapshot } = options;
  if (typeof includeFinished !== "boolean") {
    throw new ValidationError("includeFinished must be a boolean");
  }
  if (snapshot !== undefined && typeof snapshot !== "string") {
    throw new ValidationError("snapshot must be a string");
  }
  const rootId = root == null ? null : await p.resolveTicket(root);
  const g = await p.graph();
  if (rootId && !g.byId.has(rootId)) {
    throw new NotFoundError(`Ticket not found: ${root}`);
  }

  const scope = new Set<string>();
  if (rootId) {
    const pending = [rootId];
    while (pending.length) {
      const id = pending.pop()!;
      if (scope.has(id)) continue;
      scope.add(id);
      for (const child of g.children.get(id) ?? []) pending.push(child.id);
    }
  }
  const ancestors = new Set(rootId ? g.ancestors(rootId).map((t) => t.id) : []);
  const grouped = new Map<string, DependencyEdge>();
  const add = (
    edge: Pick<RelationshipRecord, "sourceId" | "targetId">,
    provider?: ProviderEdge,
  ) => {
    const via = provider ? "provider" : "blocks";
    const source = g.byId.get(edge.sourceId),
      target = g.byId.get(edge.targetId);
    if (
      !source || !target ||
      (!includeFinished && (isFinished(source) || isFinished(target)))
    ) return;
    const touchesScope = !rootId || scope.has(source.id) ||
      scope.has(target.id);
    const inherited = !!rootId && ancestors.has(target.id);
    if (!touchesScope && !inherited) return;
    const key = `${source.id}:${target.id}:${via}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        sourceId: source.id,
        targetId: target.id,
        via,
        inherited,
        ...(via === "provider" ? { components: [] } : {}),
      });
    }
    const row = getRequired(grouped, key);
    if (
      provider && row.components &&
      !row.components.some((c) =>
        c.id === provider.component && c.stage === provider.stage
      )
    ) {
      row.components.push({
        id: provider.component,
        name: g.design.names.get(provider.component) ?? provider.component,
        stage: provider.stage,
      });
    }
  };
  for (const edge of g.explicitEdges) add(edge);
  for (const edge of g.design.providerEdges) add(edge, edge);
  const allEdges = [...grouped.values()].sort((a, b) =>
    compare(a.sourceId, b.sourceId) || compare(a.targetId, b.targetId) ||
    compare(a.via, b.via)
  );
  for (const edge of allEdges) {
    edge.components?.sort((a, b) =>
      compare(a.id, b.id) || compare(a.stage, b.stage)
    );
  }

  const ids = new Set(rootId ? [rootId] : []);
  for (const edge of allEdges) {
    ids.add(edge.sourceId);
    ids.add(edge.targetId);
  }
  const rank = (id: string) =>
    id === rootId ? 0 : !rootId || scope.has(id) ? 1 : 2;
  const allNodes = [...ids].map((id): DependencyNode => {
    const t = getRequired(g.byId, id);
    return {
      id,
      key: p.ticketKey(t),
      title: t.title,
      kind: t.kind ?? "task",
      status: t.status,
      parentId: t.parentId ?? null,
      contextOnly: !!rootId && !scope.has(id),
    };
  }).sort((a, b) =>
    rank(a.id) - rank(b.id) || compare(a.key ?? a.id, b.key ?? b.id) ||
    compare(a.id, b.id)
  );

  // Hash the entire scoped projection, not just its bounded prefix: hidden changes invalidate it too.
  const current = hash(
    JSON.stringify({
      rootId,
      includeFinished,
      limit,
      nodes: allNodes,
      edges: allEdges,
    }),
  ).slice(0, 16);
  if (snapshot && snapshot !== current) {
    throw new PlanError(
      "Dependencies changed; refresh the dependency list",
      "STALE_ROADMAP",
      { snapshot: current },
    );
  }
  const nodes = allNodes.slice(0, limit),
    kept = new Set(nodes.map((n) => n.id));
  const edges = allEdges.filter((e) =>
    kept.has(e.sourceId) && kept.has(e.targetId)
  ).slice(0, EDGE_LIMIT);
  const omittedNodes = allNodes.length - nodes.length,
    omittedEdges = allEdges.length - edges.length;
  return {
    nodes,
    edges,
    totalNodes: allNodes.length,
    totalEdges: allEdges.length,
    limit,
    edgeLimit: EDGE_LIMIT,
    truncated: omittedNodes > 0 || omittedEdges > 0,
    omittedNodes,
    omittedEdges,
    rootId,
    snapshot: current,
  };
}

/**
 * Read-only projection of all relations for the relation graph.
 * Layers follow the blocks chains (blocker left of blocked); rows are positions inside a layer.
 * Shape: contract relationGraph (nodes, edges, layers, hidden, totalNodes, truncated).
 */
export async function relationGraphFrom(
  p: RelationGraphHost,
  options: RelationGraphOptions = {},
): Promise<RelationGraphResult> {
  const { root, limit } = validateOptions(options);
  const rootId = root == null ? null : await p.resolveTicket(root);
  const tickets = await p.tickets();
  const byId = new Map(tickets.map((t) => [t.id, t]));
  if (rootId && !byId.has(rootId)) {
    throw new NotFoundError(`Ticket not found: ${root}`);
  }

  // Scope: all tickets, or the root and its descendants (followed through parentId).
  const scope = new Set(rootId ? [] : tickets.map((t) => t.id));
  if (rootId) {
    const children = new Map<string, string[]>();
    for (const t of tickets) {
      if (t.parentId == null) continue;
      append(children, t.parentId, t.id);
    }
    const pending = [rootId];
    while (pending.length) {
      const id = pending.pop()!;
      if (scope.has(id)) continue;
      scope.add(id);
      for (const child of children.get(id) ?? []) pending.push(child);
    }
  }

  // Relations of every type whose ends are known tickets and where at least one end is in scope.
  const relations = (await p.relations()).filter((r) =>
    byId.has(r.sourceId) && byId.has(r.targetId)
  );
  const kept = relations.filter((r) =>
    !rootId || scope.has(r.sourceId) || scope.has(r.targetId)
  );

  const nodeIds = new Set<string>();
  for (const r of kept) {
    nodeIds.add(r.sourceId);
    nodeIds.add(r.targetId);
  }
  const hidden =
    [...scope].filter((id) => byId.has(id) && !nodeIds.has(id)).length;

  // Layer: one column right of the highest blocker. Kahn's queue over blocks relations, no recursion.
  // Blocking relations are acyclic (plantool refuses cycles); a node on a cycle would keep a partial layer.
  const indegree = new Map([...nodeIds].map((id) => [id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const r of kept) {
    if (r.type !== "blocks") continue;
    append(outgoing, r.sourceId, r.targetId);
    indegree.set(r.targetId, getRequired(indegree, r.targetId) + 1);
  }
  const layer = new Map([...nodeIds].map((id) => [id, 0]));
  const queue = [...nodeIds].filter((id) => indegree.get(id) === 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const next of outgoing.get(id) ?? []) {
      layer.set(
        next,
        Math.max(getRequired(layer, next), getRequired(layer, id) + 1),
      );
      indegree.set(next, getRequired(indegree, next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }

  // Row: position inside the layer, ordered by ticket number, then id.
  const numberOf = (id: string) =>
    getRequired(byId, id).number ?? Number.MAX_SAFE_INTEGER;
  const byLayer = new Map<number, string[]>();
  for (const id of nodeIds) {
    append(byLayer, getRequired(layer, id), id);
  }
  const row = new Map<string, number>();
  for (const ids of byLayer.values()) {
    ids.sort((a, b) => numberOf(a) - numberOf(b) || compare(a, b)).forEach((
      id,
      i,
    ) => row.set(id, i));
  }

  const all = [...nodeIds].map((id): GraphNode => {
    const t = getRequired(byId, id);
    return {
      id,
      key: p.ticketKey(t),
      title: t.title,
      kind: t.kind ?? "task",
      status: t.status,
      layer: getRequired(layer, id),
      row: getRequired(row, id),
    };
  }).sort((a, b) => a.layer - b.layer || a.row - b.row);

  const totalNodes = all.length;
  const nodes = all.slice(0, limit);
  const truncated = totalNodes > limit;
  const finalIds = new Set(nodes.map((n) => n.id));
  const edges = kept
    .filter((r) => finalIds.has(r.sourceId) && finalIds.has(r.targetId))
    .map((r) => ({ sourceId: r.sourceId, targetId: r.targetId, type: r.type }))
    .sort((a, b) =>
      compare(a.sourceId, b.sourceId) || compare(a.targetId, b.targetId) ||
      compare(a.type, b.type)
    );
  const layers = nodes.length ? Math.max(...nodes.map((n) => n.layer)) + 1 : 0;

  return { nodes, edges, layers, hidden, totalNodes, truncated };
}
