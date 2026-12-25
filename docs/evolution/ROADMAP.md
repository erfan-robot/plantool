# Evolution roadmap — proposed backlog seed

Convert these IDs into native Plantool tickets after checking existing records. Each row is a milestone seed, not necessarily a single worker task. Split into independently testable changes, identify files/contracts, and attach exact verification commands before marking ready.

| ID | Depends on | Work | Acceptance gate |
|---|---|---|---|
| E00 | — | Inventory current implementation and existing plan; baseline tests and agent evaluation | Record commit, commands, results, existing tickets and gaps |
| E01 | E00 | Deno compatibility spike and migration decision | CLI, MCP, SQLite/search compatibility matrix; rollback plan |
| E02 | E01 | Incremental Deno tasks/CI/runtime migration | Baseline behavior and data compatibility pass; pinned reproducible build |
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

Prioritize a working vertical slice over infrastructure breadth. E03 and E05 can progress alongside migration. E09 is optional for the first runner. Do not introduce distributed infrastructure until single-worker execution is reliable.

Evaluation: fixed task corpus, same tools and budgets, repeated runs, independent tests and held-out tasks. Compare small/large models with Issues versus Plantool and, on supported tasks, native versus Lira. Record success, regressions, input/output tokens, total cost including retries/review, elapsed time, human interventions and escalation rate. Publish aggregate safe metrics. Set numerical promotion thresholds after baseline, with owner approval; never invent measured results.
