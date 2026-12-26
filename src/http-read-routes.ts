import type { ServerResponse } from "node:http";
import type { ServerProjectContext } from "./server-context.ts";
import { boolParam, intParam, send } from "./http-transport.ts";
import { ValidationError } from "./errors.ts";

export interface ScopedHttpRoute {
  method: string | undefined;
  pathname: string;
  url: URL;
  context: ServerProjectContext;
  res: ServerResponse;
}
const param = (url: URL, name: string): string | undefined =>
  url.searchParams.get(name) ?? undefined;
function timelineOrder(url: URL): "asc" | "desc" {
  const value = param(url, "order") ?? "asc";
  if (value !== "asc" && value !== "desc") {
    throw new ValidationError("order must be 'asc' or 'desc'");
  }
  return value;
}
function roadmapFields(url: URL): "plan" | "row" | "full" {
  const value = param(url, "fields") ?? "plan";
  if (value !== "plan" && value !== "row" && value !== "full") {
    throw new ValidationError("fields must be 'plan', 'row', or 'full'");
  }
  return value;
}
// A true return means the response has been sent; false leaves dispatch to
// the next route group. The route context comes only from the scoped registry.
export async function dispatchReadRoute(
  { method, pathname, url, context, res }: ScopedHttpRoute,
): Promise<boolean> {
  if (method !== "GET") return false;
  const project = context.project;
  let result: unknown;
  switch (pathname) {
    case "/api/version":
      result = await context.version();
      break;
    case "/api/roadmap/deps":
      result = await project.deps({
        root: param(url, "root"),
        includeFinished: boolParam(url, "includeFinished"),
        limit: intParam(url, "limit", 200, 1, 200),
        snapshot: param(url, "snapshot"),
      });
      break;
    case "/api/roadmap/graph":
      result = await project.relationGraph({
        root: param(url, "root"),
        limit: intParam(url, "limit", 200, 1, 200),
      });
      break;
    case "/api/roadmap/timeline":
      result = await project.timeline({
        since: param(url, "since"),
        until: param(url, "until"),
        kind: param(url, "kind"),
        status: param(url, "status"),
        order: timelineOrder(url),
        limit: intParam(url, "limit", 50, 1, 200),
        offset: intParam(url, "offset", 0, 0),
        snapshot: param(url, "snapshot"),
      });
      break;
    case "/api/roadmap/structure":
      result = await project.roadmap.structure(
        url.searchParams.get("root") || null,
        {
          fields: roadmapFields(url),
          status: param(url, "status"),
          hide: param(url, "hide"),
          kind: param(url, "kind"),
          query: param(url, "q"),
          ready: boolParam(url, "ready"),
          blocked: boolParam(url, "blocked"),
          maxDepth: intParam(url, "maxDepth", Infinity, 0),
          limit: intParam(url, "limit", 50, 1, 200),
          offset: intParam(url, "offset", 0, 0),
          snapshot: param(url, "snapshot"),
        },
      );
      break;
    case "/api/tree": {
      const offset = intParam(url, "offset", 0, 0),
        limit = intParam(url, "limit", 5000, 1, 5000);
      const page = await project.tree(null, {
        limit,
        offset,
        fields: "row",
        withTotal: true,
      });
      if (Array.isArray(page)) throw new Error("Expected a paginated tree");
      result = { items: page.items, total: page.total, offset, limit };
      break;
    }
    case "/api/next":
      result = await project.next({ limit: intParam(url, "limit", 5, 1, 50) });
      break;
    case "/api/validate":
      result = await project.validate();
      break;
    default: {
      const match = /^\/api\/context\/([A-Za-z0-9-]+)$/.exec(pathname);
      if (!match) return false;
      result = await project.context(match[1]);
    }
  }
  send(res, 200, result);
  return true;
}
