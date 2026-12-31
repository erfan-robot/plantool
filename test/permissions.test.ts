import path from "node:path";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../bin/plantool.ts", import.meta.url));
const metadata = fileURLToPath(new URL("../package.json", import.meta.url));
const decode = new TextDecoder();
function ensure(ok: unknown, detail: string): asserts ok {
  if (!ok) throw Error(detail);
}

Deno.test("selected project roles enforce actual scoped Deno permissions", async () => {
  const temp = await Deno.makeTempDir({ prefix: "plantool permissions " });
  const project = path.join(temp, "project");
  const other = path.join(temp, "outside.txt");
  const registry = path.join(temp, "registry");
  const tmp = path.join(temp, "tmp");
  const env = {
    DENO_DIR: path.join(temp, "cache"),
    DENO_NO_UPDATE_CHECK: "1",
    PLANTOOL_HOME: registry,
    PLANTOOL_AGENT: "synthetic-agent",
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    SYNTHETIC_PERMISSION_SECRET: "synthetic-only",
  };
  const common = [
    "run",
    "--no-config",
    "--no-lock",
    "--no-npm",
    "--no-remote",
    "--no-prompt",
  ];
  async function run(
    flags: string[],
    args: string[],
    cwd = project,
    script = entry,
  ) {
    const result = await new Deno.Command(Deno.execPath(), {
      args: [...common, ...flags, script, ...args],
      cwd,
      env,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(20_000),
    }).output();
    return { success: result.success, stdout: decode.decode(result.stdout) };
  }
  try {
    await Deno.mkdir(project);
    await Deno.mkdir(tmp);
    await Deno.writeTextFile(other, "unchanged");
    const scope = await run([
      "--allow-read=.",
      "--allow-env=TMPDIR,TMP,TEMP",
      "--deny-write",
      "--deny-run",
      "--deny-net",
      "--deny-ffi",
    ], ["--local-scope"]);
    ensure(scope.success, "scope calculation failed");
    const s = JSON.parse(scope.stdout);
    ensure(
      s.plan === path.join(s.root, ".plan") &&
        path.dirname(s.lockDirectory) === await Deno.realPath(tmp),
      "scope paths",
    );
    const readFlags = [
      "--allow-read=" + [s.root, metadata].join(","),
      "--allow-sys=uid,gid",
      "--deny-write",
      "--deny-env",
      "--deny-run",
      "--deny-net",
      "--deny-ffi",
    ];
    const editFlags = [
      "--allow-read=" + [s.root, metadata, s.lockDirectory].join(","),
      "--allow-write=" + [s.plan, s.lockDirectory].join(","),
      "--allow-env=PLANTOOL_AGENT,TMPDIR,TMP,TEMP",
      "--allow-sys=uid,gid",
      "--deny-run",
      "--deny-net",
      "--deny-ffi",
    ];
    ensure(
      (await run(editFlags, ["--local-edit", "init", "--key", "SCOPE"]))
        .success,
      "init failed",
    );
    ensure(
      (await run(editFlags, [
        "--local-edit",
        "ticket",
        "create",
        "--title",
        "Synthetic ticket",
        "--format",
        "json",
      ])).success,
      "create failed",
    );
    ensure(
      (await run(editFlags, [
        "--local-edit",
        "ticket",
        "update",
        "SCOPE-1",
        "--title",
        "Updated fixture",
        "--format",
        "json",
      ])).success,
      "update failed",
    );
    const listed = await run(readFlags, [
      "--local-read",
      "ticket",
      "list",
      "--format",
      "json",
    ]);
    ensure(
      listed.success &&
        JSON.parse(listed.stdout)[0].title === "Updated fixture",
      "read failed",
    );
    ensure(
      !(await run(readFlags, [
        "--local-read",
        "ticket",
        "create",
        "--title",
        "Denied",
      ])).success,
      "read role accepted mutation",
    );
    ensure(
      !(await run(editFlags, ["--local-edit", "next"])).success,
      "shared workflow allowed",
    );
    ensure(
      !(await run(editFlags, ["--local-edit", "projects", "list"])).success,
      "registry role allowed",
    );
    ensure(
      !(await run([
        ...readFlags.filter((f) => !f.startsWith("--allow-read=")),
        "--allow-read",
      ], ["--local-read", "ticket", "list"])).success,
      "read role accepted broad read",
    );
    ensure(
      !(await run([
        ...editFlags.filter((f) => f !== "--deny-run"),
        "--allow-run=git",
      ], ["--local-edit", "ticket", "list"])).success,
      "edit role accepted child execution",
    );
    const nested = path.join(project, "nested");
    await Deno.mkdir(nested);
    ensure(
      !(await run(readFlags, ["--local-read", "ticket", "list"], nested))
        .success,
      "scope fell back to ancestor plan",
    );
    // Run an inert synthetic probe with exactly the same flags as the CLI.
    const probe = path.join(temp, "probe.ts");
    await Deno.writeTextFile(
      probe,
      `
const [inside, outside, executable, role] = Deno.args;
async function denied(fn: () => unknown) {
  try { await fn(); } catch (e) {
    if (e instanceof Deno.errors.NotCapable || e instanceof Deno.errors.PermissionDenied) return;
    throw e;
  }
  throw Error("permission unexpectedly granted");
}
await denied(() => Deno.writeTextFile(outside!, "denied"));
if (role === "read") await denied(() => Deno.writeTextFile(inside!, "denied"));
await denied(() => Deno.env.get("SYNTHETIC_PERMISSION_SECRET"));
await denied(() => new Deno.Command(executable!, { args: ["--version"] }).output());
await denied(() => Deno.readTextFile(outside!));
console.log("denials verified");
`,
    );
    for (
      const [role, flags] of [["read", readFlags], ["edit", editFlags]] as const
    ) {
      const result = await run(
        [...flags],
        [path.join(s.plan, "denied.txt"), other, Deno.execPath(), role],
        project,
        probe,
      );
      ensure(
        result.success && result.stdout.trim() === "denials verified",
        "effective permission denial failed",
      );
    }
    ensure(
      await Deno.readTextFile(other) === "unchanged",
      "outside file changed",
    );
    let registered = false;
    try {
      await Deno.stat(registry);
      registered = true;
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) throw e;
    }
    ensure(!registered, "local mode touched registry");
    const after = await run(readFlags, [
      "--local-read",
      "ticket",
      "list",
      "--format",
      "json",
    ]);
    ensure(
      after.success && JSON.parse(after.stdout).length === 1,
      "unexpected record",
    );
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});
