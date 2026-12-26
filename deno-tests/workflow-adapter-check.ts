import type {
  DependencyResult,
  FinishResult,
  NextTicket,
  Project,
  RelationGraphResult,
  Ticket,
} from "../src/index.d.ts";
import {
  claimTicket,
  dependencies,
  finishTicket,
  nextTickets,
  relationGraph,
  releaseTicket,
  workGraph,
} from "../src/workflow.ts";
import type { DesignModel } from "../src/design-model.ts";
import type { WorkGraph } from "../src/work-graph.ts";
async function check(p: Project) {
  const g: WorkGraph<DesignModel> = await workGraph(p);
  const next: NextTicket[] = await nextTickets(p, {
    includeSharedClaims: false,
  });
  const dep: DependencyResult = await dependencies(p, { root: "PLAN-1" });
  const rg: RelationGraphResult = await relationGraph(p);
  const claimed: Ticket = await claimTicket(p, "PLAN-1", { agent: "Dot" });
  await releaseTicket(p, claimed.id);
  const finished: FinishResult = await finishTicket(p, claimed.id, {
    agent: "Dot",
  });
  // @ts-expect-error claim requires an agent
  await claimTicket(p, "PLAN-1", {});
  // @ts-expect-error graph limits are numbers
  await dependencies(p, { limit: "5" });
  // @ts-expect-error required graph data loader cannot be absent
  await workGraph({ tickets: p.tickets, relations: p.relations });
  void [g, next, dep, rg, finished];
}
void check;
