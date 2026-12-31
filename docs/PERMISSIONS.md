# CLI permissions and agent roles

Choose the smallest role for your task. These are Deno runtime permissions
and a CLI command allowlist, not an operating-system sandbox or a claim that
untrusted code can safely run. Use a verified Plantool checkout and trusted
project contents.

## Local read and local edit

Run from the **exact selected project root**, not a nested directory. No
ancestor lookup, automatic registration, shared claims, semantic indexing,
Git subprocess or server is available in these roles. Read-only inspection
includes ticket list/show, status list, goal/plan/decision list/show, tree,
timeline, graph, context and validation. Local edit additionally allows init,
selected record creates/updates/moves, status addition, comments and relations.
It edits records, not cross-worktree ownership. Use trusted workflow commands
for next/claim/done/release.

For this Plantool checkout itself:

```sh
deno task plan:read ticket list --format json
```

For another project, set ENTRY to the absolute path of the verified
Plantool entry point. The following POSIX shell examples use quoted variables;
on Windows use the equivalent absolute paths and PowerShell variables. First
display the exact root, metadata and existing checkout lock directory.
This calculation does not create records, grant permissions or run children.

```sh
cd /absolute/selected/project
ENTRY=/absolute/plantool/bin/plantool.ts
deno run --no-config --no-lock --no-npm --no-remote --no-prompt --allow-read=. --allow-env=TMPDIR,TMP,TEMP --deny-write --deny-run --deny-net --deny-ffi "$ENTRY" --local-scope
```

Review the returned paths. Set PROJECT to the returned physical root, META to
the returned package metadata path and LOCK to the returned lock directory.
Keep the normal system temporary directory (do not change it to bypass the
existing lock namespace). Use the physical project directory as cwd.
Deno uses comma-separated permission lists; check the actual flag syntax if
your paths contain commas rather than granting wider access.

```sh
deno run --no-config --no-lock --no-npm --no-remote --no-prompt "--allow-read=$PROJECT,$META" --allow-sys=uid,gid --deny-write --deny-env --deny-run --deny-net --deny-ffi "$ENTRY" --local-read ticket list --format json

deno run --no-config --no-lock --no-npm --no-remote --no-prompt "--allow-read=$PROJECT,$META,$LOCK" "--allow-write=$PROJECT/.plan,$LOCK" --allow-env=PLANTOOL_AGENT,TMPDIR,TMP,TEMP --allow-sys=uid,gid --deny-run --deny-net --deny-ffi "$ENTRY" --local-edit ticket create --title "Example ticket"
```

The local edit role uses the existing checkout lock directory; it cannot
write project source files. Local roles skip optional semantic suggestions;
ordinary keyword-based hints remain. The read-only role denies all writes,
environment reads and subprocess/network/FFI operations. Edit permits only
selected environment names and the two write directories in this example.
Both reject unrestricted grants and require the relevant denied permission
categories; Deno's permission query does not enumerate every additional scoped
grant. The actual caller flags determine the boundary. Do not invoke these
roles via the broad installed launcher.

## Trusted compatibility mode

`deno task plan`, `deno task serve`, the executable shebang and the documented
global install remain trusted developer entrypoints. They intentionally retain
unrestricted filesystem read/write for project discovery, the global registry,
shared claims, optional local cache and multiple registered projects. They now
use restricted environment permissions, named system information permissions
(homedir, uid, gid), and no permission prompts. Tasks and global installation specify exact variable names; the direct executable shebang uses the Plantool-specific `PLANTOOL_*` prefix and named home/temp variables to fit Unix shebang length limits. Prefer the documented task or installed launcher. Existing loopback network and
Git execution grants remain. Git subprocesses run with OS privileges and are
not confined by Deno's JavaScript permission model. Do not use this mode for
untrusted agents/code. The test/benchmark tooling is also trusted development
tooling, not a deployment permission profile.

The optional embedding integration is separate, not enabled by these offline
examples. No permission failure automatically retries with broader grants.

See [Deno security](https://docs.deno.com/runtime/fundamentals/security/)
and [Deno permission reference](https://docs.deno.com/runtime/reference/permissions/).
