import {
  type Project,
  type ProjectValidationResult,
  validateProject,
} from "../src/index.d.ts";
async function check(p: Project) {
  const result: ProjectValidationResult = await p.validate();
  const warnings: string[] = (await validateProject(p)).warnings;
  const tickets: number = result.counts.tickets;
  // @ts-expect-error count fields are closed
  const unknown = result.counts.unknown;
  void [warnings, tickets, unknown];
}
void check;
