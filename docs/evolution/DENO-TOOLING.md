# Use Deno's existing tools before building more

Plantool remains deliberately independent of any particular test runner. Project
checks are descriptive commands, not delegated authority to execute repository
content. This fork uses the existing Deno v2.9.10 executable and Git only.

| Tool | Practical use |
|---|---|
| `deno test --changed=origin/main`, `--related=src/file.ts` | Select test modules by Git changes/import dependencies during editing; full checks still required before merge. |
| `deno test --junit-path=report.xml`, `--coverage` | Structured CI evidence and uncovered paths; coverage is not proof of correct assertions. |
| `deno info --json`, `deno doc --json` | Dependency/symbol and API summaries for small model context; prefer directly measured and versioned outputs over a separate code database. |
| `deno check`, `deno lint --json`, `deno fmt --check` | Fast deterministic diagnostics; introduce lint/format gates incrementally rather than reformat unrelated legacy changes. |
| `deno bench` | Repeatable performance experiments (e.g. actor hot paths); compare on the same hardware and fixture. |
| `deno compile` | Potential standalone distribution after explicitly testing embedded assets, permissions and platform behavior. Not a current release blocker. |

Use [Deno testing](https://docs.deno.com/runtime/test/),
[dependency inspection](https://docs.deno.com/runtime/reference/cli/info/),
[documentation](https://docs.deno.com/runtime/reference/cli/doc/),
[lint and formatting](https://docs.deno.com/runtime/lint_and_format/),
[benchmarks](https://docs.deno.com/runtime/reference/cli/bench/) and
[compilation](https://docs.deno.com/runtime/reference/cli/compile/) as the
primary references. The installed v2.9.10 CLI help confirms changed and related
test selection. Do not rely on subset testing alone for subprocess-driven
integration tests or dynamic dependencies. No extra agents/models, packages
or servers are needed for these Deno tooling improvements.
