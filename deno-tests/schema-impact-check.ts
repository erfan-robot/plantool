import {
  affectedConsumers,
  diffSchemas,
  type SchemaChange,
  type SchemaImpact,
  summarise,
} from "../src/schema-impact.ts";
import type { Schema, Ticket } from "../src/index.d.ts";
function check(tickets: readonly Ticket[], before: Schema, after: Schema) {
  const changes: SchemaChange[] = diffSchemas(before, after, {
    side: "output",
    typesBefore: new Map(),
    typesAfter: new Map(),
  });
  const impact: SchemaImpact = summarise(
    changes,
    affectedConsumers(tickets, "component", changes),
  );
  diffSchemas(before, after, {
    // @ts-expect-error side must be input or output
    side: "other",
    typesBefore: new Map(),
    typesAfter: new Map(),
  });
  void impact;
}
void check;
