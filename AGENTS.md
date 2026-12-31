# Agent notes

Use the configured Plantool MCP server when it is available; otherwise use the `plantool` CLI. Do not run `plantool agent onboard` automatically in every session. If you need the full briefing, request `plantool_guide` from MCP or run `plantool agent onboard` once. The plan lives in `.plan/`; `plantool next` lists what is ready, `plantool ticket show KEY` shows a ticket as a document.

## Working in this repository

- **One branch per feature.** Start from an up-to-date `main`: `git switch -c feature/<short-name>`. Commit there. Do not leave work uncommitted on `main` and do not commit unfinished work to `main`.
- **Merge when it is done.** When the tests pass and the ticket is closed, merge into `main` with `git merge --ff-only feature/<short-name>` (rebase the branch first if `main` moved). The owner pushes.
- **Tests.** Use Deno 2.9.10. Read the project checks in `deno task plan context PLAN-N`; `deno task test:changed` gives early feedback, and `deno task check` (including strict checks for every test and benchmark) is the required full gate. No Node/npm CLI. Keep all tracked source, test and benchmark code in TypeScript; do not reintroduce JavaScript launchers.
- **Tickets.** Claim before you start (`plantool claim KEY --agent NAME`), tick to-dos and acceptance criteria as you go (`plantool ticket todo KEY N`, `plantool ticket check KEY N`), and close with `plantool done KEY --note "what changed" --verified "how you checked" --files`. Commit the changed files under `.plan/` together with the code.
- **Trying commands.** This repository plans itself with plantool, so `plantool ticket create` here writes into the real plan. Try commands in a throwaway project instead: `cd "$(mktemp -d)" && PLANTOOL_HOME="$PWD/home" PLANTOOL_NO_REGISTER=1 deno run --no-config --no-lock --no-npm --no-remote --no-prompt --allow-read --allow-write --allow-env=PLANTOOL_AGENT,PLANTOOL_HOME,PLANTOOL_NO_REGISTER,PLANTOOL_SHARED_CLAIMS,PLANTOOL_SIMILAR,PLANTOOL_EMBEDDER,PLANTOOL_EMBED_MODEL,PLANTOOL_OFFLINE,HOME,USERPROFILE,HOMEDRIVE,HOMEPATH,TMPDIR,TEMP,TMP --allow-sys=homedir,uid,gid --allow-run=git /path/to/repo/bin/plantool.ts init --name demo --key DEMO`. Keep scratch files outside the repository.
- **Language.** Code, comments, commit messages, tickets and docs are English.
- **Browser code.** The canonical browser modules and `src/ui.ts` are checked TypeScript. Preserve emitted browser behavior and run the relevant browser fixture tests plus `deno task check`.
- **Decisions.** Record a choice that others have to live with in `docs/implementation-decisions.md`, and as a decision in plantool when there were real options (`plantool ask`, `plantool decide`).

For inspection or selected local edits, prefer the scoped roles documented in [docs/PERMISSIONS.md](docs/PERMISSIONS.md). The regular CLI is a trusted developer mode, including registry/shared claims/Git.
