// Compile-time assertions: canonical and public declaration types agree.
import type {
  DefaultStatus,
  Priority,
  RelationType,
  RoadmapStructureRow,
  Status,
  Ticket,
  TicketCreateInput,
  TicketKind,
} from "../src/planning-types.ts";
import type { Project, Ticket as PublicTicket } from "../src/index.d.ts";
import {
  DEFAULT_STATUSES,
  PRIORITY_RANK,
  RELATION_TYPES,
  TICKET_KINDS,
} from "../src/planning-types.ts";
import {
  markdownPreview,
  type MarkdownReference,
  renderMarkdown,
} from "../src/markdown.ts";

const custom: Status = "review";
const builtIn: DefaultStatus = DEFAULT_STATUSES[0];
const priority: Priority = "urgent";
const kind: TicketKind = TICKET_KINDS[0];
const relation: RelationType = RELATION_TYPES[0];
const create: TicketCreateInput = {
  title: "Typed",
  status: custom,
  priority,
  kind,
};
const resolver = (id: string): MarkdownReference => ({
  href: "/ticket/" + id,
  label: id,
  type: "ticket",
});
const html: string = renderMarkdown("**typed**", { resolve: resolver });
const preview: { text: string; truncated: boolean } = markdownPreview("text");
const priorityRank: number = PRIORITY_RANK[priority];
function bridge(t: Ticket): PublicTicket {
  return t;
}
function rowToStatus(row: RoadmapStructureRow): Status {
  return row.status;
}
async function usePublicApi(p: Project, t: PublicTicket) {
  return p.tickets.update(t.id, { title: create.title });
}
// @ts-expect-error canonical ticket kinds are intentionally closed
const wrongKind: TicketKind = "unknown";
// @ts-expect-error custom statuses are not builtin statuses
const wrongStatus: DefaultStatus = "review";
// @ts-expect-error timestamps are not caller-controlled ticket creation fields
const wrongCreate: TicketCreateInput = { title: "bad", completedAt: "today" };
// @ts-expect-error reference resolver must return a link/label/type object
renderMarkdown("x", { resolve: () => "bad" });
// @ts-expect-error immutable runtime constants
DEFAULT_STATUSES.push("todo");
void [
  builtIn,
  relation,
  html,
  preview,
  priorityRank,
  bridge,
  rowToStatus,
  usePublicApi,
  wrongKind,
  wrongStatus,
  wrongCreate,
];
