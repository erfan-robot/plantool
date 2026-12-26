import { codePlanApi, type CodePlanHost } from "../src/code-plan-api.ts";
import {
  attachDesignApi,
  type DesignApi,
  type DesignBase,
} from "../src/design-api.ts";
import type { CodePlan, Project, Ticket } from "../src/index.d.ts";
async function check(p: CodePlanHost, base: DesignBase, project: Project) {
  const api = codePlanApi(p);
  const ticket: Ticket = await api.add("PLAN-1", "implements", "Service", {
    stage: "mock",
  });
  await project.codePlan.add("PLAN-2", "consumes", "Service", {
    needs: "mock",
    requires: ["value"],
  });
  const plan: CodePlan = await api.get(ticket.id);
  const design: DesignApi = attachDesignApi(base);
  // @ts-expect-error stage is for implements
  await api.add("PLAN-1", "consumes", "Service", { stage: "mock" });
  // @ts-expect-error unknown mutation key
  await api.remove("PLAN-1", "random", "Service");
  void [plan, design];
}
void check;
