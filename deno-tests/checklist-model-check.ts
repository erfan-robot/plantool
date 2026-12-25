import {
  BUILTIN_CHECKLISTS,
  validateChecklist,
  validateTicketChecklist,
  validateTicketOrigin,
} from "../src/checklist-model.ts";
import type {
  ChecklistDefinition,
  ChecklistItem,
  Ticket,
  TicketChecklist,
  TicketOrigin,
} from "../src/index.d.ts";

const record: unknown = {
  name: "test",
  items: [{ id: "first", title: "Test" }],
};
const checklist: ChecklistDefinition = validateChecklist(record);
const state: unknown = { name: "test", skipped: { first: "not needed" } };
validateTicketChecklist(state);
const origin: unknown = { checklist: "test", item: "first" };
validateTicketOrigin(origin);
const typedState: TicketChecklist | null | undefined = state;
const typedOrigin: TicketOrigin | null | undefined = origin;
const decision: ChecklistItem = {
  id: "choose",
  title: "Choose",
  kind: "decision",
  criteria: [{ id: "cost", name: "Cost", weight: 1 }],
};
const invalid: ChecklistItem = {
  id: "invalid",
  title: "Invalid",
  // @ts-expect-error a checklist cannot directly generate an option
  kind: "option",
};
const invalidState: TicketChecklist = {
  name: "test",
  // @ts-expect-error notes must be strings
  skipped: { first: true },
};
// @ts-expect-error canonical collection is readonly
BUILTIN_CHECKLISTS.push(checklist);
function readTicket(ticket: Ticket) {
  return [ticket.checklist?.name, ticket.origin?.item];
}
void [typedState, typedOrigin, decision, invalid, invalidState, readTicket];
