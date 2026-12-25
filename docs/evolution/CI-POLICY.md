# Deno-first CI and canonical data (PLAN-93)

Owner direction, 25 December 2026: keep Git-native `.plan/` JSON as the single source of truth for Plantool. The local CLI, MCP and local web UI operate on those same records. The public web snapshot is generated from a validated committed revision. SQLite is a rebuildable search/index cache, not a second authoritative store; do not commit generated SQLite files or mirror mutable canonical records into them.

## Fast daily integration gate

Every pull request and push to main runs the complete `deno task check` pipeline on Ubuntu with pinned Deno 2.9.10 and Git. No Node/pnpm/npm CLI, package downloads or model downloads. The full native tests and strict TypeScript checks are not weakened. CI cancels only superseded runs for the same ref; a PR must pass on its exact reviewed head. The existing published Node package remains untouched, but this fork's development gate is Deno-first rather than the upstream nine-job Node compatibility matrix.

## Release compatibility gate

Before producing a release, manually run **Deno release compatibility** on the exact candidate revision. Linux, macOS and Windows all run the same comprehensive Deno checks. Version tag pushes reverify the exact release revision. A failing or pending cross-platform release job is not a successful release. Do not publish a release or compiled binary until the appropriate checks pass. The workflow does not itself publish packages or releases.

The eventual portable CLI can be built with Deno's compiler and the static browser view emitted as HTML/JS; add and test those artifacts as separate release tasks after the TypeScript migration. Do not add a second database for code generation.

This decision is prospective. The already-open Pages PR #4 was evaluated under its original full CI and is **not** approved or exempted by changing the default policy for future PRs. Verify that PR's existing required checks before integrating it; do not cancel or bypass them.
