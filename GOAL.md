# Goal: first usable Plan release

## Status (fork, 2026-12-27)

The original usable Plan release and its published npm package are Milad's work.
This fork retains its Git-native planning model, CLI, public typed API, MCP stdio adapter,
local multi-project UI and optional search. Its standalone runtime now uses strict
TypeScript on Deno, with Git as the only other tool prerequisite. The public
[roadmap](https://erfan-robot.github.io/plantool/) is read-only and automatically
deployed from the repository. The native `.plan/` backlog records the remaining
release gates; use `deno task plan next` or `deno task plan agent onboard`.

## What changed against the original contract

The original contract was the planning baseline of 2026-10-29 (`docs/product-vision.md`, `docs/architecture-proposal.md`, `docs/roadmap.md`, `docs/open-questions.md`, `docs/research/fp-feature-matrix.md`). These owner decisions replaced parts of it; details are in `docs/implementation-decisions.md`:

- A machine-local project registry (`~/.plan/projects.json`) exists, and `plantool serve` shows every registered project from any directory. The baseline excluded both.
- Optional local semantic search and similarity hints exist. The baseline listed semantic search as post-MVP.
- Agents plan with decisions and options, blueprints, code plans and contracts, and work the plan with `next`, `claim` and `done`.
- Agents can connect through the curated MCP stdio server (`plantool mcp --agent NAME`); it cannot decide for a person.
- A local cache database per project lives under `~/.plan/cache/`, outside the repository.

## Constraints that still hold

- Canonical project state stays in `.plan/`; `plantool init` does not ignore it. The registry and the cache are derived, local data.
- No FP dependency, native executable, hosted service, agent launching or executable extensions.
- IDs are UUIDv7; statuses are `todo`, `in_planning`, `in_progress`, `done` and `cancelled` by default.
- Ticket parent links have arbitrary depth. Parent rollups are derived views; status edits never cascade to children.
- `plantool serve` is foreground, loopback-only and without auth, uses the same validators and storage as the CLI, has Host/Origin/CSRF protections and loads no external assets.

## Remaining release gates

- Stable Deno release: native plan validation, full Deno typecheck/tests and
  clean installation smoke on Linux, Windows and macOS for the exact candidate.
  See [release policy](docs/evolution/CI-POLICY.md).
- No npm publication or change to Milad's published package. The fork manifest
  is private; its legacy name/version identify the existing compatibility surface.
- A coding-model runner or experiment is outside the standalone product.
  Reusable read-only Pages integration for other projects follows the stable release.
