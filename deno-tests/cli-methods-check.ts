import { methodsCommand } from "../src/cli-methods.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const out = createCliOutput(p.key);
  const handled: boolean = await methodsCommand(p, "blueprint", "list", [
    "--format",
    "json",
  ], out);
  // @ts-expect-error CLI arguments must be text
  await methodsCommand(p, "checklist", "status", [2], out);
  // @ts-expect-error host needs canonical planning method APIs
  await methodsCommand({}, "checklist", "list", [], out);
  void handled;
}
void check;
