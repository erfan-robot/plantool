import type {
  ContextPacket,
  FullTreeRow,
  KeywordSearchPage,
  Project,
  TreeRow,
} from "../src/index.d.ts";
import {
  buildTree,
  contextFor,
  roadmapStructure,
  searchPage,
  timeline,
  validateProject,
} from "../src/project-projections.ts";
async function check(p: Project) {
  const full: FullTreeRow[] = await buildTree(p);
  const rows: TreeRow[] = await buildTree(p, null, { fields: "row" });
  const result: ContextPacket = await contextFor(p, "PLAN-1", {
    budget: 2000,
  });
  const search: KeywordSearchPage = await searchPage(p, "project", {
    limit: 5,
  });
  await roadmapStructure(p, null, { fields: "plan" });
  await timeline(p);
  await validateProject(p);
  // @ts-expect-error query must be text
  await searchPage(p, 1);
  // @ts-expect-error a graph host needs more than configuration
  await buildTree({ config: p.config, key: p.key, root: p.root, dir: p.dir });
  void [full, rows, result, search];
}
void check;
