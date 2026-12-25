import {
  cached,
  type CanonicalRecord,
  listJson,
  readJson,
  type RecordStorageHost,
  type RevisionedRecord,
  writeJson,
} from "../src/record-storage.ts";
import { uuidv7 } from "../src/storage-primitives.ts";
async function contracts(host: RecordStorageHost) {
  const record: CanonicalRecord & { title: string } = {
    schemaVersion: 1,
    id: uuidv7(),
    title: "Test",
  };
  const stored = await writeJson(host, "tickets", record, { create: true });
  const title: string = stored.title;
  const version: RevisionedRecord = await readJson("record.json");
  const records: CanonicalRecord[] = await listJson(host, "tickets");
  const typed: string[] = await cached(
    host,
    "docs",
    "goals",
    ".md",
    async () => ["document"],
  );
  // @ts-expect-error canonical records require a string ID and schemaVersion 1
  await writeJson(host, "tickets", { schemaVersion: 1, id: 123 });
  // @ts-expect-error optimistic revision is text
  await writeJson(host, "tickets", record, { expectedRevision: 123 });
  void [title, version, records, typed];
}
void contracts;
