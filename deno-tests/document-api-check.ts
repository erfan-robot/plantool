import type {
  DocumentApi,
  DocumentMetadata,
  DocumentVersion,
  PlanningDocument,
  Project,
} from "../src/index.d.ts";
import { documentApi, type DocumentLock } from "../src/document-api.ts";
import type { ProjectState } from "../src/project-config.ts";

async function check(p: Project, state: ProjectState, lock: DocumentLock) {
  const api: DocumentApi = documentApi(state, lock);
  const known: DocumentApi = p.documents;
  const docs: PlanningDocument[] = await api.list("goals");
  const rows: DocumentMetadata[] = await known.list("plans", { body: false });
  const result: DocumentVersion = await api.getVersioned("decisions", "ID");
  const doc: PlanningDocument = await known.create("goals", {
    title: "Typed",
    links: [],
  });
  await known.update("goals", doc.id, { body: "## Plan" }, {
    expectedRevision: result.revision,
  });
  // @ts-expect-error body is not text on a metadata-only response
  const body: string = rows[0].body;
  // @ts-expect-error unsupported folder
  await known.list("tickets");
  // @ts-expect-error links must be text array
  await known.create("plans", { title: "Invalid", links: "ID" });
  // @ts-expect-error revision must be text
  await known.update("plans", doc.id, {}, { expectedRevision: 42 });
  void [docs, body];
}
void check;
