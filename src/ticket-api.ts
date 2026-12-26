// Canonical ticket lifecycle: one implementation for CLI, HTTP and MCP.
// The remaining workflow/design modules are accessed through narrow hosts
// until their own strict TypeScript migration, without duplicating semantics.
import path from "node:path";
import {
  ConflictError,
  CycleError,
  NotFoundError,
  OpenWorkError,
  ValidationError,
} from "./errors.ts";
import {
  assertSafePath,
  checkId,
  hash,
  idPath,
  nowIso,
  stableJson,
  UUID_RE,
  uuidv7,
} from "./storage-primitives.ts";
import {
  type CanonicalRecord,
  listJson,
  readJson,
  writeJson,
} from "./record-storage.ts";
import { type ProjectState, sortRecords, ticketRef } from "./project-config.ts";
import type {
  Ticket,
  TicketCreateInput,
  TicketKind,
  TicketPatch,
} from "./planning-types.ts";
import {
  assertTicketMutation,
  type ticketInputValidator,
} from "./ticket-model.ts";

export interface TicketVersion {
  ticket: Ticket;
  revision: string;
}
export interface TicketListOptions {
  status?: string;
  parentId?: string | null;
  limit?: number;
}
export interface TicketUpdateOptions {
  expectedRevision?: string;
  force?: boolean;
}
export interface TicketReadiness {
  ready: boolean;
  blockers: Array<{ relationshipId: string; ticket: Ticket | null }>;
  reasons: string[];
}
export interface TicketApi {
  create(input: TicketCreateInput): Promise<Ticket>;
  /** Explicit untrusted-input adapter; uses the same canonical mutation and validation. */
  createFromInput(input: unknown): Promise<Ticket>;
  updateFromInput(
    id: string,
    patch: unknown,
    options?: unknown,
  ): Promise<Ticket>;
  get(id: string): Promise<Ticket>;
  getVersioned(id: string): Promise<TicketVersion>;
  list(options?: TicketListOptions): Promise<Ticket[]>;
  update(
    id: string,
    patch: TicketPatch,
    options?: TicketUpdateOptions,
  ): Promise<Ticket>;
  move(id: string, parentId: string | null): Promise<Ticket>;
  rollup(id: string): Promise<string>;
  readiness(id: string): Promise<TicketReadiness>;
}
import type { WorkGraph } from "./work-graph.ts";
export type TicketGraph = WorkGraph;
export interface TicketApiHooks {
  validate: ReturnType<typeof ticketInputValidator>;
  lock<T>(key: string, action: () => Promise<T>): Promise<T>;
  template(kind: TicketKind): Promise<string | undefined>;
  graph(): Promise<TicketGraph>;
  readiness(
    graph: TicketGraph,
    ticket: Ticket,
  ): { ready: boolean; reasons: string[] };
  rollup(id: string): Promise<string>;
  settle(ticket: Ticket): Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isFinished = (t: Ticket) =>
  t.status === "done" || t.status === "cancelled";

type HierarchyNode = {
  id: string;
  parentId: string | null;
  createdAt?: unknown;
};
export function childIndex<T extends HierarchyNode>(
  all: readonly T[],
): Map<string | null, T[]> {
  const index = new Map<string | null, T[]>();
  for (const ticket of all) {
    const children = index.get(ticket.parentId) ?? [];
    children.push(ticket);
    index.set(ticket.parentId, children);
  }
  for (const children of index.values()) children.sort(sortRecords);
  return index;
}
export function descendants<T extends HierarchyNode>(
  all: readonly T[],
  id: string,
): T[] {
  const index = childIndex(all),
    out: T[] = [],
    stack = [...(index.get(id) ?? [])].reverse();
  const seen = new Set([id]);
  while (stack.length) {
    const node = stack.pop()!;
    if (seen.has(node.id)) {
      throw new CycleError("Existing parent cycle detected", { id: node.id });
    }
    seen.add(node.id);
    out.push(node);
    const children = index.get(node.id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return out;
}
export function ensureCanParent(
  all: readonly HierarchyNode[],
  id: string,
  parentId: string,
): void {
  const map = new Map(all.map((t) => [t.id, t]));
  if (!map.has(parentId)) {
    throw new NotFoundError(`Parent ticket not found: ${parentId}`);
  }
  let current: string | null = parentId;
  const seen = new Set<string>();
  while (current) {
    if (current === id) {
      throw new CycleError("Move would create a parent cycle", {
        id,
        parentId,
      });
    }
    if (seen.has(current)) {
      throw new CycleError("Existing parent cycle detected", { id: current });
    }
    seen.add(current);
    current = map.get(current)?.parentId ?? null;
  }
}
function validateUpdateOptions(
  raw: unknown,
): Required<Pick<TicketUpdateOptions, "force">> & TicketUpdateOptions {
  if (!isRecord(raw)) {
    throw new ValidationError("Ticket update options must be an object");
  }
  if (raw.force !== undefined && typeof raw.force !== "boolean") {
    throw new ValidationError("force must be a boolean");
  }
  if (
    raw.expectedRevision !== undefined &&
    (typeof raw.expectedRevision !== "string" || !raw.expectedRevision.trim())
  ) {
    throw new ValidationError(
      "expectedRevision must be a non-empty revision token",
    );
  }
  return {
    force: raw.force === true,
    expectedRevision: raw.expectedRevision as string | undefined,
  };
}
function validateListOptions(raw: unknown): TicketListOptions {
  if (!isRecord(raw)) {
    throw new ValidationError("Ticket list options must be an object");
  }
  if (raw.status !== undefined && typeof raw.status !== "string") {
    throw new ValidationError("Ticket list status must be text");
  }
  if (raw.parentId != null && typeof raw.parentId !== "string") {
    throw new ValidationError(
      "Ticket list parentId must be a ticket reference or null",
    );
  }
  if (
    raw.limit !== undefined && raw.limit !== Infinity &&
    (typeof raw.limit !== "number" || !Number.isInteger(raw.limit) ||
      raw.limit < 0)
  ) {
    throw new ValidationError(
      "Ticket list limit must be a non-negative integer or Infinity",
    );
  }
  return raw as TicketListOptions;
}

/** Preserve existing ticket metadata and property ordering; the first
 * creation of a request key records the hash of the normalized input. */
const creationMetadata = [
  "why",
  "acceptance",
  "todos",
  "files",
  "size",
  "assumptions",
  "evaluation",
  "decision",
  "option",
  "createdBy",
  "refs",
  "outcome",
  "repro",
  "risks",
] as const;
function normalizeReference(p: ProjectState, ref: string): Promise<string> {
  if (typeof ref !== "string") {
    throw new ValidationError("Ticket reference must be text");
  }
  return ticketRef(p, ref);
}
async function normalizeParent(
  p: ProjectState,
  input: Record<string, unknown>,
) {
  const parent = input.parentId;
  return typeof parent === "string" && parent && !UUID_RE.test(parent)
    ? { ...input, parentId: await ticketRef(p, parent) }
    : input;
}

export function decodeTicketRecord(
  record: CanonicalRecord,
  p: Pick<ProjectState, "config">,
  validate: ReturnType<typeof ticketInputValidator>,
): Ticket {
  checkId(record.id);
  validate(record, p.config.statuses, { fields: p.config.fields }, true);
  // Legacy dates can be malformed strings: completion backfill diagnoses
  // them separately. Do not silently normalize persisted history.
  if (
    typeof record.createdAt !== "string" ||
    typeof record.updatedAt !== "string" ||
    !(record.parentId === null || typeof record.parentId === "string") ||
    (record.number !== undefined &&
      (typeof record.number !== "number" || !Number.isInteger(record.number)))
  ) {
    throw new ValidationError(
      "Invalid persisted ticket identity or timestamps",
      { id: record.id },
    );
  }
  // Canonical storage validates schemaVersion and filename identity.
  // Domain validation above establishes the required Ticket shape.
  return record as Ticket;
}

export function ticketApi(p: ProjectState, hooks: TicketApiHooks): TicketApi {
  const validate = (input: unknown, persisted = false) =>
    hooks.validate(
      input,
      p.config.statuses,
      { fields: p.config.fields },
      persisted,
    );
  const ticketRecord = (record: CanonicalRecord) =>
    decodeTicketRecord(record, p, hooks.validate);
  async function allTickets(): Promise<Ticket[]> {
    return (await listJson(p, "tickets")).map(ticketRecord);
  }
  async function readTicket(id: string) {
    const file = idPath(path.join(p.dir, "tickets"), id);
    await assertSafePath(p.dir, file);
    return readJson(file);
  }
  const getVersioned: TicketApi["getVersioned"] = async (ref) => {
    const current = await readTicket(await normalizeReference(p, ref));
    return { ticket: ticketRecord(current.value), revision: current.revision };
  };
  const get: TicketApi["get"] = async (ref) => (await getVersioned(ref)).ticket;
  const update = async (
    ref: string,
    rawPatch: unknown,
    rawOptions: unknown = {},
  ): Promise<Ticket> => {
    assertTicketMutation(rawPatch, "update");
    const { expectedRevision, force } = validateUpdateOptions(rawOptions);
    const id = await normalizeReference(p, ref);
    const patch = await normalizeParent(p, rawPatch);
    return hooks.lock(`ticket-write-${id}`, async () => {
      const current = await readTicket(id), rec = current.value;
      if (
        expectedRevision !== undefined && expectedRevision !== current.revision
      ) {
        throw new ConflictError(`Record changed since it was read: ${id}`, {
          id,
        });
      }
      const next: CanonicalRecord = {
        ...rec,
        ...patch,
        id,
        number: rec.number,
        schemaVersion: 1,
        createdAt: rec.createdAt,
        updatedAt: nowIso(),
      };
      if (next.status === "done" && rec.status !== "done") {
        next.completedAt = next.updatedAt;
        delete next.completedAtSource;
      } else if (next.status !== "done") {
        delete next.completedAt;
        delete next.completedAtSource;
      } else if (rec.completedAt !== undefined) {
        next.completedAt = rec.completedAt;
      } else {
        next.completedAt = rec.updatedAt;
        next.completedAtSource = "updatedAt";
      }
      const ticket = ticketRecord(next);
      if (ticket.parentId === id) {
        throw new CycleError("A ticket cannot be its own parent");
      }
      const topologyChanged = rec.parentId !== ticket.parentId ||
        rec.kind !== ticket.kind;
      const write = async (): Promise<Ticket> => {
        if (ticket.parentId) {
          ensureCanParent(await allTickets(), id, ticket.parentId);
        }
        if (topologyChanged && ticket.kind === "option") {
          const parent = ticket.parentId ? await get(ticket.parentId) : null;
          if (parent?.kind !== "decision") {
            throw new ValidationError(
              "An option must be a child of a decision",
            );
          }
        }
        if (ticket.status === "done" && rec.status !== "done" && !force) {
          const graph = await hooks.graph();
          const openChildren = graph.descendants(id).filter((x) =>
            !isFinished(x)
          );
          const blockers = graph.openBlockers(id);
          if (openChildren.length || blockers.length) {
            throw new OpenWorkError(
              `Ticket still has ${openChildren.length} open descendant(s) and ${blockers.length} open blocker(s); finish them first or use force`,
              {
                id,
                openChildren: openChildren.map((x) => x.id),
                blockers: blockers.map((x) => x.id),
              },
            );
          }
        }
        return writeJson(p, "tickets", ticket, {
          expectedRevision: current.revision,
        });
      };
      // Cross-ticket moves must not both validate the same old hierarchy.
      // Keep the topology lock outside the settle callback, which may update a parent.
      const written = topologyChanged
        ? await hooks.lock("ticket-hierarchy", write)
        : await write();
      if (ticket.status === "done" && rec.status !== "done") {
        await hooks.settle(ticket);
      }
      return written;
    });
  };
  const create = async (rawInput: unknown): Promise<Ticket> => {
    assertTicketMutation(rawInput, "create");
    const normalized = await normalizeParent(p, rawInput);
    validate(normalized);
    // The shared validation establishes the writable shape. Domain
    // validators preserve legacy optional fields and reject malformed input.
    let input = normalized as unknown as TicketCreateInput;
    const requestHash = input.requestKey
      ? hash(
        stableJson(Object.fromEntries(
          Object.entries(input).filter(([key]) => key !== "requestKey"),
        ))!,
      )
      : undefined;
    if (!input.description && !input.origin) {
      const template = await hooks.template(input.kind ?? "task");
      if (template) input = { ...input, description: template };
    }
    return hooks.lock("ticket-number", async () => {
      const create = async () => {
        const tickets = await allTickets();
        if (input.requestKey) {
          const existing = tickets.find((t) =>
            t.requestKey === input.requestKey
          );
          if (existing) {
            if (existing.requestHash !== requestHash) {
              throw new ConflictError(
                "This requestKey was already used with a different ticket payload",
                { id: existing.id },
              );
            }
            return existing;
          }
        }
        // Read the parent through the same safe file boundary as get/update.
        const parent = input.parentId ? await get(input.parentId) : null;
        if (input.kind === "option" && parent?.kind !== "decision") {
          throw new ValidationError(
            "An option must be a child of a decision",
          );
        }
        const number = tickets.reduce((max, t) =>
          Math.max(max, t.number ?? 0), 0) + 1;
        const date = nowIso(), kind = input.kind ?? "task";
        const statuses = p.config.statuses;
        const status = input.status ??
          (kind === "feature" && statuses.includes("in_planning")
            ? "in_planning"
            : statuses[0]);
        const metadata = Object.fromEntries(
          creationMetadata
            .filter((key) =>
              input[key] !== undefined && input[key] !== null &&
              input[key] !== "" &&
              !(Array.isArray(input[key]) && !input[key]?.length)
            )
            .map((key) => [key, input[key]]),
        );
        const record: Ticket = {
          schemaVersion: 1,
          id: uuidv7(),
          number,
          title: input.title.trim(),
          kind,
          description: input.description ?? "",
          status,
          priority: input.priority ?? "normal",
          labels: input.labels ?? [],
          properties: input.properties ?? {},
          parentId: input.parentId ?? null,
          ...(input.requestKey
            ? { requestKey: input.requestKey, requestHash }
            : {}),
          ...(input.codePlan ? { codePlan: input.codePlan } : {}),
          ...(input.checklist ? { checklist: input.checklist } : {}),
          ...(input.origin ? { origin: input.origin } : {}),
          ...metadata,
          ...(status === "done" ? { completedAt: date } : {}),
          createdAt: date,
          updatedAt: date,
        };
        return writeJson(p, "tickets", ticketRecord(record), {
          create: true,
        });
      };
      return input.parentId ? hooks.lock("ticket-hierarchy", create) : create();
    });
  };
  return {
    create,
    createFromInput: create,
    updateFromInput: update,
    get,
    getVersioned,
    async list(raw = {}) {
      const { status, parentId, limit = 5000 } = validateListOptions(raw);
      const parent = typeof parentId === "string"
        ? await normalizeReference(p, parentId)
        : parentId;
      return (await allTickets()).filter((t) =>
        (!status || t.status === status) &&
        (parent === undefined || t.parentId === parent)
      ).sort(sortRecords).slice(0, limit);
    },
    update,
    move: (id, parentId) => update(id, { parentId: parentId ?? null }),
    rollup: (id) => hooks.rollup(id),
    async readiness(ref) {
      const id = await normalizeReference(p, ref), graph = await hooks.graph();
      const ticket = graph.byId.get(id);
      if (!ticket) throw new NotFoundError(`Ticket not found: ${ref}`, { id });
      const result = hooks.readiness(graph, ticket);
      return {
        ready: result.ready,
        blockers: graph.explicitEdges.filter((r) => r.targetId === id).map((
          r,
        ) => ({
          relationshipId: r.id,
          ticket: graph.byId.get(r.sourceId) ?? null,
        })),
        reasons: result.reasons,
      };
    },
  };
}
