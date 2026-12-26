import { createHash } from "node:crypto";
import type { Project } from "./project-api-types.ts";
import type { ScopedHttpRoute } from "./http-read-routes.ts";
import { errorResponse, intParam, send } from "./http-transport.ts";
import { ValidationError } from "./errors.ts";
import {
  type KeywordSearchHit,
  type KeywordSearchType,
  SEARCH_TYPES,
} from "./keyword-search.ts";
import type { SearchHit } from "./semantic-read-types.ts";

type Hit = KeywordSearchHit | SearchHit;
type SearchResult = {
  mode: "keyword" | "hybrid" | "semantic";
  fallbackReason?: string | null;
  generation?: unknown;
  hits: Hit[] | null;
};
function searchTypes(url: URL): KeywordSearchType[] {
  return (url.searchParams.get("types") || "").split(",").map((x) => x.trim())
    .filter(Boolean).map((value) => {
      const type = SEARCH_TYPES.find((x) => x === value);
      if (type === undefined) {
        throw new ValidationError(`Unknown search type: ${value}`);
      }
      return type;
    });
}
async function enrichHits(
  project: Project,
  hits: readonly Hit[],
  hideScore = false,
): Promise<SearchHit[]> {
  if (!hits.length) return [];
  const byId = new Map(
    (await project.tickets.list({ limit: Infinity })).map((t) => [t.id, t]),
  );
  return hits.map((hit) => {
    // Strip internal paths and rank from both keyword and optional semantic
    // projections. Semantic scores are not exposed by the browser search API.
    const { path: _path, rank: _rank, ...h } = hit;
    const row: SearchHit = { ...h };
    if (hideScore) delete row.score;
    if (row.type === "ticket") {
      const t = byId.get(row.id),
        parent = t?.parentId ? byId.get(t.parentId) : undefined;
      return {
        ...row,
        key: row.key ?? project.ticketKey(t),
        status: t?.status,
        kind: t?.kind,
        parent: parent
          ? {
            id: parent.id,
            key: project.ticketKey(parent),
            title: parent.title,
          }
          : null,
      };
    }
    if (row.type === "comment") {
      const t = typeof row.ticketId === "string"
        ? byId.get(row.ticketId)
        : undefined;
      return {
        ...row,
        ticket: t
          ? {
            id: t.id,
            key: project.ticketKey(t),
            title: t.title,
            status: t.status,
          }
          : null,
      };
    }
    return row;
  });
}
export async function dispatchSearchRoute(
  { method, pathname, url, context, res }: ScopedHttpRoute,
): Promise<boolean> {
  const project = context.project;
  if (method === "POST" && pathname === "/api/index/update") {
    context.enableIndex();
    send(res, 202, { started: true });
    return true;
  }
  if (method !== "GET") return false;
  if (pathname === "/api/search/status") {
    send(res, 200, {
      ...await project.semantic.status(),
      indexing: context.indexing || undefined,
    });
    return true;
  }
  const similar = /^\/api\/tickets\/([A-Za-z0-9-]+)\/similar$/.exec(pathname);
  if (similar) {
    try {
      send(res, 200, {
        available: true,
        items: await project.semantic.similar(similar[1], {
          limit: intParam(url, "limit", 5, 1, 20),
        }),
      });
    } catch (error) {
      const { value } = errorResponse(error, [project.root]);
      if (
        ["SEMANTIC_UNAVAILABLE", "NOT_INDEXED"].includes(value.code) ||
        /not been built|not indexed/i.test(value.error)
      ) {
        send(res, 200, { available: false, reason: value.error, items: [] });
      } else throw error;
    }
    return true;
  }
  if (pathname !== "/api/search") return false;
  const mode = url.searchParams.get("mode"), types = searchTypes(url);
  const query = url.searchParams.get("q") ?? "";
  if (mode === "semantic" || mode === "hybrid") {
    const q = query.trim();
    if (!q) throw new ValidationError("Search query is required");
    let result: SearchResult;
    if (mode === "semantic") {
      try {
        result = {
          mode: "semantic",
          ...await project.semantic.search(q, { types, limit: 200 }),
        };
      } catch (error) {
        result = {
          mode: "keyword",
          fallbackReason: errorResponse(error, [project.root]).value.error,
          hits: null,
        };
      }
    } else result = await project.semantic.hybrid(q, { types });
    const hits = result.hits ?? await project.search(q, { types });
    const snapshot = createHash("sha256").update(
      `${result.mode}|${result.generation}|${
        hits.map((h) => h.type + ":" + h.id).join(",")
      }`,
    ).digest("hex").slice(0, 16);
    const want = url.searchParams.get("snapshot");
    if (want && want !== snapshot) {
      send(res, 409, {
        error:
          "Search results changed since the first page; restart from the first page",
        code: "STALE_SEARCH",
      });
      return true;
    }
    const offset = intParam(url, "offset", 0, 0),
      limit = intParam(url, "limit", 20, 1, 100);
    const items = await enrichHits(
      project,
      hits.slice(offset, offset + limit),
      true,
    );
    send(res, 200, {
      query: q,
      mode: result.mode,
      fallbackReason: result.fallbackReason,
      items,
      total: hits.length,
      offset,
      limit,
      nextOffset: offset + items.length < hits.length
        ? offset + items.length
        : null,
      snapshot,
    });
  } else {
    const page = await project.searchPage(query, {
      offset: intParam(url, "offset", 0, 0),
      limit: intParam(url, "limit", 20, 1, 100),
      types,
      snapshot: url.searchParams.get("snapshot") || undefined,
    });
    send(res, 200, {
      ...page,
      mode: "keyword",
      items: await enrichHits(project, page.items),
    });
  }
  return true;
}
