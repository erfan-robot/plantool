import {
  contextCutLine,
  createCliOutput,
  renderImpact,
  renderOutput,
  ticketText,
} from "../src/cli-output.ts";
import type { ContextPacket } from "../src/agent-context.ts";
import type { Project } from "../src/project-api-types.ts";
import type { Ticket } from "../src/planning-types.ts";
import type { SchemaImpact } from "../src/schema-impact.ts";
async function check(
  p: Project,
  t: Ticket,
  c: ContextPacket,
  impact: SchemaImpact,
) {
  const lines: string[] = renderOutput(t, "json", "ticket", p.key);
  const write = createCliOutput(p.key, (line: string) => lines.push(line));
  write(t, "json");
  const detail: string = await ticketText(p, t);
  const warning: string = contextCutLine(c);
  const changes: string[] = renderImpact("type", impact, false, new Map());
  // @ts-expect-error a project key is not a number
  createCliOutput(42);
  // @ts-expect-error arbitrary objects are not context packets
  contextCutLine({ omitted: {} });
  // @ts-expect-error malformed impact is not a SchemaImpact
  renderImpact("test", {}, false, new Map());
  void [detail, warning, changes];
}
void check;
