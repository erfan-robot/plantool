import { designCommand } from "../src/cli-design.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const out = createCliOutput(p.key);
  const handled: boolean = await designCommand(p, "component", "list", [
    "--format",
    "json",
  ], out);
  // @ts-expect-error CLI arguments must be text
  await designCommand(p, "type", "set", [2], out);
  // @ts-expect-error no canonical design host
  await designCommand({}, "type", "list", [], out);
  void handled;
}
void check;
