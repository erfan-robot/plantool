import type {
  DependencyResult,
  Project,
  RelationGraphResult,
} from "../src/index.d.ts";
import {
  dependenciesFrom,
  type DependencyHost,
  relationGraphFrom,
  type RelationGraphHost,
} from "../src/graph-projections.ts";
async function check(
  p: Project,
  deps: DependencyHost,
  graph: RelationGraphHost,
) {
  const d: DependencyResult = await dependenciesFrom(deps, {
    root: "PLAN-1",
    includeFinished: true,
    limit: 20,
  });
  const g: RelationGraphResult = await relationGraphFrom(graph, {
    root: null,
    limit: 20,
  });
  const snapshot: string = (await p.deps()).snapshot;
  const layer: number = (await p.relationGraph()).nodes[0].layer;
  // @ts-expect-error includeFinished must be a boolean
  await p.deps({ includeFinished: "true" });
  // @ts-expect-error graph root must be a string or null
  await p.relationGraph({ root: 42 });
  void [d, g, snapshot, layer];
}
void check;
