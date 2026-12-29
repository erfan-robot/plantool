// Optional local architecture analysis, independent of the project's runtime.
// A pinned, nonrecursive checkout avoids a recursive Plantool submodule chain.
const PIN = "c2f3d2acd130a4a7b414bc1bf42797747aac6d06";
const URL = "https://github.com/erfan-robot/der_architektur_generator.git";
const cache = ".architecture-tool";
const run = async (command: string, args: string[], capture = false) => {
  const result = await new Deno.Command(command, {
    args,
    stdout: capture ? "piped" : "inherit",
    stderr: "inherit",
  }).output();
  if (!result.success) throw Error(command + " failed (" + result.code + ")");
  return capture ? new TextDecoder().decode(result.stdout).trim() : "";
};
const verify = async () => {
  const stat = await Deno.lstat(cache);
  if (!stat.isDirectory || stat.isSymlink) {
    throw Error("Architecture cache must be a regular directory");
  }
  if (await run("git", ["-C", cache, "rev-parse", "HEAD"], true) !== PIN) {
    throw Error(
      "Incorrect architecture generator revision; recreate the cache explicitly.",
    );
  }
  if (
    await run("git", [
      "-C",
      cache,
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--ignore-submodules=all",
    ], true) !== ""
  ) {
    throw Error(
      "Architecture tool cache contains local changes; refusing to run it.",
    );
  }
};
const flags = [
  "--config",
  cache + "/deno.json",
  "--node-modules-dir=none",
  "--lock=" + cache + "/semantic.lock",
  "--frozen-lockfile",
  "--no-remote",
];
const [action, ...args] = Deno.args;
try {
  if (action === "setup") {
    let exists = true;
    try {
      await Deno.lstat(cache);
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) exists = false;
      else throw e;
    }
    if (!exists) {
      await run("git", [
        "clone",
        "--no-recurse-submodules",
        "--no-checkout",
        URL,
        cache,
      ]);
      await run("git", ["-C", cache, "checkout", "--detach", PIN]);
    }
    await verify();
    if ("typescript" === "typescript") {
      await run("deno", [
        "install",
        "--entrypoint",
        ...flags,
        ...(args.includes("--cached-only") ? ["--cached-only"] : []),
        cache + "/bin/semantic.ts",
        cache + "/bin/quality.ts",
      ]);
    }
  } else {
    await verify();
    if (!["generate", "context", "check", "quality"].includes(action)) {
      throw Error("Expected setup, generate, context, check, or quality");
    }
    if ("typescript" === "typescript") {
      await run("deno", [
        "run",
        ...flags,
        "--cached-only",
        "--allow-env=TSC_*,NODE_INSPECTOR_IPC,VSCODE_INSPECTOR_OPTIONS,NODE_ENV",
        "--allow-read",
        "--allow-write",
        action === "quality" ? "--allow-run=git,deno" : "--allow-run=git",
        ...(action === "quality"
          ? [cache + "/bin/quality.ts", "--language", "typescript"]
          : [cache + "/bin/semantic.ts", action]),
        "--project",
        ".",
        "--config",
        "architecture.config.json",
        ...args,
      ]);
    } else {
      await run("deno", [
        "run",
        "--no-config",
        "--no-lock",
        "--no-npm",
        "--no-remote",
        "--allow-read",
        "--allow-write",
        "--allow-run=git",
        cache + "/bin/architecture.ts",
        action,
        "--project",
        ".",
        "--config",
        "architecture.config.json",
        ...args,
      ]);
    }
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  Deno.exit(1);
}
