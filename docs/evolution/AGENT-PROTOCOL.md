# Agent operating protocol (target)

1. Read repository instructions and approved plan. Refresh base revision. Select only eligible work through Plantool; acquire a valid claim before editing.
2. Load a bounded context packet: task ID, objective and rationale, relevant source revision, dependencies, contracts, decisions, allowed paths, acceptance checks, approved commands and budget. Fetch additional context only as needed; report missing information.
3. Implement one task in an isolated worktree. Respect existing conventions. Use Lira only if explicitly selected and supported; otherwise use native code. Do not expand scope silently.
4. Run approved checks. Record actual commands, exit codes, test results, tested SHA, artifacts and limitations. Never fabricate evidence or weaken tests to pass. If blocked, record reason and release or escalate according to policy.
5. Submit a PR with task ID, summary, evidence and follow-up notes. A worker cannot grant itself approval. Final integrated status must reflect independent verification and merge, not just local completion.
6. Classify failures: missing context, oversized task, ambiguous contract, unsupported IR, environment, model capability, regression, policy or budget. Propose a narrowly scoped improvement; do not automatically change protected rules.
7. Stop when budget, retry or time limit is reached, claim is lost, human decision is required, or no work is ready.

Initial deployment: one worker, manual review, no auto-merge, no automatic self-upgrade. Model names, cost caps, hosting provider, public fields, remote lease backend and Lira authority policy are owner decisions or documented experiments. Use existing Plantool commands where available; new interfaces described here are proposals.

Definition of done: acceptance checks pass, evidence is attributable to the tested revision, scope is respected, required approvals obtained, and handoff information is recorded. Keep the smallest useful context, not the smallest possible context at any cost.
