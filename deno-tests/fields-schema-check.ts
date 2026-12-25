import {
  FIELD_DEFS,
  type FieldDefinition,
  fieldsFor,
  type FieldView,
  validateFields,
} from "../src/fields.ts";
import { normalizeSchema, refs, schemaAt } from "../src/schema.ts";
import type { Schema } from "../src/planning-types.ts";
const defs: readonly FieldDefinition[] = FIELD_DEFS;
const views: FieldView[] = fieldsFor("feature", {
  fields: [{ name: "platform", type: "enum", values: ["mobile"] }],
});
const schema: Schema = normalizeSchema({ user: "User", items: "string[]" });
const result: Schema | null | undefined = schemaAt(
  schema,
  ["items"],
  new Map(),
);
const names: Set<string> = refs(schema);
validateFields({ kind: "task", why: "test" });
// @ts-expect-error enum metadata needs an explicit allowed-value list
const invalidEnum: FieldDefinition = {
  name: "platform",
  label: "Platform",
  kinds: ["feature"],
  type: "enum",
};
const invalidField: FieldDefinition = {
  name: "unknown",
  label: "Unknown",
  kinds: ["task"],
  // @ts-expect-error field type is closed
  type: "date",
};
// @ts-expect-error canonical schema type is closed
const impossible: Schema = { type: "whatever" };
// @ts-expect-error consumers cannot mutate the canonical definition list
FIELD_DEFS.push(defs[0]);
void [views, result, names, invalidEnum, invalidField, impossible];
