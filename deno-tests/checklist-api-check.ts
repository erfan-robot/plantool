import type {
  ChecklistApi,
  ChecklistApplyResult,
  ChecklistCoverage,
  ChecklistItemState,
  Project,
} from "../src/index.d.ts";

async function verifyPublicContracts(p: Project) {
  const api: ChecklistApi = p.checklists;
  const coverage: ChecklistCoverage = await api.coverage("TEST-1");
  const apply: ChecklistApplyResult = await api.apply("TEST-1", "header", {
    only: ["logo"],
    dryRun: true,
  });
  const state: ChecklistItemState | undefined = coverage.items[0]?.state;
  await api.answer("TEST-1", "logo", "See acceptance criteria");
  await api.skip("TEST-1", "search", null);
  // @ts-expect-error dryRun must be boolean
  await api.apply("TEST-1", "header", { dryRun: "yes" });
  // @ts-expect-error note must be string or null
  await api.answer("TEST-1", "logo", 42);
  // @ts-expect-error coverage states are closed
  const unsupported: ChecklistItemState = "maybe";
  void [apply, state, unsupported];
}
void verifyPublicContracts;
