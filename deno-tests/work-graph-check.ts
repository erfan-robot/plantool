import {
  buildWorkGraph,
  readinessOf,
  type WorkGraph,
  type WorkReadiness,
} from "../src/work-graph.ts";
import type { RelationshipRecord, Ticket } from "../src/index.d.ts";
function check(tickets: Ticket[], relations: RelationshipRecord[]) {
  const g: WorkGraph = buildWorkGraph(tickets, relations, {
    names: new Map(),
    providerEdges: [],
  });
  const r: WorkReadiness = readinessOf(g, tickets[0]);
  const ids: string[] = r.blockers;
  // @ts-expect-error ancestors takes a ticket id
  g.ancestors(123);
  void ids;
}
void check;
