import type { Project } from "../src/index.d.ts";
import {
  addProjectPath,
  listProjects,
  pruneProjects,
  registerProject,
  type RegistryEntry,
  type RegistryListing,
  removeProject,
} from "../src/registry.ts";
async function check(p: Project) {
  const entry: RegistryEntry = await registerProject(p);
  const added: RegistryEntry = await addProjectPath(p.root);
  const listings: RegistryListing[] = await listProjects();
  const available: boolean = listings[0].available;
  const removed: RegistryEntry = await removeProject(entry.id);
  const pruned: string[] = await pruneProjects();
  // @ts-expect-error a registry path must be a string
  await addProjectPath(12);
  void [added, available, removed, pruned];
}
void check;
