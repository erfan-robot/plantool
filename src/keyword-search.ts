import { PlanError, ValidationError } from "./errors.ts";
import { hash } from "./storage-primitives.ts";
import type { Ticket } from "./planning-types.ts";
import type { CommentRecord } from "./comment-relation-api.ts";
import type { DocumentKind, PlanningDocument } from "./document-api.ts";
import { DOCUMENT_FOLDERS } from "./project-config.ts";

export const SEARCH_TYPES = Object.freeze(
  ["ticket", "comment", "goal", "plan", "decision"] as const,
);
export type KeywordSearchType = typeof SEARCH_TYPES[number];
export interface KeywordSearchOptions {
  types?: readonly KeywordSearchType[];
}
export interface KeywordSearchPageOptions extends KeywordSearchOptions {
  offset?: number;
  limit?: number;
  snapshot?: string;
}

interface KeywordHitBase {
  id: string;
  title: string;
  rank: number;
  updatedAt: string;
  path: string;
  snippet: string;
}
export interface KeywordTicketHit extends KeywordHitBase {
  type: "ticket";
  key: string | null;
}
export interface KeywordCommentHit extends KeywordHitBase {
  type: "comment";
  ticketId: string;
}
const DOC_TYPE = {
  goals: "goal",
  plans: "plan",
  decisions: "decision",
} as const satisfies Record<DocumentKind, KeywordSearchType>;
export interface KeywordDocumentHit extends KeywordHitBase {
  type: typeof DOC_TYPE[DocumentKind];
  kind: DocumentKind;
}
export type KeywordSearchHit =
  | KeywordTicketHit
  | KeywordCommentHit
  | KeywordDocumentHit;
export interface KeywordSearchPage {
  query: string;
  items: KeywordSearchHit[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  snapshot: string;
}
export interface KeywordSearchHost {
  tickets(): Promise<Ticket[]>;
  comments(): Promise<CommentRecord[]>;
  documents(kind: DocumentKind): Promise<PlanningDocument[]>;
  ticketKey(ticket: Ticket): string | null;
  recordPath(
    folder: "tickets" | "comments" | DocumentKind,
    id: string,
    ext?: ".md",
  ): string;
}

function readOptions(
  options: KeywordSearchOptions,
): ReadonlySet<KeywordSearchType> | null {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ValidationError("Search options must be an object");
  }
  const { types } = options;
  if (types !== undefined && !Array.isArray(types)) {
    throw new ValidationError("types must be an array");
  }
  if (types) {
    for (const type of types) {
      if (!SEARCH_TYPES.includes(type)) {
        throw new ValidationError(`Unknown search type: ${String(type)}`);
      }
    }
  }
  return types?.length ? new Set(types) : null;
}

function rankText(
  q: string,
  words: readonly string[],
  title: unknown,
  body: unknown,
): number {
  const t = String(title ?? "").toLocaleLowerCase(),
    b = String(body ?? "").toLocaleLowerCase();
  if (t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (t.includes(q)) return 2;
  if (b.includes(q)) return 3;
  if (words.length > 1) {
    if (words.every((w) => t.includes(w))) return 4;
    if (words.every((w) => t.includes(w) || b.includes(w))) return 5;
  }
  return -1;
}

function snippet(q: string, text: unknown): string {
  const s = String(text ?? ""), at = s.toLocaleLowerCase().indexOf(q);
  if (at < 0) return s.slice(0, 160);
  let from = Math.max(0, at - 70);
  if (from > 0) {
    const sp = s.indexOf(" ", from);
    if (sp >= 0 && sp < at) from = sp + 1;
  }
  return (from > 0 ? "… " : "") + s.slice(from, at + q.length + 90);
}

/** Ranked search over Git-backed records; no optional index is required. */
export async function searchProjectFrom(
  host: KeywordSearchHost,
  query: string,
  options: KeywordSearchOptions = {},
): Promise<KeywordSearchHit[]> {
  const q = String(query ?? "").trim().toLocaleLowerCase();
  if (!q) throw new ValidationError("Search query is required");
  const wanted = readOptions(options);
  const hits: KeywordSearchHit[] = [];
  const words = [...new Set(q.split(/\s+/).filter((w) => w.length >= 2))];
  const tickets = await host.tickets(),
    titles = new Map(tickets.map((x) => [x.id, x.title]));
  const keyQuery = /^[a-z][a-z0-9]{1,9}-\d+$/.test(q) ? q : null;
  const idQuery = /^[0-9a-f-]{8,36}$/.test(q) ? q : null;
  if (!wanted || wanted.has("ticket")) {
    for (const t of tickets) {
      const k = host.ticketKey(t), id = t.id.toLocaleLowerCase();
      const r = keyQuery && k && k.toLocaleLowerCase() === keyQuery
        ? -0.5
        : idQuery && id.startsWith(idQuery)
        ? -0.25
        : rankText(q, words, t.title, t.description);
      if (r !== -1) {
        hits.push({
          id: t.id,
          type: "ticket",
          key: k,
          title: t.title,
          rank: r,
          updatedAt: t.updatedAt,
          path: host.recordPath("tickets", t.id),
          snippet: r < 3
            ? String(t.description ?? "").slice(0, 160)
            : snippet(q, t.description),
        });
      }
    }
  }
  if (!wanted || wanted.has("comment")) {
    for (const c of await host.comments()) {
      const r = rankText(q, words, "", c.body);
      if (r >= 0) {
        hits.push({
          id: c.id,
          type: "comment",
          ticketId: c.ticketId,
          title: `Comment on ${titles.get(c.ticketId) ?? c.ticketId}`,
          rank: r,
          updatedAt: c.createdAt,
          path: host.recordPath("comments", c.id),
          snippet: snippet(q, c.body),
        });
      }
    }
  }
  for (const kind of DOCUMENT_FOLDERS) {
    const type = DOC_TYPE[kind];
    if (wanted && !wanted.has(type)) continue;
    for (const d of await host.documents(kind)) {
      const r = rankText(q, words, d.title, d.body);
      if (r >= 0) {
        hits.push({
          id: d.id,
          type,
          kind,
          title: d.title,
          rank: r,
          updatedAt: d.updatedAt,
          path: host.recordPath(kind, d.id, ".md"),
          snippet: r < 3
            ? String(d.body ?? "").slice(0, 160)
            : snippet(q, d.body),
        });
      }
    }
  }
  const norm = (x: KeywordSearchHit) => String(x.title).toLocaleLowerCase();
  return hits.sort((a, b) =>
    a.rank - b.rank || norm(a).localeCompare(norm(b)) ||
    a.type.localeCompare(b.type) || a.id.localeCompare(b.id)
  );
}

/** One page of search results plus a snapshot token. Existing tokens use stable
 * record identities and update timestamps, not the derived presentation fields. */
export async function searchPageFrom(
  host: KeywordSearchHost,
  query: string,
  options: KeywordSearchPageOptions = {},
): Promise<KeywordSearchPage> {
  readOptions(options);
  const { offset = 0, limit = 20, types, snapshot } = options;
  if (!Number.isInteger(offset) || offset < 0) {
    throw new ValidationError("offset must be a non-negative integer");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError("limit must be an integer between 1 and 100");
  }
  if (snapshot !== undefined && typeof snapshot !== "string") {
    throw new ValidationError("snapshot must be a string");
  }
  const all = await searchProjectFrom(host, query, { types });
  const current = hash(
    all.map((x) => `${x.type}:${x.id}:${x.updatedAt}`).join("\n"),
  ).slice(0, 16);
  if (snapshot && snapshot !== current) {
    throw new PlanError(
      "Search results changed since the first page; restart from the first page",
      "STALE_SEARCH",
      { snapshot: current },
    );
  }
  const items = all.slice(offset, offset + limit);
  return {
    query: String(query).trim(),
    items,
    total: all.length,
    offset,
    limit,
    nextOffset: offset + items.length < all.length
      ? offset + items.length
      : null,
    snapshot: current,
  };
}
