import type {
  ContextOmissions,
  ContextPacket,
  Project,
} from "../src/index.d.ts";
import { contextFrom, type ContextHost } from "../src/agent-context.ts";
async function check(p: Project, host: ContextHost) {
  const packet: ContextPacket = await contextFrom(host, "PLAN-1", {
    budget: 1024,
  });
  const omitted: ContextOmissions = packet.omitted;
  const ready: boolean = (await p.context("PLAN-1")).readiness.ready;
  // @ts-expect-error a budget is numeric
  await p.context("PLAN-1", { budget: "1024" });
  void [omitted, ready];
}
void check;
