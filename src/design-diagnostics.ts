import { CODE_PLAN_KEYS, type DesignModel } from "./design-model.ts";
import { compatible, deref, describe, refs, schemaAt } from "./schema.ts";
import {
  blockingCycleNodes,
  type RelationshipRecord,
} from "./comment-relation-api.ts";
import type {
  CheckResult,
  Contract,
  Diagnostic,
  Schema,
  Status,
  Ticket,
} from "./planning-types.ts";
import type { BlueprintApi } from "./blueprints.ts";

export interface DesignDiagnosticsHost {
  model(): Promise<DesignModel>;
  relations(): Promise<readonly RelationshipRecord[]>;
  componentKinds: readonly string[];
  ticketKey(ticket: Ticket): string | null;
  checklistWarnings?(): Promise<Diagnostic[]>;
  blueprintMissing?(): ReturnType<BlueprintApi["check"]>;
}
interface ResolvedProviderTicket {
  id: string;
  title: string;
  status: Status;
}
export interface ResolvedCodePlanEntry {
  id: string;
  name: string;
  kind: string | null;
  contract: Pick<Contract, "version" | "input" | "output"> | null;
  requires?: string[];
  provides?: string[];
  providerTickets?: ResolvedProviderTicket[];
}
export interface ResolvedCodePlan {
  implements?: ResolvedCodePlanEntry[];
  consumes?: ResolvedCodePlanEntry[];
  changes?: ResolvedCodePlanEntry[];
  types: Record<string, Schema>;
}

/** All members of existing component parent cycles, without recursion. */
function componentCycleNodes(m: DesignModel): string[] {
  const done = new Set<string>(), cyclic = new Set<string>();
  for (const component of m.components) {
    const chain: string[] = [], seen = new Map<string, number>();
    let id: string | null = component.id;
    while (id && !done.has(id)) {
      const index = seen.get(id);
      if (index !== undefined) {
        for (const node of chain.slice(index)) cyclic.add(node);
        break;
      }
      seen.set(id, chain.length);
      chain.push(id);
      id = m.byId.get(id)?.parentId ?? null;
    }
    for (const node of chain) done.add(node);
  }
  return [...cyclic].sort();
}

export async function checkDesignFrom(
  p: DesignDiagnosticsHost,
): Promise<CheckResult> {
  const m = await p.model(), tickets = m.tickets;
  const errors: Diagnostic[] = [], warnings: Diagnostic[] = [];
  const err = (
    code: string,
    message: string,
    extra: Record<string, unknown> = {},
  ) => errors.push({ code, message, ...extra });
  const warn = (
    code: string,
    message: string,
    extra: Record<string, unknown> = {},
  ) => warnings.push({ code, message, ...extra });
  const name = (id: string) => m.names.get(id) ?? id;
  const kinds = p.componentKinds;
  const methodOwners = new Set(
    m.components.filter((c) => c.kind === "method").map((c) => c.parentId),
  );

  for (const c of m.components) {
    if (!kinds.includes(c.kind)) {
      err(
        "UNKNOWN_COMPONENT_KIND",
        `${name(c.id)} has unknown kind ${c.kind}`,
        { componentId: c.id },
      );
    }
    if (c.parentId && !m.byId.has(c.parentId)) {
      err(
        "MISSING_COMPONENT_PARENT",
        `${name(c.id)} refers to missing parent ${c.parentId}`,
        { componentId: c.id },
      );
    }
    const parent = c.parentId ? m.byId.get(c.parentId) : undefined;
    if (
      c.kind === "method" && !["class", "service"].includes(parent?.kind ?? "")
    ) {
      err(
        "METHOD_WITHOUT_OWNER",
        `Method ${name(c.id)} must belong to a class or service`,
        { componentId: c.id },
      );
    }
    if (["service", "class"].includes(c.kind) && !methodOwners.has(c.id)) {
      warn("NO_METHODS", `${c.kind} ${name(c.id)} has no methods`, {
        componentId: c.id,
      });
    }
    if (["method", "function"].includes(c.kind) && !m.contractOf.has(c.id)) {
      warn("CONTRACT_MISSING", `${c.kind} ${name(c.id)} has no contract`, {
        componentId: c.id,
      });
    }
  }
  const componentCycles = componentCycleNodes(m);
  if (componentCycles.length) {
    err(
      "COMPONENT_PARENT_CYCLE",
      `Component parent cycle: ${componentCycles.map(name).join(", ")}`,
      { components: componentCycles },
    );
  }
  for (const k of m.contracts) {
    if (!m.byId.has(k.componentId)) {
      err(
        "CONTRACT_WITHOUT_COMPONENT",
        `Contract ${k.id} refers to missing component ${k.componentId}`,
        { contractId: k.id },
      );
    }
    for (const r of [...refs(k.input), ...refs(k.output)]) {
      if (!m.typeMap.has(r)) {
        err(
          "UNKNOWN_TYPE",
          `Contract of ${name(k.componentId)} uses unknown type ${r}`,
          { componentId: k.componentId, type: r },
        );
      }
    }
  }
  for (const t of m.types) {
    for (const r of refs(t.schema)) {
      if (!m.typeMap.has(r)) {
        err("UNKNOWN_TYPE", `Type ${t.name} uses unknown type ${r}`, {
          type: r,
        });
      }
    }
  }

  for (const t of tickets) {
    const plan = t.codePlan ?? {};
    for (const key of CODE_PLAN_KEYS) {
      for (const e of plan[key] ?? []) {
        if (!m.byId.has(e.component)) {
          err(
            "UNKNOWN_COMPONENT",
            `Ticket ${t.id} ${key} missing component ${e.component}`,
            { ticketId: t.id },
          );
        }
      }
    }
    for (const e of plan.implements ?? []) {
      const c = m.byId.get(e.component);
      if (!c) continue;
      if (["method", "function"].includes(c.kind) && !m.contractOf.has(c.id)) {
        warn(
          "IMPLEMENTS_WITHOUT_CONTRACT",
          `Ticket ${t.id} implements ${
            name(c.id)
          } before its contract is defined`,
          { ticketId: t.id, componentId: c.id },
        );
      }
    }
    for (const e of plan.consumes ?? []) {
      const c = m.byId.get(e.component);
      if (!c) continue;
      const k = m.contractOf.get(c.id);
      if (!k) {
        err(
          "CONSUMES_WITHOUT_CONTRACT",
          `Ticket ${t.id} consumes ${name(c.id)}, which has no contract`,
          { ticketId: t.id, componentId: c.id },
        );
        continue;
      }
      for (const raw of e.requires ?? []) {
        const [field, wanted] = raw.split(":").map((s) => s.trim());
        const at = schemaAt(k.output, field.split("."), m.typeMap);
        if (!at) {
          const top = deref(k.output, m.typeMap);
          const offered = top?.type === "object"
            ? Object.keys(top.properties ?? {}).join(", ")
            : describe(top);
          err(
            "REQUIRED_FIELD_MISSING",
            `Ticket ${t.id} needs ${
              name(c.id)
            } → output.${field}, but the contract returns: ${
              offered || "nothing"
            }`,
            { ticketId: t.id, componentId: c.id, field },
          );
        } else if (wanted && !compatible(at.type, wanted)) {
          err(
            "REQUIRED_FIELD_TYPE",
            `Ticket ${t.id} needs ${
              name(c.id)
            } → output.${field} as ${wanted}, contract has ${describe(at)}`,
            {
              ticketId: t.id,
              componentId: c.id,
              field,
              expected: wanted,
              actual: describe(at),
            },
          );
        }
      }
      const provides = e.provides;
      if (provides) {
        const input = deref(k.input, m.typeMap);
        const missing = (input?.required ?? []).filter((f) =>
          !provides.includes(f)
        );
        if (missing.length) {
          err(
            "INPUT_NOT_PROVIDED",
            `Ticket ${t.id} calls ${name(c.id)} without required input: ${
              missing.join(", ")
            }`,
            { ticketId: t.id, componentId: c.id, missing },
          );
        }
        const unknown = provides.filter((f) =>
          !schemaAt(k.input, f.split("."), m.typeMap)
        );
        if (unknown.length) {
          warn(
            "INPUT_UNKNOWN",
            `Ticket ${t.id} provides ${unknown.join(", ")}, which ${
              name(c.id)
            } does not accept`,
            { ticketId: t.id, componentId: c.id, unknown },
          );
        }
      }
      const providers = m.providersOf(c.id);
      if (!providers.length) {
        warn(
          "NO_PROVIDER",
          `${
            name(c.id)
          } is consumed by ticket ${t.id} but no ticket implements it`,
          { ticketId: t.id, componentId: c.id },
        );
      }
      const hasFull = providers.some((prov) =>
        m.stageOf(prov, c.id) === "full"
      );
      if ((e.needs ?? "full") === "full" && providers.length && !hasFull) {
        warn(
          "ONLY_MOCK_PROVIDER",
          `${
            name(c.id)
          } is consumed by ticket ${t.id} as full, but only a mock is planned`,
          { ticketId: t.id, componentId: c.id },
        );
      }
    }
    for (const e of plan.changes ?? []) {
      const consumers = tickets.filter((x) =>
        x.id !== t.id && x.status !== "done" && x.status !== "cancelled" &&
        (x.codePlan?.consumes ?? []).some((y) => y.component === e.component)
      );
      if (consumers.length) {
        warn(
          "CHANGE_AFFECTS_CONSUMERS",
          `Ticket ${t.id} changes ${
            name(e.component)
          }; affected open consumer tickets: ${
            consumers.map((x) => x.id).join(", ")
          }`,
          {
            ticketId: t.id,
            componentId: e.component,
            consumers: consumers.map((x) => x.id),
          },
        );
      }
    }
  }
  // provider/consumer edges combined with explicit blocks must not deadlock
  const relations = await p.relations();
  const cyclic = blockingCycleNodes([
    ...relations,
    ...m.providerEdges.map((e) => ({ ...e, type: "blocks" })),
  ]);
  if (cyclic.size) {
    err(
      "DEPENDENCY_CYCLE",
      `Provider/consumer and blocking dependencies form a cycle between tickets: ${
        [...cyclic].sort().join(", ")
      }`,
      { tickets: [...cyclic].sort() },
    );
  }

  // A ticket whose text names another ticket, without any relation between them, probably has an unlinked dependency.
  const linkedPairs = new Set(
    relations.flatMap(
      (r) => [`${r.sourceId}|${r.targetId}`, `${r.targetId}|${r.sourceId}`],
    ),
  );
  const titled = tickets.filter((x) =>
    String(x.title ?? "").trim().length >= 8
  );
  for (const t of tickets) {
    const text = `${t.description ?? ""} ${t.why ?? ""}`.toLocaleLowerCase();
    if (!text.trim()) continue;
    for (const o of titled) {
      if (o.id === t.id || o.parentId === t.id || t.parentId === o.id) continue;
      if (
        !text.includes(o.title.trim().toLocaleLowerCase()) ||
        linkedPairs.has(`${t.id}|${o.id}`)
      ) continue;
      warn(
        "UNLINKED_MENTION",
        `Ticket ${p.ticketKey(t) ?? t.id} mentions "${o.title}" (${
          p.ticketKey(o) ?? o.id
        }) without a relation; link it if it is a dependency`,
        { ticketId: t.id, otherId: o.id },
      );
    }
  }
  for (const w of await p.checklistWarnings?.() ?? []) {
    if (w.code !== "CHECKLIST_SUGGESTED") warnings.push(w);
  }
  const thin = await p.blueprintMissing?.() ?? [];
  if (thin.length) {
    warn(
      "BLUEPRINT_FIELDS_MISSING",
      `${thin.length} open ticket(s) lack what their blueprint expects (${
        thin.slice(0, 5).map((r) =>
          `${r.key ?? r.ticketId}: ${r.missing.join(", ")}`
        ).join("; ")
      }${thin.length > 5 ? "; …" : ""}). See plantool blueprint check`,
      { tickets: thin.map((r) => r.ticketId) },
    );
  }
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    counts: {
      components: m.components.length,
      types: m.types.length,
      contracts: m.contracts.length,
      ticketsWithCodePlan:
        tickets.filter((t) => t.codePlan && Object.keys(t.codePlan).length)
          .length,
    },
  };
}

/** Resolved code plan for context packets. */
export function resolvedCodePlanFrom(
  m: DesignModel,
  ticket: Ticket,
): ResolvedCodePlan | null {
  const plan = ticket.codePlan ?? {};
  if (!Object.keys(plan).length) return null;
  const typeNames = new Set<string>();
  const comp = (id: string): ResolvedCodePlanEntry => {
    const c = m.byId.get(id), k = m.contractOf.get(id);
    if (k) {
      for (const r of [...refs(k.input), ...refs(k.output)]) typeNames.add(r);
    }
    return {
      id,
      name: m.names.get(id) ?? id,
      kind: c?.kind ?? null,
      contract: k
        ? { version: k.version, input: k.input, output: k.output }
        : null,
    };
  };
  // Preserve the historical property insertion order (code-plan sections, then types).
  const sections: Omit<ResolvedCodePlan, "types"> = {};
  for (const key of CODE_PLAN_KEYS) {
    const entries = plan[key];
    if (!entries?.length) continue;
    sections[key] = entries.map((e) => ({
      ...comp(e.component),
      ...(e.requires ? { requires: e.requires } : {}),
      ...(e.provides ? { provides: e.provides } : {}),
      ...(key === "consumes"
        ? {
          providerTickets: m.providersOf(e.component).map((t) => ({
            id: t.id,
            title: t.title,
            status: t.status,
          })),
        }
        : {}),
    }));
  }
  const seen = new Set<string>(),
    queue = [...typeNames],
    types: Record<string, Schema> = {};
  while (queue.length) {
    const n = queue.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    const t = m.typeMap.get(n);
    if (!t) continue;
    Object.defineProperty(types, n, {
      value: t.schema,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    queue.push(...refs(t.schema));
  }
  return { ...sections, types };
}
