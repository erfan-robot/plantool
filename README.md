# Plan (`plantool`)

Plan is a Git-native planning tool for projects and coding agents. It stores goals, tickets and their relationships in a `.plan/` folder in your repository, so project data can be reviewed and shared with Git.


**[Open the live project roadmap →](https://erfan-robot.github.io/plantool/)**

Follow the current tickets, priorities, blockers and shipped progress directly in your browser. The public dashboard is rebuilt automatically from the Git-tracked plan after changes to main. It is read-only; the CLI, MCP and local web UI are the editing interfaces.

This fork is migrating Plantool incrementally toward a dependency-free Deno and TypeScript core. The JSON files in Git remain the single source of truth; SQLite is a derived, rebuildable search cache. See the [evolution roadmap](docs/evolution/ROADMAP.md) and [Deno CI policy](docs/evolution/CI-POLICY.md).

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

Real model embeddings remain an optional integration and are not enabled by these dependency-free tasks. The canonical CLI entry and command groups are strict TypeScript; the old `bin/plantool.js` remains a Deno-backed compatibility launcher. The remaining HTTP/UI and release migration is in progress. See [the evolution roadmap](docs/evolution/ROADMAP.md).

### Public roadmap (GitHub Pages)

The [published roadmap](https://erfan-robot.github.io/plantool/) is a read-only snapshot of the main branch. The local UI and CLI remain editable. Configure this repository under Settings → Pages → Source: GitHub Actions (no custom domain needed). Every relevant push to main rebuilds and publishes the snapshot; pull requests build and test without deploying.

To preview the standalone artifact without any backend:

```sh
deno task pages:check
deno task pages:build
```

Open `dist/plantool-pages/index.html` in a browser. Public data is restricted to ticket keys, titles, status, type, priority, hierarchy and blocker links. Use the labels `private`, `confidential` or `no-public` to omit a ticket and its descendants from the dashboard. Never publish sensitive requirements: the source repository itself is public. Descriptions, comments, assignees, code plans and raw records are not included. The page shows its actual Git revision and build time when produced in CI.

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

### Bounded agent context

`plantool context PLAN-1 --budget 24000 --format json` returns the ticket and related planning records. The budget limits UTF-8 bytes of the pretty-printed JSON packet (not the transport envelope). The default is 24,000 bytes. Omission counters identify removed content; only the first 20 descendants are eligible. If essential metadata cannot fit even after trimming optional sections and text, the command returns a validation error with a suggested larger budget instead of returning oversized JSON. No tracked records are modified by context reads.

## Legacy upstream package

Milad's original published `@mmilad/plantool` npm package targets Node.js 22 or newer. It is not required for this fork's Deno workflow. A native Deno distribution is planned as the migration progresses.

## Acknowledgements

A heartfelt thank you to **[Milad](https://github.com/mmilad)** for creating [the original Plantool](https://github.com/mmilad/plantool) and for the excellent work behind it. The thoughtful Git-native approach is the foundation that makes this fork possible. We build on that work with gratitude and respect.
