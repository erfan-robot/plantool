# Evolution roadmap — proposed backlog seed

Convert these IDs into native Plantool tickets after checking existing records. Each row is a historical milestone seed, not necessarily a single worker task. As of 2026-12-26, the standalone Plantool release and reusable Pages/Mimico rollout are the priority. Runner/model evaluation and hosting experiments (including E07–E08 and E10–E13) are deferred ideas for a separate proof of concept, not release requirements. Split into independently testable changes, identify files/contracts, and attach exact verification commands before marking ready.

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

The original base was JavaScript targeting Node 22+ and declared an optional `@huggingface/transformers` package for semantic search. The current strict TypeScript runtime isolates SQLite and the optional provider; Deno built-in Node compatibility imports do not require a separate Node executable. Prefer Deno built-ins, Web APIs and small typed pure modules; evaluate the available SQLite support under the pinned Deno version before choosing a storage adapter. Keep optional embedding/model integrations outside the offline core and maintain clear capability reporting/fallbacks. Any remaining necessary external dependency needs a documented reason and separate approval; avoid simply reimplementing complex libraries without equivalent tests.

Split E02 into independently verifiable leaves after E01 evidence:
- E02a — pin Deno, introduce reproducible `deno task check` / `deno task test`, test existing CLI/MCP and fixture repositories.
- E02b — convert planning schemas, domain types, storage and dependency graph incrementally to TS; validate existing records and preserve round-trip compatibility.
- E02c — migrate CLI, MCP, local HTTP/UI and subprocess boundaries to Deno APIs where appropriate; preserve command/protocol compatibility and define narrow permissions.
- E02d — isolate optional semantic/embedding/model adapters; demonstrate local keyword search and core functionality offline with no third-party packages installed.
- E02e — audit the full import graph, migrate remaining first-party JavaScript and tests to TypeScript, verify browser JavaScript emission if needed, and document migration/rollback. The CLI, local UI, validation, planning and MCP must work from a clean checkout via Deno with Git present, no Node/pnpm/npm CLI, and no mandatory package downloads.

The runtime, test and benchmark TypeScript migration is complete. Former JavaScript compatibility launchers/reexports have been removed; Deno-provided standard-library compatibility APIs remain where tested. Verify the exact candidate on all three supported platforms before accepting the stable release. Only move the stable worker to the new version after the parity and release gates succeed. Until then keep existing pinned Plantool installations working.

Prioritize a working vertical slice over infrastructure breadth. E03 and E05 can progress alongside migration. E09 is optional for the first runner. Do not introduce distributed infrastructure until single-worker execution is reliable.

Evaluation: fixed task corpus, same tools and budgets, repeated runs, independent tests and held-out tasks. Compare small/large models with Issues versus Plantool and, on supported tasks, native versus Lira. Record success, regressions, input/output tokens, total cost including retries/review, elapsed time, human interventions and escalation rate. Publish aggregate safe metrics. Set numerical promotion thresholds after baseline, with owner approval; never invent measured results.

## Deferred separate proof-of-concept design (former PLAN-102–108)

Owner decision, 2026-12-26: finish standalone Plantool (PLAN-82), then migrate Mimico and publish its own roadmap (PLAN-110 reusable export prerequisite). Plantool does not require an LLM. A small local coding model with independent PR review may be evaluated later as a separate proof of concept. PLAN-102–108 are cancelled in Plantool scope, not completed; the original ticket designs and acceptance criteria remain as reference for that future project. No model selection, credentials, implementation, repository creation, or experiment is authorized now. The historical design below is preserved for reference.

| Ticket | Milestone |
|---|---|
| PLAN-103 | Freeze five small test tasks, acceptance contracts, independent tests, budgets and evaluation metrics. |
| PLAN-104 | Minimal Deno runner with replaceable local-model adapter, mock first, narrow worktree/command scope. |
| PLAN-105 | Publish an in-scope candidate PR with exact head and evidence using a restricted writer identity. |
| PLAN-106 | Independent reviewer examines ticket, diff and tests, returns concrete change requests or approval. |
| PLAN-107 | Feed review findings back to the author; verify the new head, rerun checks, and use a separate merge gate. |
| PLAN-108 | Run the actual pilot on approved hardware, report measured results, decide whether to expand. |

**Candidate state machine:** ready → claimed → sandboxed implementation → local Deno verification → candidate PR → independent review → either changes requested → revised candidate and fresh verification/review, approved + exact-head CI successful → eligible for a separately authorized merge, or failed/budget exhausted → escalated. A merge updates the native ticket outcome with exact commit, verification evidence and any remaining work. An open PR alone does not mean a ticket is done.

Use the same canonical Plantool `next` and bounded `context` rather than exposing the entire repository or letting the model guess the next task. The author cannot directly push main, merge, approve itself, access credentials, change the CI/review policy, or extend its own budget. Keep any credentials outside the model context, local source and Git-tracked plan. Start with one task and at most two review/revision rounds; retry only within the assigned scope. The reviewer must examine the actual candidate, not rely on the author's claimed success. Formal GitHub approval requires an independent identity; if one is unavailable, use review comments and explicit owner approval, never self-approval. Require independent checks on the exact candidate SHA after each revision and stop on untrusted or out-of-scope instructions. Model and reviewer roles can use different strengths; use local inference for authoring and reserve stronger review for difficult findings, without assuming paid APIs.

Use a disposable test repository, not production. Record model/runtime/hardware, exact revisions, task acceptance, tests, regressions, review requests, attempts, elapsed time, token use, local resource use, paid API spend, escalation and human intervention. Compare to a fixed baseline; publish only real measured aggregate results. No model selection, credentials, actual external setup or automatic real merges are implied by this historical design. For that eventual separate PoC, the three heads of [Mimico RAG-91 PR #3](https://github.com/erfan-robot/mimico_active_ragdoll/pull/3) provide an unscored review-gate rehearsal: the initial green head and the intermediate head both contained unresolved regressions, and only the corrected head with fresh independent review, exact-head CI and separate merge authorization may qualify. This was not a local-model result.
