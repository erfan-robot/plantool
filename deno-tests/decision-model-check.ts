import type {
  DecisionMetadata,
  OptionMetadata,
  Ticket,
  TicketPatch,
} from "../src/index.d.ts";
import {
  decisionReasons,
  parseCriteria,
  validatePlanningFields,
} from "../src/decision-model.ts";
function check(t: Ticket) {
  const decision: DecisionMetadata = {
    owner: "human",
    criteria: parseCriteria("Speed:2"),
  };
  const option: OptionMetadata = { scores: { speed: 4 } };
  const patch: TicketPatch = { decision, option };
  validatePlanningFields(patch as Record<string, unknown>);
  decisionReasons({ byId: new Map([[t.id, t]]) }, t);
  // @ts-expect-error owner is a closed union
  const wrongOwner: DecisionMetadata = { owner: "robot" };
  // @ts-expect-error scores are numeric
  const wrongScore: TicketPatch = { option: { scores: { speed: "4" } } };
  void [wrongOwner, wrongScore];
}
void check;
