# Plan (`plantool`)

[Roadmap](https://erfan-robot.github.io/plantool/) · [Live architecture](https://erfan-robot.github.io/plantool/architecture/architecture.html) · [Code quality / Codequalität](https://erfan-robot.github.io/plantool/quality/quality.html)

Plan is a Git-native planning tool for projects and coding agents. It stores goals, tickets and their relationships in a `.plan/` folder in your repository, so project data can be reviewed and shared with Git.


Follow the current tickets, priorities, blockers and shipped progress directly in your browser. The public dashboard is rebuilt automatically from the Git-tracked plan after changes to main. It is read-only; the CLI, MCP and local web UI are the editing interfaces.

This fork uses a strict TypeScript and Deno core without mandatory external runtime packages. The JSON files in Git remain the single source of truth; SQLite is a derived, rebuildable search cache. See the [evolution roadmap](docs/evolution/ROADMAP.md) and [Deno CI policy](docs/evolution/CI-POLICY.md).

## Install

### Deno (recommended)

With Deno 2.9.10 and Git installed, clone this fork and run its offline core directly. No Node.js installation, npm, pnpm or package downloads are required:

```sh
git clone https://github.com/erfan-robot/plantool.git
cd plantool
```

```sh
deno task plan --version
deno task plan next
deno task serve
deno task check
```

The Deno task deliberately prohibits package downloads and uses loopback-only networking for the local server. Run the CLI from another project by invoking the checkout's `bin/plantool.ts` with equivalent Deno permissions:

```sh
deno run --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost "/path/to/plantool/bin/plantool.ts" next
```

Real model embeddings remain an optional integration and are not enabled by these dependency-free tasks. The canonical CLI entry is `bin/plantool.ts`; the public library entry is `src/index.ts`. All tracked runtime, test and benchmark code is TypeScript. Deno supplies the remaining `node:` standard-library compatibility imports without installing Node or npm packages. The CLI, HTTP server, browser views and optional semantic ranking now use the strict TypeScript graph; release validation is ongoing. See [the evolution roadmap](docs/evolution/ROADMAP.md).

### Optional global Deno command

Install from a local checkout of a verified commit; use an absolute path so the
same command can be run from any project. No Node or npm installation is needed:

```sh
deno install --global --name plantool --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost "/absolute/path/to/plantool/bin/plantool.ts"
plantool --version
```

Deno prints the installation directory to add to PATH if needed. The command
references the checked-out TypeScript source: updating that checkout updates
the shared local CLI once. For CI, pin a tested Git revision per project instead
of following a mutable branch, and update that pin deliberately.

### Pin, verify, upgrade and roll back

For a repeatable installation, clone once and check out an exact tested revision or
release tag rather than following a mutable branch. Until a stable release is
announced, treat individual revisions as candidates.

```sh
git clone https://github.com/erfan-robot/plantool.git
cd plantool
git checkout --detach <verified-commit-or-release-tag>
git rev-parse HEAD
deno task smoke:install
```

Replace the placeholder with the revision you intend to use. The smoke command
creates a disposable external Git project, a cold Deno cache and isolated
registry; exercises version, init, ready tickets, MCP and the loopback browser
server; then removes the fixture. The release matrix runs it on Linux, macOS
and Windows. It needs Git and Deno 2.9.10 only; optional real-model embeddings
are not part of this offline setup.

For upgrades, note the previous commit using `git rev-parse HEAD`, fetch
(`git fetch --tags origin`), check out the new verified commit with the same
detached command and rerun the smoke. Keep project `.plan/` changes committed
before upgrading; rollback by checking out the previous recorded commit and
rerunning the smoke. The runtime checkout is separate from your actual project:
upgrading the tool does not rewrite project records. If a future version
requires data migration, follow its release instructions and preserve the
pre-migration project commit. The optional SQLite index is disposable;
canonical data remains Git-tracked JSON.

### Public roadmap (GitHub Pages)

The [published roadmap](https://erfan-robot.github.io/plantool/) is a read-only snapshot of the main branch. The local UI and CLI remain editable. Configure this repository under Settings → Pages → Source: GitHub Actions (no custom domain needed). Every relevant push to main rebuilds and publishes the snapshot; pull requests build and test without deploying.

To preview the standalone artifact without any backend:

```sh
deno task pages:check
deno task pages:build
```

Open `dist/plantool-pages/index.html` in a browser. Public data is restricted to ticket keys, titles, status, type, priority, hierarchy, safe readiness categories, blocker links and completion dates (legacy estimates labeled). Use the labels `private`, `confidential` or `no-public` to omit a ticket and its descendants from the dashboard. Never publish sensitive requirements: the source repository itself is public. Descriptions, comments, assignees, code plans and raw records are not included. The page shows its actual Git revision and build time when produced in CI.

## Use it in a project

From your own project directory, initialize Plan once using the Deno entry point from your Plantool checkout (replace the path with its absolute location):

```sh
deno run --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost "/path/to/plantool/bin/plantool.ts" init --name "My project"
```

For convenience, define a shell function once per session so that the examples below work verbatim. Replace the path with your checkout's absolute path.

PowerShell (Windows):

```powershell
function plantool {
  deno run --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost "C:/path/to/plantool/bin/plantool.ts" @args
}
```

Bash or Zsh (Linux/macOS):

```sh
plantool() {
  deno run --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost "/path/to/plantool/bin/plantool.ts" "$@"
}
```

For commands run inside the Plantool checkout itself, use `deno task plan` instead. Neither requires installing the legacy npm command.

This creates `.plan/` with the project's planning data. Commit that folder to Git to share the plan with your team.

Create and view tickets. New feature tickets start in `in_planning`; move one to `todo` when its behavior, scope and acceptance criteria are ready for implementation:

```sh
plantool ticket create --title "Build the first feature"
plantool ticket create --kind feature --title "Add sign-in"
plantool ticket update MY-2 --status todo
plantool ticket list
plantool tree
```

Plan can also help an agent choose and complete work:

```sh
plantool next
plantool claim MY-1 --agent my-agent
plantool done MY-1 --note "Implemented the feature" --verified "Checks passed"
```

Replace `MY-1` with the ticket key shown by `plantool ticket list` or `plantool tree`.
`plantool next` lists ready `todo` tickets and never returns features still in planning. Review those with `plantool ticket list --status in_planning`. For an existing project created before `in_planning` was added, run `plantool status add in_planning` once; existing tickets keep their current statuses.

Start the local web interface with:

```sh
plantool serve
```

From this repository checkout, using Deno, the equivalent shortcut is `deno task serve`.

In the ticket view, search by title, ticket key or UUID to find parents and child tickets. Ticket fields save when you change a selection or leave an edited field. Add a reusable checklist as a `checklist:<name>` label; its checks appear on the ticket, where each can be ticked directly. Add ticket-specific checks under **Individual checks**.

For all available commands, run `plantool --help`. For an introduction to the planning workflow, run `plantool agent onboard` (read-only, even before creating a project). For Deno command and MCP configuration examples, use `plantool guide setup` or MCP `plantool_guide` with topic `setup`.

### Project verification commands

Optionally add the following to your project's existing `.plan/config.json`:

```json
"checks": {
  "quick": "deno task test:changed",
  "full": "deno task check"
}
```

These are inert, project-specific instructions displayed in `plantool context`,
MCP/HTTP context and the local ticket context panel. Use commands appropriate to
your project (Godot or other frameworks work just as well). Review new or changed
commands from Git before execution; do not store secrets in the plan. Plantool
does not run them, and a declaration is not evidence that a check passed.
The public Pages exporter never includes them. The optional fields accept one
nonempty line up to 512 characters each. Existing projects need no configuration
change.

This fork's quick task uses Deno's native `--changed=origin/main` selection with
the existing isolated test environment; the full task remains the required CI
gate. Test selection cannot prove absence of regressions in unselected tests.

### Bounded serial work batches (experimental)

```sh
plantool next batch --limit 12 --budget 24000 --format json
plantool next batch --exclude MY-1,MY-2 --budget 12000 --format json
```

The existing `next` ranking and readiness rules remain authoritative.
`next batch` preserves their order, groups consecutive ready tickets by
shared ancestors, declared file/reference strings or code-plan components,
and deduplicates identical planning records within each batch. These are
**serial** work bundles, not an assurance of conflict-free parallel writes.
The limit counts candidates after exclusions; `remainingReady` reports
ready candidates beyond that bound. `--exclude` accepts external
reservations by ticket ID or key (for example, open PRs); exclusions are
explicit and never persisted. Unmatched exclusions are reported.

The budget limits the UTF-8 bytes of each standalone pretty-printed JSON
batch, not the complete result envelope or a model's token count. Oversized
or already-truncated contexts are deferred rather than silently trimmed.
The JSON result contains `batches`, `batchBytes`, `excluded`, `deferred` and
the remaining candidate count. The library exports `nextBatch(project,
options)`, `unpackBatch(packet)` and `batchBytes(packet)`; unpacking restores
the same context records and acceptance criteria.

This is read-only, not an atomic claim: refresh readiness and external PR
reservations before taking work and use the normal `claim`/verification
workflow. The ready queue is rechecked before returning. Blocked successors
are never promoted speculatively. Language-specific code indexing,
content-addressed source caches and optional model suggestions belong in
independent adapters, not Plantool.

### Bounded agent context

`plantool context PLAN-1 --budget 24000 --format json` returns the ticket and related planning records. The budget limits UTF-8 bytes of the pretty-printed JSON packet (not the transport envelope). The default is 24,000 bytes. Omission counters identify removed content; only the first 20 descendants are eligible. If essential metadata cannot fit even after trimming optional sections and text, the command returns a validation error with a suggested larger budget instead of returning oversized JSON. No tracked records are modified by context reads.

## Interrupted decisions

If `plantool validate` reports a pending decision transition, stop affected work and inspect the Git changes. Follow the [decision recovery guide](docs/evolution/DECISION-RECOVERY.md); the tool deliberately does not silently roll back concurrent edits.

## Legacy upstream package

Milad's original published `@mmilad/plantool` npm package targets Node.js 22 or newer. It is not required for this fork's Deno workflow. Use a pinned Git checkout and Deno as described above; the fork manifest is private to prevent accidental npm publication under Milad’s package name. The manifest retains historical package identity and the optional model-provider declaration, not a required npm runtime. A stable Deno release still requires the exact-candidate three-platform gate.

## Acknowledgements

A heartfelt thank you to **[Milad](https://github.com/mmilad)** for creating [the original Plantool](https://github.com/mmilad/plantool) and for the excellent work behind it. The thoughtful Git-native approach is the foundation that makes this fork possible. We build on that work with gratitude and respect.

### Optional deterministic architecture and ticket context

```sh
deno task architecture:setup
deno task architecture:generate
deno task architecture:quality
deno task architecture:context --seed src/next-ranking.ts --budget 64000
```

Open `dist/architecture/architecture.html` and `dist/quality/quality.html`. The external architecture generator
is pinned to `c2f3d2acd130a4a7b414bc1bf42797747aac6d06`, checked before running, and installed locally
without recursive submodules; its compiler is cached by Deno. Runtime and
ordinary tests remain unchanged. Graphs are scoped to committed TypeScript
sources; nonliteral calls, external APIs and import-map aliases can remain
unresolved. Context includes actual source and must stay local. Generated
artifacts are ignored; no private data is published by this local command.

The public roadmap links to the current scoped architecture and advisory code quality report. Both reports use the same committed revision. Quality findings are review candidates, not errors or a score; they do not block tests or PRs. Coverage limitations are displayed. Only the allowlisted generated metadata and diagrams are published, not raw context packets or private verification commands. Existing local generator caches at another pin must be recreated explicitly.
