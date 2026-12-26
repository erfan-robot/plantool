import { PlanError, ValidationError } from "./errors.ts";
import { hash, validIsoDate } from "./storage-primitives.ts";
import { listOption, roadmapPageOptions } from "./roadmap-structure.ts";
import {
  type RoadmapPage,
  type Ticket,
  TICKET_KINDS,
  type TimelineItem,
  type TimelineOptions,
} from "./planning-types.ts";
import type { TicketVersion } from "./ticket-api.ts";

/** Read-only history deliberately accepts legacy outcome text and invalid date
 * strings; the full versioned ticket decoder still guards every mutation. */
export interface TimelineTicket {
  id: string;
  number?: number;
  title: string;
  status: string;
  kind?: string;
  parentId?: string | null;
  updatedAt: string;
  completedAt?: string;
  completedAtSource?: string;
  outcome?: unknown;
}
export interface TimelineHost {
  tickets(): Promise<TimelineTicket[]>;
  ticketKey(ticket: TimelineTicket): string | null;
}

export interface CompletionBackfillOptions {
  dryRun?: boolean;
}
export interface CompletionBackfillItem {
  id: string;
  key: string | null;
  completedAt: string;
}
export interface CompletionBackfillSkipped {
  id: string;
  key: string | null;
  reason: "invalid-updatedAt";
}
export interface CompletionBackfillResult {
  dryRun: boolean;
  candidates: number;
  changed: number;
  skipped: CompletionBackfillSkipped[];
  items: CompletionBackfillItem[];
}
export interface CompletionBackfillHost extends TimelineHost {
  lock<T>(name: string, fn: () => Promise<T>): Promise<T>;
  getVersioned(id: string): Promise<TicketVersion>;
  writeTicket(ticket: Ticket, expectedRevision: string): Promise<void>;
}

function boundedOutcome(source: unknown): TimelineItem["outcome"] {
  if (typeof source === "string") return { summary: source.slice(0, 240) };
  if (!source || typeof source !== "object") return {};
  const record = source as Record<string, unknown>;
  const out: TimelineItem["outcome"] = {};
  if (typeof record.summary === "string") {
    out.summary = record.summary.slice(0, 240);
  }
  if (Array.isArray(record.changedFiles)) {
    out.changedFiles = record.changedFiles.slice(0, 10).map((x) =>
      String(x).slice(0, 160)
    );
  }
  return out;
}

function bound(value: unknown, end = false): number {
  if (value === undefined) return end ? Infinity : -Infinity;
  if (!validIsoDate(value, true)) {
    throw new ValidationError(
      `${end ? "until" : "since"} must be a valid ISO date or date-time`,
    );
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(value + "T00:00:00.000Z") + (end ? 86_400_000 - 1 : 0);
  }
  return Date.parse(value);
}

/** Paginated completion history. Legacy done tickets use updatedAt until explicitly backfilled. */
export async function timelineFrom(
  host: TimelineHost,
  options: TimelineOptions = {},
): Promise<RoadmapPage<TimelineItem>> {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ValidationError("Timeline options must be an object");
  }
  const {
    since,
    until,
    kind,
    kinds,
    status,
    order = "asc",
    limit,
    offset,
    snapshot,
  } = options;
  const page = roadmapPageOptions({ limit, offset, snapshot });
  if (
    status !== undefined &&
    listOption(status, "status").some((s) => s !== "done")
  ) {
    throw new ValidationError(
      "Roadmap timeline supports status done only; cancelled tickets are not timeline entries",
    );
  }
  if (order !== "asc" && order !== "desc") {
    throw new ValidationError("order must be 'asc' or 'desc'");
  }
  const start = bound(since), end = bound(until, true);
  if (start > end) {
    throw new ValidationError("since must be at or before until");
  }
  const selectedKinds = listOption(kinds ?? kind, "kind");
  const invalidKind = selectedKinds.find((k) =>
    !TICKET_KINDS.some((known) => known === k)
  );
  if (invalidKind) {
    throw new ValidationError(`Unknown ticket kind: ${invalidKind}`);
  }
  const tickets = await host.tickets(),
    allById = new Map(tickets.map((t) => [t.id, t]));
  const rows: TimelineItem[] = tickets.filter((t) => t.status === "done").map(
    (t) => {
      const parent = t.parentId ? allById.get(t.parentId) : null;
      return {
        id: t.id,
        key: host.ticketKey(t),
        title: t.title,
        kind: t.kind ?? "task",
        status: "done",
        completedAt: t.completedAt ?? t.updatedAt,
        completionSource: t.completedAtSource === "updatedAt" || !t.completedAt
          ? "updatedAt"
          : "recorded",
        parentId: t.parentId ?? null,
        parentKey: parent ? host.ticketKey(parent) : null,
        parentTitle: parent?.title ?? null,
        outcome: boundedOutcome(t.outcome),
      };
    },
  );
  const filtered = rows.filter((r) =>
    (!selectedKinds.length || selectedKinds.includes(r.kind)) &&
    Date.parse(r.completedAt) >= start && Date.parse(r.completedAt) <= end
  );
  const direction = order === "asc" ? 1 : -1;
  filtered.sort((a, b) =>
    direction * (Date.parse(a.completedAt) - Date.parse(b.completedAt)) ||
    direction * a.id.localeCompare(b.id)
  );
  const current = hash(
    `${JSON.stringify(filtered)}:${
      JSON.stringify({
        since: since ?? null,
        until: until ?? null,
        kinds: selectedKinds,
        order,
      })
    }`,
  ).slice(0, 16);
  if (page.snapshot && page.snapshot !== current) {
    throw new PlanError(
      "Roadmap changed since the first page; restart from the first page",
      "STALE_ROADMAP",
      { snapshot: current },
    );
  }
  const items = filtered.slice(page.offset, page.offset + page.limit);
  return {
    items,
    total: filtered.length,
    offset: page.offset,
    limit: page.limit,
    nextOffset: page.offset + items.length < filtered.length
      ? page.offset + items.length
      : null,
    snapshot: current,
  };
}

/** Backfill only missing completion dates. Lock per ticket and re-read its revision
 * after acquiring the lock; no unrelated changes or updatedAt are overwritten. */
export async function backfillCompletionFrom(
  host: CompletionBackfillHost,
  options: CompletionBackfillOptions = {},
): Promise<CompletionBackfillResult> {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ValidationError("Completion backfill options must be an object");
  }
  const { dryRun = false } = options;
  if (typeof dryRun !== "boolean") {
    throw new ValidationError("dryRun must be a boolean");
  }
  return host.lock("roadmap-completion-backfill", async () => {
    const candidates = (await host.tickets()).filter((t) =>
      t.status === "done" && !t.completedAt
    );
    const changed: CompletionBackfillItem[] = [],
      skipped: CompletionBackfillSkipped[] = [];
    const item = (
      ticket: TimelineTicket,
      timestamp: string,
    ): CompletionBackfillItem => ({
      id: ticket.id,
      key: host.ticketKey(ticket),
      completedAt: timestamp,
    });
    const skip = (ticket: TimelineTicket) =>
      skipped.push({
        id: ticket.id,
        key: host.ticketKey(ticket),
        reason: "invalid-updatedAt",
      });
    if (!dryRun) {
      for (const candidate of candidates) {
        await host.lock(`ticket-write-${candidate.id}`, async () => {
          const { ticket, revision } = await host.getVersioned(candidate.id);
          if (ticket.status !== "done" || ticket.completedAt) return;
          const timestamp = ticket.updatedAt;
          if (!validIsoDate(timestamp)) {
            skip(ticket);
            return;
          }
          await host.writeTicket({
            ...ticket,
            completedAt: timestamp,
            completedAtSource: "updatedAt",
          }, revision);
          changed.push(item(ticket, timestamp));
        });
      }
    }
    const items: CompletionBackfillItem[] = [];
    if (dryRun) {
      for (const ticket of candidates) {
        if (validIsoDate(ticket.updatedAt)) {
          items.push(item(ticket, ticket.updatedAt));
        } else skip(ticket);
      }
    }
    return {
      dryRun,
      candidates: candidates.length,
      changed: changed.length,
      skipped,
      items: dryRun ? items : changed,
    };
  });
}
