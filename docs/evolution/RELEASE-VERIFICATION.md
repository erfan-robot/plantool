# Verified standalone Deno release

The approved standalone Plantool runtime is pinned to Git revision
`e64098198b4aa0916943d7505553129274f33ec8`
([source](https://github.com/erfan-robot/plantool/tree/e64098198b4aa0916943d7505553129274f33ec8)),
tree `4a2e374dba057d5d9684a2cc49cff60c87d3d020`, Deno 2.9.10 and Git.
This is the tested runtime revision, not the later plan-only acceptance commit.
No npm publication or release tag is needed.

[Release compatibility run 52036446475](https://github.com/erfan-robot/plantool/actions/runs/52036446475)
completed successfully on the exact candidate (verified December 27, 2026).
All three environments ran the isolated cold-cache version/init/next/MCP/HTTP/UI
installation smoke, strict typecheck, 305 core tests and 4 Pages tests with no
failures. One external real-model opt-in test was deliberately ignored on each.

| Platform | Verified job | Result |
|---|---|---|
| macOS | 160919378209 | smoke + 309 tests green |
| Windows | 160919379498 | smoke + 309 tests green |
| Ubuntu | 160919380060 | smoke + 309 tests green |

Prior candidate run 52035762507 found two fixture portability issues. Native
process shutdown before temp-directory cleanup and canonical temp-root
resolution fixed them (PLAN-204); no tests removed. Retries of the corrected
candidate previously had macOS runner queue cancellations, not test pass
evidence. The final successful job supersedes those incomplete attempts.

## Compared with Milad's original

Verified public upstream revision and fork's common ancestor:
[`a6bd5a7c725ff59e326faadb10dc6c69080b7303`](https://github.com/mmilad/plantool/tree/a6bd5a7c725ff59e326faadb10dc6c69080b7303)
(version 0.1.3). The original already provided Git-native planning, CLI,
typed public declarations, local multi-project UI, MCP, a workflow with
claims and completion, design contracts, and optional SQLite/semantic search.
Those are retained upstream foundations, not inventions of this fork.

The fork migrates actual first-party runtime modules to strict TypeScript,
keeps Deno built-ins and Git as its only mandatory platform prerequisites
(no mandatory npm/JSR or remote downloads), and adds a scoped public Pages
roadmap with canonical Next, redacted dependency reasons and milestones.
It strengthens optimistic revisions, worktree-shared claims, interrupted
decision recovery, bounded agent packets, typed CLI/HTTP/MCP validation
and optional derived-cache recovery. The normal CI is one pinned Deno Linux
job; the opt-in release gate checks all three platforms. Installation uses
a pinned Git checkout, cold-cache smoke and documented rollback.

Upstream's already-published Node/npm package remains preferable for existing
Node package consumers and its historical real-model embedding integration.
The fork's optional provider is isolated and tested with deterministic hash and
injected adapters; the actual optional external model was deliberately not
downloaded or tested for this release. Neither fork tests nor local timing
prove autonomous coding-model quality, lower model cost, or distributed
transaction semantics. A local-model software factory is a separate PoC.

## Follow-on

The project-check declaration PR is a separate additive change held until
this release acceptance. Reusable Pages setup (PLAN-110) and requested
Mimico rollout use the verified runtime. The acceptance commit itself changes
only plan metadata and this note; pinned e640981 remains the tested runtime.
