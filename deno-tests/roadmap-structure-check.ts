import {
  buildTree,
  type FullTreeRow,
  type Project,
  type TreeRow,
} from "../src/index.d.ts";
import {
  buildTreeFrom,
  type RoadmapHost,
  roadmapStructureFrom,
} from "../src/roadmap-structure.ts";

async function check(p: Project, host: RoadmapHost) {
  const full: FullTreeRow[] = await buildTree(p);
  const rows: TreeRow[] = await buildTree(p, null, { fields: "row" });
  const result = await buildTreeFrom(host, null, { withTotal: true });
  const ready: boolean = (await roadmapStructureFrom(host)).items[0].ready;
  const blocker: "blocks" | "provider" =
    (await p.roadmap.structure()).items[0].blockedBy[0].via;
  // @ts-expect-error a structure readiness filter must be boolean
  await p.roadmap.structure(null, { ready: "yes" });
  // @ts-expect-error a row projection has no full ticket description
  rows[0].description;
  void [full, result, ready, blocker];
}
void check;
