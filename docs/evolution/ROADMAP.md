# Evolution roadmap — proposed backlog seed

Convert these IDs into native Plantool tickets after checking existing records. Each row is a milestone seed, not necessarily a single worker task. Split into independently testable changes, identify files/contracts, and attach exact verification commands before marking ready.

| ID | Depends on | Work | Acceptance gate |
|---|---|---|---|
| E00 | — | Inventory current implementation and existing plan; baseline tests and agent evaluation | Record commit, commands, results, existing tickets and gaps |
| E01 | E00 | Deno and dependency inventory; compatibility spike | CLI, MCP, SQLite/search compatibility matrix, inventory of required/optional imports, offline baseline and rollback plan |
| E02 | E01 | Incremental strict TypeScript and Deno-native migration toward dependency-free core | Baseline behavior and data compatibility pass; core typecheck, offline test and CLI/MCP smoke; no mandatory external runtime packages |
| E03 | E00 | Static dashboard exporter | Fixture renders roadmap, dependencies, decisions; deterministic safe export |
| E04 | E02,E03 | GitHub Pages workflow | Main deployment displays correct SHA; private fields excluded; failed build does not publish |
| E05 | E00 | Context packets and strict readiness option | Bounded context with provenance, contracts, file scope and acceptance; blocked tasks not selected |
| E06 | E05 | Verification evidence and CI plan validation | Evidence tied to tested commit; failed/missing checks cannot claim success |
| E07 | E02,E06 | Minimal local runner | One approved task -> isolated worktree -> checks -> PR; idle, restart, timeout and retry tested |
| E08 | E07 | Provider adapters and routing | Two interchangeable model/agent adapters; mocked budget and escalation tests |
| E09 | E05,E06 | Lira compatibility spike and optional adapter | Pinned compiler; pure function TS/Python parity; unsupported input fails safely; native fallback |
| E10 | E08,E09 | Comparative evaluation | Same tasks across model sizes, planning variants and IR/native paths; report cost and correctness |
| E11 | E07,E08 | Remote intake and VPS service | Authorized requirement deduplication, restart recovery, kill switch, no idle model spend |
| E12 | E11 | Distributed claims and multi-project coordination | Atomic leases/fencing prevent duplicate accepted work across hosts; project isolation |
| E13 | E10,E12 | Controlled improvement loop | Failure taxonomy creates proposals; protected evaluation, version promotion and rollback |
| E14 | E05 | Code impact analysis, onboarding, optional Issues sync | Provenance, explicit sync ownership, no duplicate records; cache hygiene |

## E02 target: Deno + TypeScript, dependency-free core

The target for Plantool itself is a Deno-first, strict TypeScript implementation with no mandatory npm, JSR, CDN or other third-party runtime packages. Deno and Git are explicit platform/tool prerequisites, not bundled dependencies. The target does not impose a language or runtime on the projects Plantool manages. Preserve existing .plan records, public CLI/MCP contracts, exit codes and behavior; do not remove functionality simply to make the dependency count zero.

The current base is JavaScript targeting Node 22+ and declares an optional `@huggingface/transformers` package for semantic search. Start by measuring precisely which features depend on Node compatibility, SQLite, the optional package and subprocesses. Prefer Deno built-ins, Web APIs and small typed pure modules; evaluate the available SQLite support under the pinned Deno version before choosing a storage adapter. Keep optional embedding/model integrations outside the offline core and maintain clear capability reporting/fallbacks. Any remaining necessary external dependency needs a documented reason and separate approval; avoid simply reimplementing complex libraries without equivalent tests.

Split E02 into independently verifiable leaves after E01 evidence:
- E02a — pin Deno, introduce reproducible `deno task check` / `deno task test`, test existing CLI/MCP and fixture repositories.
- E02b — convert planning schemas, domain types, storage and dependency graph incrementally to TS; validate existing records and preserve round-trip compatibility.
- E02c — migrate CLI, MCP, local HTTP/UI and subprocess boundaries to Deno APIs where appropriate; preserve command/protocol compatibility and define narrow permissions.
- E02d — isolate optional semantic/embedding/model adapters; demonstrate local keyword search and core functionality offline with no third-party packages installed.
- E02e — audit the full import graph, migrate remaining first-party JavaScript and tests to TypeScript, verify browser JavaScript emission if needed, and document migration/rollback. The CLI, local UI, validation, planning and MCP must work from a clean checkout via Deno with Git present, no Node/pnpm/npm CLI, and no mandatory package downloads.

Only move the stable worker to the new version after the parity and release gates succeed. Until then keep existing pinned Plantool installations working.

Prioritize a working vertical slice over infrastructure breadth. E03 and E05 can progress alongside migration. E09 is optional for the first runner. Do not introduce distributed infrastructure until single-worker execution is reliable.

Evaluation: fixed task corpus, same tools and budgets, repeated runs, independent tests and held-out tasks. Compare small/large models with Issues versus Plantool and, on supported tasks, native versus Lira. Record success, regressions, input/output tokens, total cost including retries/review, elapsed time, human interventions and escalation rate. Publish aggregate safe metrics. Set numerical promotion thresholds after baseline, with owner approval; never invent measured results.
