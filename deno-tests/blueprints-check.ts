import {
  type Blueprint,
  type BlueprintExpectation,
  BUILTIN_BLUEPRINTS,
  validateBlueprint,
} from "../src/blueprints.ts";
import type {
  BlueprintApi,
  BlueprintDescription,
  BlueprintExpected,
  Project,
} from "../src/index.d.ts";

const record: unknown = {
  kind: "bug",
  expects: [{ field: "description", optional: true }],
};
validateBlueprint(record);
const blueprint: Blueprint = record;
const field: BlueprintExpectation = blueprint.expects[0];

async function publicApi(project: Project): Promise<void> {
  const api: BlueprintApi = project.blueprints;
  const form: BlueprintDescription = await api.describe("bug");
  const expected: BlueprintExpected = await api.expected("TEST-1");
  await api.save("bug", { expects: [{ field: "description", leaf: true }] });
  await api.expect("bug", "severity", {
    type: "enum",
    values: ["low", "high"],
  });
  // @ts-expect-error only defined field types are supported
  await api.expect("bug", "date", { type: "date" });
  await api.save("bug", {
    // @ts-expect-error expectation optional must be boolean
    expects: [{ field: "description", optional: "yes" }],
  });
  const invalid: BlueprintExpectation = {
    field: "description",
    // @ts-expect-error blueprint conditions are closed
    when: "always",
  };
  void [form, expected, invalid];
}
// @ts-expect-error canonical built-in list is readonly
BUILTIN_BLUEPRINTS.push(blueprint);
void [field, publicApi];
