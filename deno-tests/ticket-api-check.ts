import type {
  Project,
  TicketApi,
  TicketReadiness,
  TicketVersion,
} from "../src/index.d.ts";
import { ticketApi, type TicketApiHooks } from "../src/ticket-api.ts";
import type { ProjectState } from "../src/project-config.ts";

async function check(p: Project, state: ProjectState, hooks: TicketApiHooks) {
  const api: TicketApi = ticketApi(state, hooks);
  const known: TicketApi = p.tickets;
  const result: TicketVersion = await api.getVersioned("PLAN-1");
  const ready: TicketReadiness = await known.readiness(result.ticket.id);
  await known.update(result.ticket.id, { parentId: null }, {
    expectedRevision: result.revision,
    force: false,
  });
  await known.list({ parentId: "PLAN-1", limit: Infinity });
  // @ts-expect-error force must be a boolean
  await known.update("PLAN-1", { status: "done" }, { force: "false" });
  // @ts-expect-error revision must be a string
  await known.update("PLAN-1", { title: "Bad" }, { expectedRevision: 42 });
  // @ts-expect-error limit must be a number
  await known.list({ limit: "10" });
  void ready;
}
void check;
