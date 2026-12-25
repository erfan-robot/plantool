import {
  initProject,
  loadProjectState,
  type ProjectConfig,
  type ProjectState,
  ticketRef,
  validateProjectConfig,
} from "../src/project-config.ts";
import type { Project } from "../src/index.d.ts";
async function contracts(project: Project) {
  const cfg: ProjectConfig = project.config;
  const id: string = cfg.projectId;
  const fresh: ProjectConfig = await initProject({
    name: "My Project",
    key: "MP",
  });
  const state: ProjectState = await loadProjectState({ cache: true });
  const ref: string = await ticketRef(state, "MP-1");
  const verified = validateProjectConfig(fresh);
  await project.saveConfig({ ...cfg, statuses: [...cfg.statuses, "review"] });
  // @ts-expect-error project keys are strings
  await initProject({ key: 123 });
  // @ts-expect-error config statuses are text values
  const wrong: ProjectConfig = { ...verified, statuses: [123] };
  void [id, ref, wrong];
}
void contracts;
