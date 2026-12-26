import { readCommand } from "../src/cli-read.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const out = createCliOutput(p.key);
  const handled: boolean = await readCommand(p, "search", "work", [
    "--format",
    "json",
  ], out);
  // @ts-expect-error only text arguments
  await readCommand(p, "context", undefined, [2], out);
  // @ts-expect-error missing canonical read API
  await readCommand({}, "validate", undefined, [], out);
  void handled;
}
void check;
