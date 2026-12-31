// Exercise the installed entry from a fresh, unrelated Git project and cold Deno
// cache. No Node CLI, npm, remote imports, model downloads or existing registry.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { versionText } from "../src/runtime-metadata.ts";
const root = await Deno.makeTempDir({ prefix: "plantool smoke " });
const cwd = path.join(root, "external project");
const entry = fileURLToPath(new URL("../bin/plantool.ts", import.meta.url));
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const env = {
  DENO_DIR: path.join(root, "cold deno cache"),
  PLANTOOL_HOME: path.join(root, "isolated registry"),
  PLANTOOL_NO_REGISTER: "",
  PLANTOOL_OFFLINE: "1",
  PLANTOOL_EMBEDDER: "",
  PLANTOOL_SIMILAR: "",
  DENO_NO_UPDATE_CHECK: "1",
};
const args = [
  "run",
  "--no-config",
  "--no-lock",
  "--no-npm",
  "--no-remote",
  "--allow-read",
  "--allow-write",
  "--no-prompt",
  "--allow-env=PLANTOOL_AGENT,PLANTOOL_HOME,PLANTOOL_NO_REGISTER,PLANTOOL_SHARED_CLAIMS,PLANTOOL_SIMILAR,PLANTOOL_EMBEDDER,PLANTOOL_EMBED_MODEL,PLANTOOL_OFFLINE,HOME,USERPROFILE,HOMEDRIVE,HOMEPATH,TMPDIR,TEMP,TMP",
  "--allow-sys=homedir,uid,gid",
  "--allow-run=git",
  "--allow-net=127.0.0.1,localhost",
  entry,
];
function ensure(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(detail);
}
async function run(command: string[], input?: string): Promise<string> {
  const child = new Deno.Command(Deno.execPath(), {
    args: [...args, ...command],
    cwd,
    env,
    stdin: input === undefined ? "null" : "piped",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(30_000),
  }).spawn();
  if (input !== undefined) {
    const writer = child.stdin.getWriter();
    await writer.write(encoder.encode(input));
    await writer.close();
  }
  const result = await child.output();
  ensure(
    result.success,
    command.join(" ") + ": " + decoder.decode(result.stderr),
  );
  return decoder.decode(result.stdout).trim();
}
try {
  await Deno.mkdir(cwd);
  const git = await new Deno.Command("git", {
    cwd,
    args: ["init", "--quiet"],
    stdout: "piped",
    stderr: "piped",
  }).output();
  ensure(git.success, decoder.decode(git.stderr));
  ensure(
    await run(["--version"]) === versionText(),
    "Wrong installed CLI version",
  );
  // Install into a disposable root outside the real user's PATH. Test the
  // actual platform launcher, including the space in the installation path.
  const installRoot = path.join(root, "global install");
  const installation = await new Deno.Command(Deno.execPath(), {
    args: ["install", "--global", "--root", installRoot, "--name", "plantool",
      ...args.slice(1)],
    cwd,
    env,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(30_000),
  }).output();
  ensure(installation.success, decoder.decode(installation.stderr));
  const windows = Deno.build.os === "windows";
  const launcher = path.join(installRoot, "bin", windows ? "plantool.cmd" : "plantool");
  const launch = await new Deno.Command(windows ? "cmd.exe" : "sh", {
    args: windows ? ["/d", "/s", "/c", `""${launcher}" --version"`] : [launcher, "--version"],
    ...(windows ? { windowsRawArguments: true } : {}),
    cwd,
    env,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(30_000),
  }).output();
  ensure(launch.success, "Installed launcher: " + decoder.decode(launch.stderr));
  ensure(decoder.decode(launch.stdout).trim() === versionText(), "Wrong global launcher version");
  await run(["init", "--name", "Fresh project", "--key", "SMOKE"]);
  await run([
    "ticket",
    "create",
    "--title",
    "Fresh smoke ticket",
    "--kind",
    "task",
  ]);
  const next = JSON.parse(await run(["next", "--format", "json"]));
  ensure(
    Array.isArray(next) && next[0]?.key === "SMOKE-1",
    "Ready ticket not returned",
  );
  const mcp = await run(
    ["mcp", "--agent", "smoke"],
    [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
    ].join("\n") + "\n",
  );
  const replies = mcp.split("\n").map((line) => JSON.parse(line));
  ensure(
    replies[0]?.result?.serverInfo?.name === "plantool" && replies[1]?.id === 2,
    "MCP handshake/ping failed",
  );
  const server = new Deno.Command(Deno.execPath(), {
    args: [...args, "serve", "--port", "0"],
    cwd,
    env,
    stdin: "null",
    stdout: "piped",
    stderr: "inherit",
    signal: AbortSignal.timeout(30_000),
  }).spawn();
  const reader = server.stdout.getReader();
  try {
    let output = "";
    let url: string | undefined;
    while (!url) {
      const { value, done } = await reader.read();
      ensure(!done, "Server exited before binding: " + output);
      output += decoder.decode(value, { stream: true });
      url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    }
    const version = await fetch(url + "/api/version", {
      signal: AbortSignal.timeout(5000),
    });
    ensure(version.ok, "HTTP version endpoint failed");
    await version.json();
    const page = await fetch(url, { signal: AbortSignal.timeout(5000) });
    ensure(
      page.ok && (await page.text()).includes("plantool"),
      "Local UI failed",
    );
  } finally {
    try {
      server.kill("SIGKILL");
    } catch { /* already stopped */ }
    await server.status;
    await reader.cancel();
  }
  ensure(
    (await Deno.stat(path.join(cwd, ".plan"))).isDirectory,
    "No canonical plan",
  );
  console.log(
    "Fresh Deno-only install smoke passed: global launcher, version, init, next, MCP, HTTP/UI.",
  );
} finally {
  await Deno.remove(root, { recursive: true });
}
