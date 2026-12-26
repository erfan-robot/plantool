import type {
  CompletionBackfillResult,
  Project,
  TimelineItem,
} from "../src/index.d.ts";
import {
  backfillCompletionFrom,
  type CompletionBackfillHost,
  timelineFrom,
} from "../src/roadmap-timeline.ts";
async function check(p: Project, host: CompletionBackfillHost) {
  const row: TimelineItem =
    (await timelineFrom(host, { since: "2026-01-01", order: "desc" })).items[0];
  const report: CompletionBackfillResult = await backfillCompletionFrom(host, {
    dryRun: true,
  });
  const timestamp: string =
    (await p.roadmap.backfillCompletion()).items[0].completedAt;
  // @ts-expect-error invalid timeline order
  await p.timeline({ order: "newest" });
  // @ts-expect-error dryRun must be boolean
  await p.roadmap.backfillCompletion({ dryRun: "true" });
  void [row, report, timestamp];
}
void check;
