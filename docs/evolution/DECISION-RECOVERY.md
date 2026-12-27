# Interrupted decision changes (PLAN-126)

A decision or reopening can touch several Git-tracked JSON records. Each
individual write is atomic within the checkout; the set of records is **not**
a distributed transaction. Before changing other tickets, the decision
operation writes `decision.pendingTransition` to the decision record. It contains
the operation, chosen option, start time, and intended ticket status changes
with their pre-write revision hashes. It is not a second database. The marker
is removed only by the final revision-checked decision write.

Child writes use optimistic revisions, and already-written children are
rechecked before finalization. A conflict or crash deliberately leaves the
marker. `plantool validate` identifies the decision; `plantool next` excludes
work under the affected decision and work explicitly blocked by it (even if
the prior decision status was done). Decision actions refuse to retry while
the marker exists. Other unrelated ready work is unaffected.

## Recovery

1. Stop other writers in the affected checkout. Do not retry the decision or
   force-complete the affected tickets. Run `plantool validate` and inspect
   `git status --short`, `git diff -- .plan`, and the decision JSON, locating
   the marker's listed ticket IDs. A marker can also be present while a
   normal decision is actively writing: wait for that writer to finish first.
2. Compare the affected files with the last known consistent Git revision
   (ideally commit the plan before a multi-record change). The stored hashes
   describe the pre-write bytes; compare status changes and concurrent edits.
   Do not assume every current status was written by the failed operation.
3. If the intended recovery is rollback and the affected files had no
   unrelated uncommitted changes, restore **only** the inspected decision
   and affected ticket paths from the verified pre-operation commit, for
   example `git restore --source=<verified-commit> -- <decision-json> <affected-ticket-json>`.
   Do not restore the whole project. If there are mixed edits or the original
   revision is not available, reconcile the specific records manually with
   their owner, preserving unrelated fields. Clear the marker only after
   all affected statuses and the original decision state are consistent.
4. Run `plantool validate` again; review the Git diff and `plantool next`.
   Retry the decision with the original approval when still applicable
   (human decisions still require a human), and commit the reviewed result.

Older interrupted operations may predate the marker; inspect Git history
rather than inventing the original statuses. Independent Git worktrees,
direct file edits, ordinary ticket operations, and additions/reparenting
during a transition are not covered by a distributed lock. The marker and
revision checks aid detection, but do not guarantee isolation or rollback
against arbitrary concurrent writes. There is deliberately no auto-repair
that might silently overwrite a person's work.
