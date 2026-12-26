import {
  buildDesignModel,
  type CodePlanKey,
  type CodeStage,
  type DesignHost,
  designModelFrom,
  normalizeEntry,
  qualifiedNames,
  resolveComponentFrom,
} from "../src/design-model.ts";
import type { CodePlanEntry, Component, Ticket } from "../src/index.d.ts";
import type { WorkGraphDesign } from "../src/work-graph.ts";
async function check(host: DesignHost, component: Component, ticket: Ticket) {
  const m = await designModelFrom(host);
  const design: WorkGraphDesign = buildDesignModel([component], [], [], [
    ticket,
  ]);
  const stage: CodeStage = m.stageOf(ticket, component.id);
  const key: CodePlanKey = "consumes";
  const e: CodePlanEntry = normalizeEntry(key, {
    component: component.id,
    needs: "mock",
  });
  const c: Component = resolveComponentFrom([component], component.id);
  const name: string | undefined = qualifiedNames([c]).get(c.id);
  // @ts-expect-error unsupported code-plan key
  normalizeEntry("build", { component: component.id });
  // @ts-expect-error component reference must be a string
  resolveComponentFrom([c], 42);
  void [design, stage, e, name];
}
void check;
