# Deno migration baseline (PLAN-83)

Source baseline: `d3e73089c771d727d4d49b5bfb378a4fea0fe807` (the merged Evolution documentation).
Deno 2.9.10, Linux x86_64, Git. No third-party packages installed and no model downloaded.

## Inventory and scope

| Area | Existing implementation | Deno baseline / follow-up |
|---|---|---|
| Canonical records, storage, claims | `node:fs/promises`, `node:path`, `node:os`, `node:crypto`, Git | Existing tests run through Deno's Node compatibility layer. Type and isolate platform boundaries incrementally. |
| CLI and MCP | JavaScript CLI, Node process/readline/child-process primitives; JSON-RPC over stdio | Actual CLI version, validation and MCP handshake/tools list work under Deno. Keep flags and output formats stable. |
| Web UI / HTTP | `node:http`, self-contained embedded browser JavaScript | Loopback server and existing authorization/CSRF tests work; do not broaden network permissions. |
| SQLite search cache | Lazy `node:sqlite` import, derived database outside `.plan/` | Deno supports this API. Deno's error lacks Node's numeric `errcode`; classify only canonical corrupt-database diagnostics, preserve all other errors. |
| Optional semantic embeddings | Lazy `@huggingface/transformers` import, optional package and downloadable model | Test index/search with deterministic injected/hash embeddings. Preserve optional adapter capability separately; real model not tested or downloaded. |
| Runtime dependencies | No static third-party runtime imports; one optional package | Offline Deno tasks explicitly disable npm and remote module resolution; native Deno APIs and strict TS are future migration leaves. |

Core Deno checks use a temporary Plantool home and no external network permissions. At this baseline, the old Node CI remained and the new Deno matrix covered Linux, macOS and Windows. The owner subsequently selected a slimmer Deno-first daily gate plus a cross-platform release gate; see [CI policy](CI-POLICY.md). No new package is published. Only upgrade downstream users after parity/integration approval.

Baseline run: 123 passed, 2 failed, 1 ignored. One failure was a test invocation with an inherited `PLANTOOL_NO_REGISTER=1` override rather than a runtime regression. The other was real SQLite corruption recovery; Deno emits `ERR_SQLITE_ERROR` and the specific diagnostic `file is not a database`. The classifier now recognizes that exact diagnostic (and SQLite's malformed-image diagnostic) while continuing to propagate busy, permissions and unrelated I/O errors. Regression tests explicitly verify both repair and non-repair cases.

Final local result: **126 passed, 0 failed, 1 intentionally ignored** in 27 seconds. Strict typecheck of the SQLite classifier and test runner passed. Actual CLI reported 0.1.3, `validate` passed, MCP stdio returned 21 tools, and `serve` returned HTTP 200 for the UI and project API. A transient HTTP connection teardown hang was mitigated in the roadmap HTTP test by bounded fetches and explicit connection cleanup; the runner also has a five-minute timeout. No behavior assertions were removed. Initial Deno CI passed on all three platforms. Existing Node CI accidentally auto-discovered the Deno-specific runner as a test because it was named tools/test.ts; it is now named tools/run-deno-suite.ts. The real Node tests were unchanged and passed before the runner was discovered. Both matrices must pass on the final revision.

Use `deno task check` for strict checks of migrated TS modules and the complete dependency-free test suite. The optional real-model quality test is deliberately skipped; the remaining existing tests must pass. The old published 0.1.3 package is unchanged. Stop before replacing it until the full migration passes independently.

Next: PLAN-84 pure markdown/shared planning types, then PLAN-85–89. Split large tickets before implementing them; don't bulk-rename JavaScript or weaken validation merely to satisfy the TypeScript goal.
