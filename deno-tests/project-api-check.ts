import { openProject, type Project } from "../src/project.ts";
import {
  type IndexResult,
  openProject as publicOpen,
  type Project as PublicProject,
  type Ticket,
} from "../src/index.d.ts";
import type { SemanticReadApi } from "../src/semantic-read-types.ts";
async function check() {
  const p: Project = await openProject({ cache: true });
  const project: PublicProject = p;
  const legacy: SemanticReadApi = p.semantic;
  const same: typeof openProject = publicOpen;
  const t: Ticket = await p.tickets.create({ title: "typed" });
  await p.claim(t.id, { agent: "Dot" });
  const result: IndexResult = await p.semantic.rebuild({
    onProgress: ({ done, total }) => void [done, total],
  });
  await p.roadmap.structure(null, { fields: "plan" });
  await p.fields("task");
  // @ts-expect-error cache is a boolean
  await openProject({ cache: "yes" });
  // @ts-expect-error index update options have a typed embedder
  await p.semantic.update({ embedder: "fake" });
  // @ts-expect-error claims require an agent
  await p.claim(t.id, {});
  void [project, legacy, same, result];
}
void check;
