// Git is the only external executable. NUL-delimited output keeps spaces,
// quotes, newlines and literal arrows in paths intact.
import { execFileSync } from "node:child_process";

export function parseGitStatus(output: string): string[] {
  const entries = output.split("\0");
  const paths: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    const state = entry.slice(0, 2);
    paths.push(entry.slice(3));
    // With -z, the destination comes first, then the source or copied path.
    if (state.includes("R") || state.includes("C")) i++;
  }
  return [...new Set(paths)];
}

export function gitFiles(cwd: string, commit?: string): string[] {
  try {
    const run = (args: string[]) =>
      execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    if (commit) {
      // The reference is untrusted input. Resolve it as a commit first,
      // never as an option or a pathspec passed to git show.
      const hash = run([
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${commit}^{commit}`,
      ]).trim();
      if (!/^[0-9a-f]{40,64}$/.test(hash)) return [];
      return run(["show", "--name-only", "--format=", "-z", hash, "--"]).split(
        "\0",
      ).filter(Boolean);
    }
    return parseGitStatus(run(["status", "--porcelain=v1", "-z"]));
  } catch {
    // Preserve legacy behavior for missing Git, non-Git directories or bad refs.
    return [];
  }
}
