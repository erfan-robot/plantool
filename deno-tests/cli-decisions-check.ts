import { decisionsCommand } from "../src/cli-decisions.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const out = createCliOutput(p.key);
  const handled: boolean = await decisionsCommand(p, "decisions", undefined, [
    "--format",
    "json",
  ], out);
  // @ts-expect-error CLI arguments must be text
  await decisionsCommand(p, "ask", undefined, [2], out);
  // @ts-expect-error host needs canonical decision APIs
  await decisionsCommand({}, "decide", undefined, [], out);
  void handled;
}
void check;
