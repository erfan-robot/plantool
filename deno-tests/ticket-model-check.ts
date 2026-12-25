import type {
  Project,
  TicketCreateInput,
  TicketPatch,
} from "../src/index.d.ts";

const valid: TicketCreateInput = {
  title: "Work",
  status: "custom-review",
  priority: "urgent",
  acceptance: [{ text: "Verify", met: false }],
  properties: { custom: 1 },
  requestKey: "create-request-00000001",
};
const patch: TicketPatch = { title: "Updated", parentId: null, assignee: null };
async function verify(p: Project) {
  await p.tickets.create(valid);
  await p.tickets.update("PLAN-1", patch);
  // @ts-expect-error title must be text
  await p.tickets.update("PLAN-1", { title: 42 });
  // @ts-expect-error labels must be a string array
  await p.tickets.create({ title: "Bad", labels: "label" });
  // @ts-expect-error priority is closed
  await p.tickets.update("PLAN-1", { priority: "maximum" });
  // @ts-expect-error identity cannot be set
  await p.tickets.create({ title: "Bad", number: 42 });
  // @ts-expect-error request key belongs to creation only
  await p.tickets.update("PLAN-1", { requestKey: "create-request-00000001" });
  // @ts-expect-error acceptance must be a list of criteria
  await p.tickets.update("PLAN-1", { acceptance: ["plain text"] });
}
void verify;
