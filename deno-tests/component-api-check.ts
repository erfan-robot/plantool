import { type ComponentApi, componentApi } from "../src/component-api.ts";
import type { Component, Project, ProjectState } from "../src/index.d.ts";
async function check(p: ProjectState, project: Project) {
  const api: ComponentApi = componentApi(p);
  const c: Component = await api.create({ kind: "service", name: "Service" });
  await project.components.update(c.id, { name: "NewService", parentId: null });
  // @ts-expect-error immutable id is not a patch field
  await api.update(c.id, { id: "new-id" });
  // @ts-expect-error component name must be a string
  await project.components.create({ kind: "service", name: 42 });
}
void check;
