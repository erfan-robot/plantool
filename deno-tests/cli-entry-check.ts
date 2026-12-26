import { runCli } from "../bin/plantool.ts";
async function check() {
  await runCli(["--version"]);
  // @ts-expect-error CLI arguments must be text
  await runCli([42]);
}
void check;
