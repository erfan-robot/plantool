import type { IncomingMessage } from "node:http";
import type { ScopedHttpRoute } from "./http-read-routes.ts";
import { body, intParam, send } from "./http-transport.ts";
import { ValidationError } from "./errors.ts";
import { checkDocumentInput, checkDocumentKind } from "./document-api.ts";
import {
  checkCommentInput,
  checkReference,
  checkRelationType,
} from "./comment-relation-api.ts";

export type ScopedMutationRoute = ScopedHttpRoute & { req: IncomingMessage };
export async function dispatchRecordRoute(
  { method, pathname, url, context, res, req }: ScopedMutationRoute,
): Promise<boolean> {
  const project = context.project;
  let m = /^\/api\/tickets\/([A-Za-z0-9-]+)$/.exec(pathname);
  if (m && method === "GET") {
    send(res, 200, await project.tickets.get(m[1]));
    return true;
  }
  if (m && method === "PATCH") {
    const { expectedRevision, ...patch } = await body(req);
    send(
      res,
      200,
      await project.tickets.updateFromInput(m[1], patch, { expectedRevision }),
    );
    return true;
  }
  m = /^\/api\/tickets\/([A-Za-z0-9-]+)\/versioned$/.exec(pathname);
  if (m && method === "GET") {
    send(res, 200, await project.tickets.getVersioned(m[1]));
    return true;
  }
  if (pathname === "/api/tickets" && method === "POST") {
    send(res, 201, await project.tickets.createFromInput(await body(req)));
    return true;
  }
  m = /^\/api\/tickets\/([A-Za-z0-9-]+)\/comments$/.exec(pathname);
  if (m && method === "GET") {
    await project.tickets.get(m[1]);
    const all = await project.comments.list(m[1]),
      limit = intParam(url, "limit", 20, 1, 200),
      around = url.searchParams.get("around");
    let offset: number, found: boolean | null = null;
    if (around) {
      const i = all.findIndex((c) => c.id === around);
      found = i >= 0;
      offset = i >= 0
        ? Math.max(0, Math.min(i - Math.floor(limit / 2), all.length - limit))
        : Math.max(0, all.length - limit);
    } else {offset = url.searchParams.has("offset")
        ? intParam(url, "offset", 0, 0)
        : Math.max(0, all.length - limit);}
    send(res, 200, {
      items: all.slice(offset, offset + limit),
      total: all.length,
      offset,
      limit,
      ...(around ? { found } : {}),
    });
    return true;
  }
  if (m && method === "POST") {
    const input = await body(req);
    checkCommentInput(input);
    send(res, 201, await project.comments.add(m[1], input));
    return true;
  }
  if (pathname === "/api/documents" && method === "GET") {
    const kind = url.searchParams.get("kind"),
      offset = intParam(url, "offset", 0, 0),
      limit = intParam(url, "limit", 200, 1, 1000);
    checkDocumentKind(kind);
    const all = await project.documents.list(kind, { body: false });
    send(res, 200, {
      items: all.slice(offset, offset + limit),
      total: all.length,
      offset,
      limit,
    });
    return true;
  }
  m = /^\/api\/documents\/([a-z]+)\/([A-Za-z0-9-]+)$/.exec(pathname);
  if (m && method === "GET") {
    const kind = m[1];
    checkDocumentKind(kind);
    const r = await project.documents.getVersioned(kind, m[2]);
    send(res, 200, { ...r.document, revision: r.revision });
    return true;
  }
  if (m && method === "PATCH") {
    const { expectedRevision, ...patch } = await body(req);
    if (!expectedRevision) {
      throw new ValidationError("expectedRevision is required");
    }
    if (typeof expectedRevision !== "string" || !expectedRevision.trim()) {
      throw new ValidationError(
        "expectedRevision must be a non-empty revision token",
      );
    }
    const kind = m[1];
    checkDocumentKind(kind);
    checkDocumentInput(patch, false);
    const r = await project.documents.update(kind, m[2], patch, {
      expectedRevision,
    });
    send(res, 200, { ...r.document, revision: r.revision, changed: r.changed });
    return true;
  }
  m = /^\/api\/documents\/([a-z]+)$/.exec(pathname);
  if (m && method === "POST") {
    const input = await body(req), kind = m[1];
    checkDocumentKind(kind);
    // Keep the historical create projection; clients cannot write metadata.
    const fields = {
      title: input.title,
      body: input.body,
      status: input.status,
      links: input.links,
    };
    checkDocumentInput(fields, true);
    const d = await project.documents.create(kind, fields),
      r = await project.documents.getVersioned(kind, d.id);
    send(res, 201, { ...r.document, kind, revision: r.revision });
    return true;
  }
  m = /^\/api\/tickets\/([A-Za-z0-9-]+)\/relations$/.exec(pathname);
  if (m && method === "GET") {
    await project.tickets.get(m[1]);
    const tid = await project.resolveTicket(m[1]),
      rels = await project.relations.list(tid);
    const tickets = new Map(
      (await project.tickets.list({ limit: Infinity })).map((x) => [x.id, x]),
    );
    send(
      res,
      200,
      rels.map((r) => {
        const outgoing = r.sourceId === tid,
          otherId = outgoing ? r.targetId : r.sourceId,
          other = tickets.get(otherId);
        return {
          id: r.id,
          type: r.type,
          direction: outgoing ? "outgoing" : "incoming",
          ticket: other
            ? {
              id: other.id,
              key: project.ticketKey(other),
              title: other.title,
              status: other.status,
            }
            : { id: otherId, missing: true },
        };
      }),
    );
    return true;
  }
  m = /^\/api\/relations\/([0-9a-f-]{36})$/.exec(pathname);
  if (m && method === "DELETE") {
    await project.relations.remove(m[1]);
    send(res, 200, { removed: m[1] });
    return true;
  }
  if (pathname === "/api/relations" && method === "POST") {
    const { sourceId, targetId, type } = await body(req);
    checkReference(sourceId);
    checkReference(targetId);
    checkRelationType(type);
    send(res, 201, await project.relations.add(sourceId, targetId, type));
    return true;
  }
  return false;
}
