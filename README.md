# Plan (`plantool`)

Plan is a Git-native planning tool for projects and coding agents. It stores goals, tickets and their relationships in a `.plan/` folder in your repository, so project data can be reviewed and shared with Git.


**[Open the live project roadmap →](https://erfan-robot.github.io/plantool/)**

Follow the current tickets, priorities, blockers and shipped progress directly in your browser. The public dashboard is rebuilt automatically from the Git-tracked plan after changes to main. It is read-only; the CLI, MCP and local web UI are the editing interfaces.

This fork is migrating Plantool incrementally toward a dependency-free Deno and TypeScript core. The JSON files in Git remain the single source of truth; SQLite is a derived, rebuildable search cache. See the [evolution roadmap](docs/evolution/ROADMAP.md) and [Deno CI policy](docs/evolution/CI-POLICY.md).

## Install

### Deno-first development (migration in progress)

With Deno 2.9.10 and Git installed, the repository's offline core runs directly from a checkout; no Node, pnpm or npm install is required:

```sh
deno task plan --version
deno task plan next
deno task serve
deno task check
```

The Deno task deliberately prohibits package downloads and uses loopback-only networking for the local server. Run the CLI from another project by invoking the checkout's `bin/plantool.js` with equivalent Deno permissions:

```sh
deno run --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost /path/to/plantool/bin/plantool.js next
```

Real model embeddings remain an optional integration and are not enabled by these dependency-free tasks. Existing Node-based installations are not changed during the incremental migration. See [the evolution roadmap](docs/evolution/ROADMAP.md).

### Public roadmap (GitHub Pages)

The [published roadmap](https://erfan-robot.github.io/plantool/) is a read-only snapshot of the main branch. The local UI and CLI remain editable. Configure this repository under Settings → Pages → Source: GitHub Actions (no custom domain needed). Every relevant push to main rebuilds and publishes the snapshot; pull requests build and test without deploying.

To preview the standalone artifact without any backend:

```sh
deno task pages:check
deno task pages:build
```

Open `dist/plantool-pages/index.html` in a browser. Public data is restricted to ticket keys, titles, status, type, priority, hierarchy and blocker links. Use the labels `private`, `confidential` or `no-public` to omit a ticket and its descendants from the dashboard. Never publish sensitive requirements: the source repository itself is public. Descriptions, comments, assignees, code plans and raw records are not included. The page shows its actual Git revision and build time when produced in CI.

### Existing Node package

Plan's published package requires Node.js 22 or newer. Install the command globally with npm:

```sh
npm install --global @mmilad/plantool
```

Check that it is available:

```sh
plantool --version
```

## Use it in a project

From your project directory, initialize Plan once:

```sh
plantool init --name "My project"
```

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

For all available commands, run `plantool --help`. For an introduction to the planning workflow, run `plantool agent onboard`.

## Acknowledgements

A heartfelt thank you to **[Milad](https://github.com/mmilad)** for creating [the original Plantool](https://github.com/mmilad/plantool) and for the excellent work behind it. The thoughtful Git-native approach is the foundation that makes this fork possible. We build on that work with gratitude and respect.
