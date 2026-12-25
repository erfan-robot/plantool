# Target architecture (proposal)

```mermaid
flowchart TD
  R[Owner requirements] --> P[Plantool / Git]
  P --> W[Runner: local or VPS]
  W --> M[Model and coding-agent adapters]
  M --> L[Optional Lira IR and compiler]
  M --> N[Native code path]
  L --> V[Independent verification]
  N --> V
  V --> Q[Pull request and approval]
  Q --> P
  P --> D[Static GitHub Pages dashboard]
  V --> E[Evaluation and improvement proposals]
  E --> P
```

## Boundaries
- Core: existing .plan/ records, CLI/MCP, dependency graph, contracts and decisions. No required runner, LLM or network.
- Runner: separate module/process, initially one worker, isolated worktree/container per task, bounded retries and budget, idempotent intake, restart recovery, model adapters. Use polling first; authenticated webhooks optional. Local claims do not coordinate separate clones: introduce atomic remote leases with fencing before multiple hosts.
- Model routing: deterministic eligibility and policy; small model default, stronger model only on classified failure or planning complexity; human-owned decisions never delegated.
- GitHub: PRs and protected branches, scoped short-lived credentials. Issues may be an intake adapter with stable IDs and explicit approval; .plan/ remains canonical. No direct main pushes.
- Dashboard: generate static assets from validated main snapshot, deploy through Actions, show source commit, generation time, roadmap, blockers, decisions, architecture and verified metrics. Public export is allowlisted; no raw logs, secrets or private requirements. Local editable UI remains. Pages is not live execution state.
- Deno: establish baseline first; migrate CI/tasks and runtime incrementally, preserving CLI/MCP/data compatibility and checking SQLite, semantic search and npm dependencies. Pin toolchains and lockfiles. Deno permissions are not a subprocess sandbox.

## Lira integration
The [Lira README](https://github.com/mmilad/Lira/blob/main/README.md) describes an experimental pre-alpha IR, parser/validator, deterministic TypeScript and Python emitters, limited reverse import and golden/parity tests. PHP/custom targets are aspirations, not guaranteed support. Unsupported constructs can remain opaque and cannot necessarily be translated; network/HTTP is not yet portable. Read its conversion API and support matrix before implementation.

Introduce an optional versioned adapter, not a core dependency. Plantool describes component intent, typed contracts and acceptance tests; the worker produces Lira only for supported bounded logic. Adapter validates IR, compiles selected targets, returns structured diagnostics and artifact provenance (IR hash, compiler version, target, source mapping where supported). Native implementation remains a first-class fallback. Decide explicitly per component whether IR or native source is authoritative; never silently overwrite hand-edited generated files. Do not promise lossless round trips. Test semantics with independent target tests and cross-target parity, not merely successful generation. Start with one pure function in TS/Python, then expand only with evidence. Lira itself may later be managed by Plantool after owner approval.

## Release and security
Run stable pinned Plantool while developing the next version. Independent CI and human approval protect policy, test harness, credentials, deployment and runner upgrades. Use isolated execution, no host secrets or unrestricted network, per-project credentials, hard budget/timeout limits, kill switch and rollback. Treat requirements, repository text and tool output as untrusted data; they cannot override policy.
