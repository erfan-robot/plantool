// Thin typed orchestration of the canonical design modules.
import { type ComponentApi, componentApi } from "./component-api.ts";
import {
  type ContractApi,
  contractApi,
  type TypeApi,
  typeApi,
} from "./schema-record-api.ts";
import { type CodePlanApi, codePlanApi } from "./code-plan-api.ts";
import {
  DEFAULT_COMPONENT_KINDS,
  type DesignModel,
  designModelFrom,
} from "./design-model.ts";
import {
  checkDesignFrom,
  type ResolvedCodePlan,
  resolvedCodePlanFrom,
} from "./design-diagnostics.ts";
import type { CheckResult, Ticket } from "./planning-types.ts";
import type { ProjectState } from "./project-config.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { RelationshipApi } from "./comment-relation-api.ts";
import type { ChecklistApi } from "./checklists.ts";
import type { BlueprintApi } from "./blueprints.ts";

export interface DesignApi {
  components: ComponentApi;
  types: TypeApi;
  contracts: ContractApi;
  codePlan: CodePlanApi;
  check(): Promise<CheckResult>;
}
export interface DesignBase extends ProjectState {
  tickets: TicketApi;
  relations: RelationshipApi;
  resolveTicket(ref: string): Promise<string>;
  ticketKey(ticket: Ticket): string | null;
  checklists?: ChecklistApi;
  blueprints?: BlueprintApi;
}
export type DesignProject = DesignBase & DesignApi;
interface DesignModelHost {
  components: Pick<ComponentApi, "list">;
  types: Pick<TypeApi, "list">;
  contracts: Pick<ContractApi, "list">;
  tickets: Pick<TicketApi, "list">;
}
type DesignCheckHost =
  & DesignModelHost
  & Pick<
    DesignBase,
    "config" | "relations" | "ticketKey" | "checklists" | "blueprints"
  >;

export function designModel(
  p: DesignModelHost,
  tickets?: readonly Ticket[],
): Promise<DesignModel> {
  return designModelFrom({
    components: () => p.components.list(),
    types: () => p.types.list(),
    contracts: () => p.contracts.list(),
    tickets: () => p.tickets.list({ limit: Infinity }),
  }, tickets);
}
export function checkProject(p: DesignCheckHost): Promise<CheckResult> {
  return checkDesignFrom({
    model: () => designModel(p),
    relations: () => p.relations.list(),
    componentKinds: p.config.componentKinds ?? DEFAULT_COMPONENT_KINDS,
    ticketKey: (t) => p.ticketKey(t),
    checklistWarnings: async () => await p.checklists?.check?.() ?? [],
    blueprintMissing: async () => await p.blueprints?.check?.() ?? [],
  });
}
export async function resolvedCodePlan(
  p: DesignModelHost,
  ticket: Ticket,
): Promise<ResolvedCodePlan | null> {
  if (!Object.keys(ticket.codePlan ?? {}).length) return null;
  return resolvedCodePlanFrom(await designModel(p), ticket);
}
export function attachDesignApi<P extends DesignBase>(p: P): P & DesignApi {
  const components = componentApi(p);
  const componentHost = Object.assign(p, { components });
  const attached = Object.assign(componentHost, {
    types: typeApi(componentHost),
    contracts: contractApi(componentHost),
    codePlan: codePlanApi(componentHost),
  });
  return Object.assign(attached, { check: () => checkProject(attached) });
}
