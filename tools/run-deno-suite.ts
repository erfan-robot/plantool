// Run the unchanged Node-compatible tests through Deno, in an isolated
// Plantool home and without package downloads or external network access.
// This prevents the suite from registering fixtures in the user's registry.
// Full suite remains the default. The project-specific quick task selects
// changed tests without introducing a second runner or changing CI.
if (
  Deno.args.some((arg) => arg !== "--changed=origin/main") ||
  Deno.args.length > 1
) {
  throw new Error("Only --changed=origin/main is supported by this test task");
}
const home = await Deno.makeTempDir({ prefix: "plantool-deno-test-" });
let code = 1;
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 300_000);
try {
  const result = await new Deno.Command(Deno.execPath(), {
    signal: controller.signal,
    args: [
      "test",
      "--no-check",
      "--no-lock",
      "--no-npm",
      "--no-remote",
      "--allow-read",
      "--allow-write",
      "--allow-env",
      "--allow-sys",
      "--allow-run=git,deno",
      "--allow-net=127.0.0.1,localhost",
      ...Deno.args,
      "test/",
    ],
    env: {
      PLANTOOL_HOME: home,
      PLANTOOL_NO_REGISTER: "",
      PLANTOOL_TEST_REAL_MODEL: "0",
      PLANTOOL_OFFLINE: "1",
      PLANTOOL_EMBEDDER: "",
      PLANTOOL_SIMILAR: "",
    },
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).spawn().status;
  code = result.code;
} finally {
  clearTimeout(timeout);
  await Deno.remove(home, { recursive: true });
}
Deno.exit(code);
