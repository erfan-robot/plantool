import { recordsCommand } from "../src/cli-records.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const out = createCliOutput(p.key);
  const handled: boolean = await recordsCommand(p, "relation", "list", [
    "--format",
    "json",
  ], out);
  // @ts-expect-error arguments must be text
  await recordsCommand(p, "goal", "create", [2], out);
  // @ts-expect-error host needs canonical APIs
  await recordsCommand({}, "comment", "list", [], out);
  void handled;
}
void check;
