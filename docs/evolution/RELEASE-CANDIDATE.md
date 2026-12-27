# Standalone Deno release candidate

Requested 2026-12-27 for PLAN-207 after PLAN-206 completed the strict
TypeScript tests and benchmarks. This declaration opts the reviewed main
revision containing it into the three-platform compatibility gate.

- Candidate includes the complete TypeScript public entry, CLI, runtime, tests,
  and benchmarks; no tracked JavaScript source/compatibility entry remains.
- Gate: Deno 2.9.10 and Git, cold-cache install smoke (including a global
  launcher in an isolated temporary installation root), strict typecheck,
  regression suite, and Pages checks on Ubuntu, macOS and Windows.
- No npm package publication, no release tag, no optional real-model download.
- Acceptance remains pending until all three jobs actually succeed on the
  exact main revision. Existing downstream pins remain unchanged.

Record the exact successful candidate commit and workflow run in PLAN-207
before marking it complete. A plan-only acceptance commit does not change the
tested runtime candidate.
