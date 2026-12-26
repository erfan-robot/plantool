import { roadmapCommand } from "../src/cli-roadmap.ts";
import { createCliOutput } from "../src/cli-output.ts";
import type { Project } from "../src/project-api-types.ts";
async function check(p: Project) {
  const out = createCliOutput(p.key);
  const handled: boolean = await roadmapCommand(p, "tree", undefined, [
    "--format",
    "json",
  ], out);
  // @ts-expect-error CLI arguments must be text
  await roadmapCommand(p, "deps", undefined, [2], out);
  // @ts-expect-error host must provide canonical roadmap methods
  await roadmapCommand({}, "timeline", undefined, [], out);
  void handled;
}
void check;
