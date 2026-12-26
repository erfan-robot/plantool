import { ticketCommand, workflowCommand } from "../src/cli-ticket-workflow.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const write = createCliOutput(p.key);
  const result: boolean = await ticketCommand(
    p,
    "create",
    ["--title", "test"],
    write,
  );
  await workflowCommand(p, "next", [], write);
  // @ts-expect-error a command cannot accept numeric argv
  await ticketCommand(p, "show", [1], write);
  // @ts-expect-error incomplete project hosts are refused
  await workflowCommand({ root: "." }, "next", [], write);
  void result;
}
void check;
