import type {
  Contract,
  ContractSetResult,
  Project,
  TypeRecord,
  TypeSetResult,
} from "../src/index.d.ts";
import {
  contractApi,
  type SchemaRecordHost,
  typeApi,
} from "../src/schema-record-api.ts";
async function check(p: SchemaRecordHost, project: Project) {
  const t: TypeSetResult = await typeApi(p).set("User", { id: "string" }, {
    dryRun: true,
  });
  const c: ContractSetResult = await contractApi(p).set("Service", {
    input: { id: "string" },
    output: "User",
  });
  const stored: TypeRecord = await project.types.get("User");
  const persisted: Contract = await project.contracts.get("Service");
  const version: number = t.version,
    oldVersion: number | undefined = stored.history?.[0]?.version;
  const breaking: boolean = c.impact.breaking;
  // @ts-expect-error dryRun must be boolean
  await project.types.set("User", "string", { dryRun: "true" });
  // @ts-expect-error description must be string
  await project.contracts.set("Service", { description: 42 });
  void [persisted, version, oldVersion, breaking];
}
void check;
