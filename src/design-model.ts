// Canonical, storage-free design model and code-plan boundaries.
import { NotFoundError, ValidationError } from "./errors.ts";
import { UUID_RE } from "./storage-primitives.ts";
import type {
  CodePlan,
  CodePlanEntry,
  Component,
  Contract,
  Ticket,
  TypeRecord,
} from "./planning-types.ts";
import type { ProviderEdge, WorkGraphDesign } from "./work-graph.ts";

export const DEFAULT_COMPONENT_KINDS = Object.freeze(
  ["module", "service", "class", "method", "function", "ui-component"] as const,
);
export const CODE_PLAN_KEYS = Object.freeze(
  ["implements", "consumes", "changes"] as const,
);
export type CodePlanKey = typeof CODE_PLAN_KEYS[number];
export const CODE_STAGES = Object.freeze(["mock", "full"] as const);
export type CodeStage = typeof CODE_STAGES[number];

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isKey = (x: unknown): x is CodePlanKey =>
  CODE_PLAN_KEYS.some((k) => k === x);
const isStage = (x: unknown): x is CodeStage =>
  CODE_STAGES.some((s) => s === x);
function validateEntry(
  key: CodePlanKey,
  value: unknown,
): asserts value is CodePlanEntry {
  if (
    !isRecord(value) || typeof value.component !== "string" ||
    !UUID_RE.test(value.component)
  ) {
    throw new ValidationError(`codePlan.${key} entries need a component id`);
  }
  if (
    value.stage !== undefined && (key !== "implements" || !isStage(value.stage))
  ) {
    throw new ValidationError(
      `codePlan.${key} stage must be mock or full (implements only)`,
    );
  }
  if (
    value.needs !== undefined && (key !== "consumes" || !isStage(value.needs))
  ) {
    throw new ValidationError(
      `codePlan.${key} needs must be mock or full (consumes only)`,
    );
  }
  for (const field of ["requires", "provides"] as const) {
    const list = value[field];
    if (
      list !== undefined &&
      (!Array.isArray(list) ||
        list.some((x) => typeof x !== "string" || !x.trim()))
    ) {
      throw new ValidationError(
        `codePlan.${key}.${field} must be a list of field paths`,
      );
    }
  }
}
/** Validate rather than rewriting committed records; extension fields survive. */
export function validateCodePlanShape(
  plan: unknown,
): asserts plan is CodePlan | null | undefined {
  if (plan == null) return;
  if (!isRecord(plan)) {
    throw new ValidationError("Ticket codePlan must be an object");
  }
  for (const [key, list] of Object.entries(plan)) {
    if (!isKey(key)) throw new ValidationError(`Unknown codePlan key: ${key}`);
    if (!Array.isArray(list)) {
      throw new ValidationError(`codePlan.${key} must be a list`);
    }
    for (const entry of list) validateEntry(key, entry);
  }
}
/** Normalize only new entries; the existing persisted format remains unchanged. */
export function normalizeEntry(
  key: CodePlanKey,
  entry: unknown,
): CodePlanEntry {
  if (!isKey(key)) {
    throw new ValidationError(
      `Code plan entry must be one of: ${CODE_PLAN_KEYS.join(", ")}`,
    );
  }
  validateEntry(key, entry);
  const { component, stage, needs, requires, provides } = entry;
  if (key !== "consumes") {
    return { component, ...(stage !== undefined ? { stage } : {}) };
  }
  const list = (values: string[]) => [...new Set(values.map((x) => x.trim()))];
  return {
    component,
    requires: list(requires ?? []),
    ...(provides !== undefined ? { provides: list(provides) } : {}),
    ...(needs !== undefined ? { needs } : {}),
  };
}
type ComponentIdentity = Pick<Component, "id" | "name" | "parentId">;
/** Iterative, cycle-bounded ancestor walk. Missing ancestors retain the known prefix. */
function lineage<T extends ComponentIdentity>(
  byId: ReadonlyMap<string, T>,
  id: string,
): T[] {
  const out: T[] = [], seen = new Set<string>();
  for (
    let cur = byId.get(id);
    cur && !seen.has(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  ) {
    seen.add(cur.id);
    out.push(cur);
  }
  return out;
}
export function qualifiedNames(
  components: readonly ComponentIdentity[],
): Map<string, string> {
  const byId = new Map(components.map((c) => [c.id, c]));
  return new Map(
    components.map((c) => [
      c.id,
      lineage(byId, c.id).reverse().map((x) => x.name).join("."),
    ]),
  );
}
/** Exact qualified names win; duplicate qualified/short identities never resolve arbitrarily. */
export function resolveComponentFrom<T extends ComponentIdentity>(
  components: readonly T[],
  ref: string,
): T {
  if (typeof ref !== "string" || !ref.trim()) {
    throw new ValidationError("A component id or name is required");
  }
  if (UUID_RE.test(ref)) {
    const c = components.find((c) => c.id === ref);
    if (!c) throw new NotFoundError(`Component not found: ${ref}`);
    return c;
  }
  const names = qualifiedNames(components),
    exact = components.filter((c) => names.get(c.id) === ref);
  if (exact.length === 1) return exact[0];
  const short = components.filter((c) => c.name === ref);
  const candidates = exact.length ? exact : short;
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    throw new ValidationError(
      `Component name ${ref} is ambiguous: ${
        candidates.map((c) => names.get(c.id)).join(", ")
      }`,
    );
  }
  throw new NotFoundError(`Component not found: ${ref}`);
}
export interface DesignModel extends WorkGraphDesign {
  components: readonly Component[];
  types: readonly TypeRecord[];
  contracts: readonly Contract[];
  byId: ReadonlyMap<string, Component>;
  typeMap: ReadonlyMap<string, TypeRecord>;
  contractOf: ReadonlyMap<string, Contract>;
  tickets: readonly Ticket[];
  providersOf(componentId: string): Ticket[];
  stageOf(ticket: Ticket, componentId: string): CodeStage;
}
export interface DesignHost {
  components(): Promise<readonly Component[]>;
  types(): Promise<readonly TypeRecord[]>;
  contracts(): Promise<readonly Contract[]>;
  tickets(): Promise<readonly Ticket[]>;
}
export function buildDesignModel(
  components: readonly Component[],
  types: readonly TypeRecord[],
  contracts: readonly Contract[],
  tickets: readonly Ticket[],
): DesignModel {
  const byId = new Map(components.map((c) => [c.id, c])),
    typeMap = new Map(types.map((t) => [t.name, t])),
    contractOf = new Map(contracts.map((c) => [c.componentId, c]));
  const names = qualifiedNames(components);
  const ancestry = new Map<string, readonly string[]>();
  const ancestors = (id: string) => {
    const cached = ancestry.get(id);
    if (cached) return cached;
    const ids = lineage(byId, id).map((c) => c.id);
    ancestry.set(id, ids);
    return ids;
  };
  const implementers = new Map<string, Ticket[]>();
  for (const t of tickets) {
    validateCodePlanShape(t.codePlan);
    for (const entry of t.codePlan?.implements ?? []) {
      const list = implementers.get(entry.component) ?? [];
      list.push(t);
      implementers.set(entry.component, list);
    }
  }
  /** Preserve nearest-ancestor first and ticket insertion order. */
  const providersOf = (
    id: string,
  ) => [...new Set(ancestors(id).flatMap((k) => implementers.get(k) ?? []))];
  const stageOf = (t: Ticket, id: string): CodeStage => {
    const ids = new Set(ancestors(id));
    const own = (t.codePlan?.implements ?? []).filter((e) =>
      ids.has(e.component)
    );
    return own.length > 0 && own.every((e) => e.stage === "mock")
      ? "mock"
      : "full";
  };
  const providerEdges: ProviderEdge[] = [];
  for (const t of tickets) {
    for (const e of t.codePlan?.consumes ?? []) {
      const providers = providersOf(e.component).filter((p) => p.id !== t.id);
      const wanted = e.needs ?? "full";
      let chosen = providers.filter((p) => stageOf(p, e.component) === wanted);
      if (!chosen.length && wanted === "mock") {
        chosen = providers.filter((p) => stageOf(p, e.component) === "full");
      }
      for (const p of chosen) {
        providerEdges.push({
          sourceId: p.id,
          targetId: t.id,
          component: e.component,
          stage: stageOf(p, e.component),
        });
      }
    }
  }
  return {
    components,
    types,
    contracts,
    byId,
    typeMap,
    contractOf,
    names,
    providersOf,
    stageOf,
    providerEdges,
    tickets,
  };
}
export async function designModelFrom(
  host: DesignHost,
  tickets?: readonly Ticket[],
): Promise<DesignModel> {
  const [components, types, contracts] = await Promise.all([
    host.components(),
    host.types(),
    host.contracts(),
  ]);
  return buildDesignModel(
    components,
    types,
    contracts,
    tickets ?? await host.tickets(),
  );
}
