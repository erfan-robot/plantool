import {
  CycleError,
  NotFoundError,
  PlanError,
  ValidationError,
} from "./errors.ts";
import { hash } from "./storage-primitives.ts";
import {
  type FullTreeRow,
  type RoadmapBlocker,
  type RoadmapPage,
  type RoadmapStructureOptions,
  type RoadmapStructureRow,
  type Ticket,
  TICKET_KINDS,
  type TreeOptions,
  type TreeResult,
  type TreeRow,
} from "./planning-types.ts";
import { childIndex } from "./ticket-api.ts";
import { isFinished, readinessOf, type WorkGraph } from "./work-graph.ts";
import type { RelationshipRecord } from "./comment-relation-api.ts";

export interface RoadmapHost {
  tickets(): Promise<Ticket[]>;
  relations(): Promise<RelationshipRecord[]>;
  getTicket(ref: string): Promise<Ticket>;
  resolveTicket(ref: string): Promise<string>;
  ticketKey(ticket: Ticket): string | null;
  graph(): Promise<WorkGraph>;
  statuses: readonly string[];
  designState(): Promise<string[]>;
}
type Ordered = { ticket: Ticket; depth: number };
type RollupStats = { active: boolean; remaining: boolean };
function required<K, V>(map: ReadonlyMap<K, V>, key: K): V {
  const value = map.get(key);
  if (value === undefined) {
    throw new CycleError("Invalid tree traversal", { key });
  }
  return value;
}
/** Preorder tree rows with derived rollups. fields:'row' returns a lightweight projection for navigation; withTotal returns {items,total}. */
export async function buildTreeFrom(
  p: RoadmapHost,
  id: string | null = null,
  options: TreeOptions = {},
): Promise<TreeResult> {
  const {
    maxDepth = Infinity,
    limit = 5000,
    offset = 0,
    fields = "full",
    withTotal = false,
  } = options;
  return projectTree(
    p,
    await p.tickets(),
    await p.relations(),
    id ? await p.getTicket(id) : null,
    { maxDepth, limit, offset, fields, withTotal },
  );
}
function projectTree(
  p: RoadmapHost,
  all: Ticket[],
  rel: RelationshipRecord[],
  root: Ticket | null,
  options: Required<TreeOptions> & { fields: "row"; withTotal: false },
): TreeRow[];
function projectTree(
  p: RoadmapHost,
  all: Ticket[],
  rel: RelationshipRecord[],
  root: Ticket | null,
  options: Required<TreeOptions>,
): TreeResult;
function projectTree(
  p: RoadmapHost,
  all: Ticket[],
  rel: RelationshipRecord[],
  root: Ticket | null,
  { maxDepth, limit, offset, fields, withTotal }: Required<TreeOptions>,
): TreeResult {
  const idx = childIndex(all), roots = root ? [root] : idx.get(null) ?? [];
  const ordered: Ordered[] = [],
    stack: Ordered[] = [],
    seen = new Set<string>();
  for (let i = roots.length - 1; i >= 0; i--) {
    stack.push({ ticket: roots[i], depth: 0 });
  }
  while (stack.length) {
    const item = stack.pop()!;
    if (seen.has(item.ticket.id)) {
      throw new CycleError("Existing parent cycle detected", {
        id: item.ticket.id,
      });
    }
    seen.add(item.ticket.id);
    ordered.push(item);
    const cs = idx.get(item.ticket.id) ?? [];
    for (let i = cs.length - 1; i >= 0; i--) {
      stack.push({ ticket: cs[i], depth: item.depth + 1 });
    }
  }
  const stats = new Map<string, RollupStats>(),
    rollups = new Map<string, string>(),
    byId = new Map(all.map((x) => [x.id, x]));
  const openBlocked = new Set(
    rel.filter((r) => r.type === "blocks" && !isFinished(byId.get(r.sourceId)))
      .map((r) => r.targetId),
  );
  for (let i = ordered.length - 1; i >= 0; i--) {
    const { ticket } = ordered[i], cs = idx.get(ticket.id) ?? [];
    const childStats = cs.map((c) => required(stats, c.id));
    const blocked = !isFinished(ticket) && openBlocked.has(ticket.id);
    const rollup = blocked
      ? "blocked"
      : cs.length > 0 && !childStats.some((x) => x.remaining)
      ? "done"
      : childStats.some((x) => x.active)
      ? "in_progress"
      : ticket.status;
    rollups.set(ticket.id, rollup);
    stats.set(ticket.id, {
      active: ticket.status === "in_progress" ||
        childStats.some((x) => x.active),
      remaining: (ticket.status !== "done" && ticket.status !== "cancelled") ||
        childStats.some((x) => x.remaining),
    });
  }
  const visible = ordered.filter((x) => x.depth <= maxDepth),
    page = visible.slice(
      Math.max(0, offset),
      Math.max(0, offset) + Math.max(0, limit),
    );
  const rows: (TreeRow | FullTreeRow)[] = fields === "row"
    ? page.map(({ ticket, depth }) => ({
      id: ticket.id,
      parentId: ticket.parentId,
      depth,
      title: ticket.title,
      number: ticket.number ?? null,
      key: p.ticketKey(ticket),
      kind: ticket.kind ?? "task",
      status: ticket.status,
      priority: ticket.priority,
      labels: ticket.labels ?? [],
      assignee: ticket.assignee?.agent ?? null,
      childCount: (idx.get(ticket.id) ?? []).length,
      rollup: required(rollups, ticket.id),
      updatedAt: ticket.updatedAt,
    }))
    : page.map(({ ticket, depth }) => ({
      ...ticket,
      depth,
      rollup: required(rollups, ticket.id),
    }));
  if (withTotal) return { items: rows, total: visible.length };
  return rows;
}

export function listOption(value: unknown, label: string): string[] {
  if (value === undefined || value === null || value === "") return [];
  const values: unknown[] = Array.isArray(value)
    ? value
    : String(value).split(",");
  if (values.some((x) => typeof x !== "string" || !x.trim())) {
    throw new ValidationError(`${label} must contain non-empty values`);
  }
  return [...new Set(values.map((x) => (x as string).trim()))];
}
export function roadmapPageOptions(
  { limit = 50, offset = 0, snapshot }: Pick<
    RoadmapStructureOptions,
    "limit" | "offset" | "snapshot"
  > = {},
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new ValidationError("limit must be an integer between 1 and 200");
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new ValidationError("offset must be a non-negative integer");
  }
  if (snapshot !== undefined && typeof snapshot !== "string") {
    throw new ValidationError("snapshot must be a string");
  }
  return { limit, offset, snapshot };
}
/** Filterable structure projection; filters are applied before pagination and required ancestors remain as context stubs. */
export async function roadmapStructureFrom(
  p: RoadmapHost,
  id: string | null = null,
  options: RoadmapStructureOptions = {},
): Promise<RoadmapPage<RoadmapStructureRow>> {
  const { limit, offset, snapshot } = roadmapPageOptions(options);
  const {
    maxDepth = Infinity,
    fields = "plan",
    status,
    hide,
    kind,
    query,
    ready,
    blocked,
  } = options;
  if (
    !(maxDepth === Infinity || (Number.isInteger(maxDepth) && maxDepth >= 0))
  ) throw new ValidationError("maxDepth must be a non-negative integer");
  if (!["plan", "row", "full"].includes(fields)) {
    throw new ValidationError("fields must be 'plan', 'row', or 'full'");
  }
  const statuses = listOption(status, "status"),
    hidden = listOption(hide, "hide"),
    kindsFilter = listOption(kind, "kind");
  for (const s of [...statuses, ...hidden]) {
    if (!p.statuses.includes(s)) {
      throw new ValidationError(`Unknown status: ${s}`);
    }
  }
  if (kindsFilter.some((k) => !TICKET_KINDS.some((known) => known === k))) {
    throw new ValidationError(
      `Unknown ticket kind: ${
        kindsFilter.find((k) => !TICKET_KINDS.some((known) => known === k))
      }`,
    );
  }
  if (ready !== undefined && typeof ready !== "boolean") {
    throw new ValidationError("ready must be a boolean");
  }
  if (blocked !== undefined && typeof blocked !== "boolean") {
    throw new ValidationError("blocked must be a boolean");
  }
  const q = query === undefined ? "" : String(query).trim().toLocaleLowerCase();
  const all = await p.tickets(), byId = new Map(all.map((t) => [t.id, t]));
  if (id) {
    id = await p.resolveTicket(id);
    if (!byId.has(id)) throw new NotFoundError(`Ticket not found: ${id}`);
  }
  // The structure view lists the newest tickets first, at every level (the number grows with creation).
  const children = childIndex(all);
  for (const list of children.values()) {
    list.sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
  }
  const roots = id ? [required(byId, id)] : children.get(null) ?? [],
    ordered: Ordered[] = [],
    stack: Ordered[] = [],
    seen = new Set<string>();
  for (let i = roots.length - 1; i >= 0; i--) {
    stack.push({ ticket: roots[i], depth: 0 });
  }
  while (stack.length) {
    const item = stack.pop()!;
    if (item.depth > maxDepth) continue;
    if (seen.has(item.ticket.id)) {
      throw new CycleError("Existing parent cycle detected", {
        id: item.ticket.id,
      });
    }
    seen.add(item.ticket.id);
    ordered.push(item);
    const cs = children.get(item.ticket.id) ?? [];
    for (let i = cs.length - 1; i >= 0; i--) {
      stack.push({ ticket: cs[i], depth: item.depth + 1 });
    }
  }
  const g = await p.graph(), relations = await p.relations();
  const treeRows = projectTree(
      p,
      all,
      relations,
      id ? required(byId, id) : null,
      { maxDepth, limit: Infinity, offset: 0, fields: "row", withTotal: false },
    ),
    treeById = new Map(treeRows.map((x) => [x.id, x]));
  const matches = new Set<string>();
  for (const { ticket: t } of ordered) {
    const r = readinessOf(g, t);
    if (
      statuses.length && !statuses.includes(t.status) ||
      hidden.includes(t.status) ||
      kindsFilter.length && !kindsFilter.includes(t.kind ?? "task") ||
      q &&
        !`${t.title} ${t.description ?? ""} ${p.ticketKey(t) ?? ""}`
          .toLocaleLowerCase().includes(q) ||
      ready === true && !r.ready ||
      blocked === true &&
        !(r.blockers.length ||
          r.reasons.some((x) =>
            x.includes("blocked by") || x.includes("waits for provider")
          ))
    ) {
      continue;
    }
    matches.add(t.id);
  }
  const included = new Set(matches), contextVisited = new Set<string>();
  for (const selected of matches) {
    let cur = byId.get(selected)?.parentId;
    while (cur && byId.has(cur) && !contextVisited.has(cur)) {
      contextVisited.add(cur);
      included.add(cur);
      cur = required(byId, cur).parentId;
    }
  }
  const snapshotOptions = {
    root: id ?? null,
    maxDepth,
    fields,
    status: [...statuses].sort(),
    hide: [...hidden].sort(),
    kind: [...kindsFilter].sort(),
    query: q,
    ready: ready === true,
    blocked: blocked === true,
  };
  const designState = await p.designState();
  const selectedRows = ordered.filter((x) => included.has(x.ticket.id));
  const inheritedBlockers = new Map<string | null, RoadmapBlocker[]>();
  if (id) {
    let chain = g.ancestors(id).reverse(), inherited: RoadmapBlocker[] = [];
    for (const a of chain) {
      inherited = [
        ...inherited,
        ...g.openBlockers(a.id).map((b) => ({
          id: b.id,
          key: p.ticketKey(b),
          title: b.title,
          via: g.isProviderEdge(b.id, a.id)
            ? "provider" as const
            : "blocks" as const,
        })),
      ];
    }
    if (chain.length) inheritedBlockers.set(id, inherited);
  }
  const output = selectedRows.map(({ ticket: t, depth }) => {
    const isMatch = matches.has(t.id),
      r = readinessOf(g, t),
      base = treeById.get(t.id) ??
        { childCount: (children.get(t.id) ?? []).length, rollup: t.status };
    const inherited = (id === t.id
        ? inheritedBlockers.get(id)
        : inheritedBlockers.get(t.parentId)) ?? [],
      direct = g.openBlockers(t.id).map((b) => ({
        id: b.id,
        key: p.ticketKey(b),
        title: b.title,
        via: g.isProviderEdge(b.id, t.id)
          ? "provider" as const
          : "blocks" as const,
      }));
    const blockers = [
      ...new Map([...inherited, ...direct].map((b) => [b.id, b])).values(),
    ];
    inheritedBlockers.set(t.id, blockers);
    const row: RoadmapStructureRow = {
      id: t.id,
      parentId: t.parentId ?? null,
      depth,
      title: t.title,
      number: t.number ?? null,
      key: p.ticketKey(t),
      kind: t.kind ?? "task",
      status: t.status,
      priority: t.priority,
      labels: t.labels ?? [],
      assignee: t.assignee?.agent ?? null,
      childCount: base.childCount,
      rollup: base.rollup,
      updatedAt: t.updatedAt,
      ready: r.ready,
      readyReasons: r.reasons,
      blockedBy: blockers,
      ...(!isMatch ? { contextOnly: true } : {}),
    };
    return fields === "full"
      ? { ...t, ...row, assignee: t.assignee ?? null }
      : row;
  });
  const graphToken = hash(
    `${JSON.stringify(output)}:${
      JSON.stringify(
        relations.map((x) => `${x.id}:${x.updatedAt ?? x.createdAt}`).sort(),
      )
    }:${JSON.stringify(designState.sort())}:${JSON.stringify(snapshotOptions)}`,
  ).slice(0, 16);
  if (snapshot && snapshot !== graphToken) {
    throw new PlanError(
      "Roadmap changed since the first page; restart from the first page",
      "STALE_ROADMAP",
      { snapshot: graphToken },
    );
  }
  const pageRows = output.slice(offset, offset + limit);
  return {
    items: pageRows,
    total: output.length,
    offset,
    limit,
    nextOffset: offset + pageRows.length < output.length
      ? offset + pageRows.length
      : null,
    snapshot: graphToken,
  };
}
