import { parse } from "../src/cli-arguments.ts";
import {
  applyLinks,
  customFlags,
  fieldFlags,
  type MetadataPatch,
  type ResolvedLink,
  resolveLinks,
} from "../src/cli-metadata.ts";
import { gitFiles } from "../src/git-changed-files.ts";
import type { Project } from "../src/project-api-types.ts";
import type { TicketPatch } from "../src/planning-types.ts";
async function check(project: Project) {
  const opts = parse(["--size", "s", "--blocks", "T-1"]).opts;
  const metadata: MetadataPatch = fieldFlags(opts);
  const patch: TicketPatch = {
    ...metadata,
    properties: customFlags(project, "task", opts),
  };
  const links: ResolvedLink[] = await resolveLinks(project, opts);
  await applyLinks(project, "uuid", links, "json");
  const files: string[] = gitFiles(project.root, "HEAD");
  // @ts-expect-error a size is not arbitrary text or a numeric flag
  metadata.size = "giant";
  // @ts-expect-error invalid direction for blocked-by
  const wrongLink: ResolvedLink = {
    key: "T-1",
    id: "uuid",
    flag: "--blocked-by",
    type: "blocks",
    thisIsTarget: false,
  };
  // @ts-expect-error a Git object reference must be text
  gitFiles(project.root, true);
  void [patch, files, wrongLink];
}
void check;
