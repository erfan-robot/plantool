import { CycleError, ValidationError } from "./errors.ts";
import type { Assignee, Status, Ticket, TicketKind } from "./planning-types.ts";
import type { BlueprintExpected } from "./blueprints.ts";
import type { ChecklistCoverage, ChecklistItemState } from "./checklists.ts";
import type { DecisionEvaluation } from "./decision-api.ts";
import type { ResolvedCodePlan } from "./design-diagnostics.ts";
import type {
  CommentRecord,
  RelationshipRecord,
} from "./comment-relation-api.ts";
import type { DocumentKind, PlanningDocument } from "./document-api.ts";
import { DOCUMENT_FOLDERS, type ProjectChecks } from "./project-config.ts";
import { descendants } from "./ticket-api.ts";

export interface ContextOptions {
  budget?: number;
}
const BRIEF_FIELDS = [
  "why",
  "acceptance",
  "todos",
  "files",
  "size",
  "assumptions",
  "evaluation",
  "refs",
  "outcome",
  "repro",
  "risks",
  "createdBy",
] as const;
type BriefMetadata = Partial<Pick<Ticket, typeof BRIEF_FIELDS[number]>>;
export interface ContextTicketBrief extends BriefMetadata {
  id: string;
  key: string | null;
  title: string;
  kind: TicketKind;
  status: Status;
  priority: string;
  parentId: string | null;
  description: string;
}
export interface ContextTicket extends ContextTicketBrief {
  assignee: Assignee | null;
}
export interface ContextDocument {
  id: string;
  type: DocumentKind;
  title: string;
  path: string;
}
export interface ContextChecklistItem {
  id: string;
  title: string;
  state: ChecklistItemState;
  optional?: boolean;
  ticket?: string;
  reason?: string;
}
export interface ContextChecklist {
  name?: string;
  missing: string[];
  undecided: string[];
  items: ContextChecklistItem[];
}
export interface ContextReadiness {
  ready: boolean;
  reasons: string[];
}
export interface ContextOmissions {
  comments: number;
  relationships: number;
  documents: number;
  ancestors: number;
  descendants: number;
  descriptionBytes: number;
  titleBytes?: number;
  codePlanTypes?: number;
  codePlan?: true;
}
interface ContextContent {
  readiness: ContextReadiness;
  checks?: ProjectChecks;
  ticket: ContextTicket;
  codePlan: ResolvedCodePlan | null;
  decision?: DecisionEvaluation;
  expected?: { missing: { field: string; hint: string; flag: string }[] };
  checklist?: ContextChecklist | null;
  ancestors: ContextTicketBrief[];
  descendants: ContextTicketBrief[];
  relationships: (RelationshipRecord & { path: string })[];
  comments: (CommentRecord & { path: string })[];
  documents: ContextDocument[];
  sources: { ticket: string; ancestors: string[] };
}
export interface ContextPacket extends ContextContent {
  omitted: ContextOmissions;
  truncated: boolean;
  budget: number;
  fullBytes: number;
}
export interface ContextHost {
  checks?(): Promise<ProjectChecks | undefined>;
  resolveTicket(ref: string): Promise<string>;
  getTicket(id: string): Promise<Ticket>;
  tickets(): Promise<Ticket[]>;
  relationships(id: string): Promise<RelationshipRecord[]>;
  comments(id: string): Promise<CommentRecord[]>;
  documents(kind: DocumentKind): Promise<PlanningDocument[]>;
  ticketKey(ticket: Ticket): string | null;
  recordPath(
    folder: DocumentKind | "tickets" | "relationships" | "comments",
    id: string,
    ext?: ".md",
  ): string;
  readiness(ticket: Ticket): Promise<ContextReadiness>;
  resolvedCodePlan(ticket: Ticket): Promise<ResolvedCodePlan | null>;
  decision(id: string): Promise<DecisionEvaluation>;
  expected(id: string): Promise<BlueprintExpected>;
  checklist(id: string): Promise<ChecklistCoverage>;
}
const encoder = new TextEncoder();
const utf8Bytes = (s: string) => encoder.encode(s).length;
const packetBytes = (packet: ContextPacket) =>
  utf8Bytes(JSON.stringify(packet, null, 2));

function brief(host: ContextHost, x: Ticket): ContextTicketBrief {
  const metadata = Object.fromEntries(
    BRIEF_FIELDS.filter((k) => x[k] !== undefined).map((k) => [k, x[k]]),
  ) as BriefMetadata;
  return {
    id: x.id,
    key: host.ticketKey(x),
    title: x.title,
    kind: x.kind ?? "task",
    status: x.status,
    priority: x.priority,
    parentId: x.parentId,
    description: x.description ?? "",
    ...metadata,
  };
}
function projectChecklist(c: ChecklistCoverage): ContextChecklist {
  return {
    name: c.checklist?.name,
    missing: c.missing,
    undecided: c.undecided,
    items: c.items.map((i) => ({
      id: i.id,
      title: i.title,
      state: i.state,
      optional: i.optional || undefined,
      ticket: i.ticket?.key ?? i.ticket?.id,
      reason: i.reason,
    })),
  };
}

/** Bounded, deterministic context from authoritative records. The size contract is
 * UTF-8 bytes of the pretty-printed JSON; never return a packet larger than budget.
 * A budget that cannot fit the remaining fixed metadata fails with VALIDATION. */
export async function contextFrom(
  host: ContextHost,
  ref: string,
  options: ContextOptions = {},
): Promise<ContextPacket> {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new ValidationError("Context options must be an object");
  }
  const { budget: max = 24000 } = options;
  if (!Number.isSafeInteger(max) || max < 512) {
    throw new ValidationError(
      "Context budget must be an integer of at least 512 bytes",
    );
  }
  const id = await host.resolveTicket(ref),
    ticket = await host.getTicket(id),
    all = await host.tickets();
  const map = new Map(all.map((x) => [x.id, x])),
    ancestors: Ticket[] = [],
    seen = new Set([id]);
  let cur = ticket.parentId;
  while (cur) {
    if (seen.has(cur)) {
      throw new CycleError("Existing parent cycle detected", { id: cur });
    }
    seen.add(cur);
    const parent = map.get(cur);
    if (!parent) break;
    ancestors.push(parent);
    cur = parent.parentId;
  }
  ancestors.reverse();
  const children = descendants(all, id), selectedDesc = children.slice(0, 20);
  const rel = (await host.relationships(id)).map((x) => ({
    ...x,
    path: host.recordPath("relationships", x.id),
  }));
  const comments = (await host.comments(id)).map((x) => ({
    ...x,
    path: host.recordPath("comments", x.id),
  }));
  const docs: ContextDocument[] = [];
  for (const kind of DOCUMENT_FOLDERS) {
    for (const d of await host.documents(kind)) {
      if (
        (d.links ?? []).includes(id) || d.body.includes(id) ||
        d.title.toLowerCase().includes(ticket.title.toLowerCase())
      ) {
        docs.push({
          id: d.id,
          type: kind,
          title: d.title,
          path: host.recordPath(kind, d.id, ".md"),
        });
      }
    }
  }
  const ready = await host.readiness(ticket);
  const checks = await host.checks?.();
  const packet: ContextContent = {
    readiness: { ready: ready.ready, reasons: ready.reasons },
    ...(checks ? { checks: { ...checks } } : {}),
    ticket: {
      ...brief(host, ticket),
      kind: ticket.kind ?? "task",
      assignee: ticket.assignee ?? null,
    },
    codePlan: await host.resolvedCodePlan(ticket),
    decision: ticket.kind === "decision"
      ? await host.decision(ticket.id)
      : ticket.kind === "option" && ticket.parentId
      ? await host.decision(ticket.parentId).catch(() => undefined)
      : undefined,
    expected: await host.expected(ticket.id).then((e) =>
      e.missing.length
        ? {
          missing: e.items.filter((i) => !i.filled && !i.optional).map((i) => ({
            field: i.field,
            hint: i.hint,
            flag: i.flag,
          })),
        }
        : undefined
    ),
    checklist: ticket.checklist
      ? await host.checklist(ticket.id).then(projectChecklist).catch(() => null)
      : undefined,
    ancestors: ancestors.map((x) => brief(host, x)),
    descendants: selectedDesc.map((x) => brief(host, x)),
    relationships: rel,
    comments,
    documents: docs,
    sources: {
      ticket: host.recordPath("tickets", id),
      ancestors: ancestors.map((x) => host.recordPath("tickets", x.id)),
    },
  };
  const omitted: ContextOmissions = {
    comments: 0,
    relationships: 0,
    documents: 0,
    ancestors: 0,
    descendants: children.length - selectedDesc.length,
    descriptionBytes: 0,
  };
  let fullBytes = 0;
  const result = (): ContextPacket => ({
    ...packet,
    omitted,
    truncated: Object.values(omitted).some((v) =>
      v === true || (typeof v === "number" && v > 0)
    ),
    budget: max,
    fullBytes,
  });
  const size = () => packetBytes(result());
  // Size the initial packet to a fixed point (fullBytes itself contributes digits).
  for (let n = size(); n !== fullBytes; n = size()) fullBytes = n;

  // Remove tails in historical order, keeping the maximum fitting prefix.
  // Search by retained count rather than serializing once per removed record.
  function trimList<
    K extends
      | "comments"
      | "documents"
      | "descendants"
      | "ancestors"
      | "relationships",
  >(key: K) {
    if (size() <= max || !packet[key].length) return;
    const original = packet[key],
      initial = omitted[key],
      sources = packet.sources.ancestors;
    const set = (n: number) => {
      packet[key] = original.slice(0, n) as ContextContent[K];
      omitted[key] = initial + original.length - n;
      if (key === "ancestors") packet.sources.ancestors = sources.slice(0, n);
    };
    set(0);
    if (size() > max) return;
    let low = 0, high = original.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      set(mid);
      if (size() <= max) low = mid;
      else high = mid - 1;
    }
    set(low);
  }
  for (
    const key of [
      "comments",
      "documents",
      "descendants",
      "ancestors",
      "relationships",
    ] as const
  ) trimList(key);

  if (size() > max && packet.ticket.description) {
    const original = packet.ticket.description, points = Array.from(original);
    const set = (n: number) => {
      const prefix = points.slice(0, n).join("");
      packet.ticket.description = n === points.length
        ? original
        : n
        ? prefix + "…"
        : "";
      omitted.descriptionBytes = utf8Bytes(original) - utf8Bytes(prefix);
    };
    set(0);
    if (size() <= max) {
      let low = 0, high = points.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        set(mid);
        if (size() <= max) low = mid;
        else high = mid - 1;
      }
      set(low);
    }
  }
  // Only shorten a genuinely long title; keep its first 64 characters if possible.
  if (size() > max && Array.from(packet.ticket.title).length > 64) {
    const original = packet.ticket.title,
      prefix = Array.from(original).slice(0, 64).join("");
    packet.ticket.title = prefix + "…";
    omitted.titleBytes = utf8Bytes(original) - utf8Bytes(prefix);
  }
  if (
    size() > max && packet.codePlan?.types &&
    Object.keys(packet.codePlan.types).length
  ) {
    omitted.codePlanTypes = Object.keys(packet.codePlan.types).length;
    packet.codePlan = { ...packet.codePlan, types: {} };
  }
  if (size() > max && packet.codePlan) {
    packet.codePlan = null;
    omitted.codePlan = true;
  }
  const measured = size();
  if (measured > max) {
    let minimumBytes = measured;
    for (
      let n = measured + String(minimumBytes).length - String(max).length;
      n !== minimumBytes;
      n = measured + String(minimumBytes).length - String(max).length
    ) minimumBytes = n;
    throw new ValidationError(
      `Context budget ${max} bytes is too small for essential metadata; use at least ${minimumBytes} bytes`,
      { budget: max, minimumBytes, fullBytes },
    );
  }
  return result();
}
