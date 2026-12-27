# Standalone Deno release candidate

Re-requested 2026-12-27 following run 52035762507. All three cold-cache installation smokes passed and Linux full checks passed; macOS full check found an API/CLI fixture path alias mismatch, Windows full check found a fixture cleanup race. PLAN-204 addresses both; no tests are skipped.

Requested after the strict runtime, onboarding, search and public/local
web-view milestones. This declaration opts the reviewed main-branch revision
containing it into the three-platform Deno release compatibility workflow.

- Candidate baseline: `6bd5bd49de0baf42ff8a20703d377df30df77660` (PR #70, previous failed matrix; test fixture corrections applied here).
- Gate: Deno 2.9.10 and Git, cold-cache install smoke, strict typecheck,
  regression suite and Pages checks on Ubuntu, macOS and Windows.
- No npm package publication, no release tag, no optional real-model download.
- Acceptance remains pending until all three jobs actually succeed on the
  main revision. PLAN-109 covers installation, PLAN-81's historical Windows
  verification uses the Deno check rather than obsolete npm scripts. PLAN-89
  and PLAN-82 can be accepted only after the remaining checks are verified.

If a platform fails, fix the root cause in a reviewed branch and update this
declaration to opt the next candidate into the full matrix again. Record
the checked main commit and run in the plan at acceptance. A documentation
or plan-only acceptance commit does not change the pinned runtime candidate.
