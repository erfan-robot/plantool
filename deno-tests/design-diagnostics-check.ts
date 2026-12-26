import {
  checkDesignFrom,
  type DesignDiagnosticsHost,
  type ResolvedCodePlan,
  resolvedCodePlanFrom,
} from "../src/design-diagnostics.ts";
import type { CheckResult, Ticket } from "../src/index.d.ts";
async function check(p: DesignDiagnosticsHost, t: Ticket) {
  const result: CheckResult = await checkDesignFrom(p);
  const context: ResolvedCodePlan | null = resolvedCodePlanFrom(
    await p.model(),
    t,
  );
  const name: string | undefined = context?.consumes?.[0]?.name;
  // @ts-expect-error a ticket is required
  resolvedCodePlanFrom(await p.model(), "PLAN-1");
  void [result, name];
}
void check;
