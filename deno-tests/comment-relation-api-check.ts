import type {
  CommentApi,
  CommentRecord,
  Project,
  RelationshipApi,
  RelationshipRecord,
  RelationType,
} from "../src/index.d.ts";
import {
  commentApi,
  relationApi,
  type RelationLock,
} from "../src/comment-relation-api.ts";
import type { ProjectState } from "../src/project-config.ts";

async function check(p: Project, state: ProjectState, lock: RelationLock) {
  const comments: CommentApi = commentApi(state, (id) => p.tickets.get(id));
  const relationships: RelationshipApi = relationApi(state, lock);
  const c: CommentRecord = await comments.add("PLAN-1", { body: "Note" });
  const r: RelationshipRecord = await relationships.add(
    "PLAN-1",
    "PLAN-2",
    "blocks",
  );
  const kind: RelationType = r.type;
  await p.comments.list(c.ticketId);
  await p.relations.remove(r.id);
  // @ts-expect-error body must be text
  await p.comments.add("PLAN-1", { body: 42 });
  // @ts-expect-error closed relation type
  await p.relations.add("PLAN-1", "PLAN-2", "depends");
  void kind;
}
void check;
