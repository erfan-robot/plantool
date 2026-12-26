import type {
  ClaimOptions,
  FinishOptions,
  FinishResult,
  Project,
  ReleaseOptions,
  Ticket,
} from "../src/index.d.ts";
import {
  claimTicketFrom,
  finishTicketFrom,
  releaseTicketFrom,
  type WorkflowHost,
} from "../src/workflow-api.ts";
async function check(p: Project, host: WorkflowHost) {
  const c: ClaimOptions = { agent: "Dot", leaseMinutes: 5 };
  const r: ReleaseOptions = { agent: "Dot" };
  const f: FinishOptions = {
    agent: "Dot",
    outcome: { verifiedBy: "deno task check", changedFiles: ["src/a.ts"] },
  };
  const claimed: Ticket = await claimTicketFrom(host, "PLAN-1", c);
  await releaseTicketFrom(host, "PLAN-1", r);
  const completed: FinishResult = await finishTicketFrom(host, "PLAN-1", f);
  await p.claim("PLAN-1", c);
  await p.release("PLAN-1", r);
  await p.finish("PLAN-1", f);
  // @ts-expect-error force must be a boolean
  await p.claim("PLAN-1", { agent: "Dot", force: "false" });
  // @ts-expect-error changedFiles must be a string array
  await p.finish("PLAN-1", { outcome: { changedFiles: "a.ts" } });
  void [claimed, completed];
}
void check;
