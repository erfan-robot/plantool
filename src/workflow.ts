// Canonical integration boundary for graph loading, ranking and workflow IO.
import { designModel } from "./design-api.ts";
import type { DesignModel } from "./design-model.ts";
import { claimsElsewhere } from "./shared-claims.ts";
import { type NextOptions, nextTicketsFrom } from "./next-ranking.ts";
import { buildWorkGraph, type WorkGraph } from "./work-graph.ts";
import {
  type ClaimOptions,
  claimTicketFrom,
  type FinishOptions,
  finishTicketFrom,
  type ReleaseOptions,
  releaseTicketFrom,
  type WorkflowHost,
} from "./workflow-api.ts";
import { dependenciesFrom, relationGraphFrom } from "./graph-projections.ts";
import type {
  DependencyOptions,
  RelationGraphOptions,
  Ticket,
} from "./planning-types.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { CommentApi, RelationshipApi } from "./comment-relation-api.ts";
import type { DesignApi } from "./design-api.ts";

export { withLock } from "./checkout-lock.ts";
export { isFinished, readinessOf } from "./work-graph.ts";
export { PRIORITY_RANK, TICKET_KINDS } from "./planning-types.ts";

export interface GraphProject {
  tickets: Pick<TicketApi, "list">;
  relations: Pick<RelationshipApi, "list">;
}
export interface WorkGraphProject extends GraphProject {
  components: Pick<DesignApi["components"], "list">;
  types: Pick<DesignApi["types"], "list">;
  contracts: Pick<DesignApi["contracts"], "list">;
}
export interface GraphRefProject extends GraphProject {
  resolveTicket(ref: string): Promise<string>;
  ticketKey(ticket: Ticket): string | null;
}
export interface NextProject extends WorkGraphProject {
  root: string;
  resolveTicket(ref: string): Promise<string>;
  ticketKey?(ticket: Ticket): string | null;
}
export interface WorkflowProject extends NextProject {
  tickets: Pick<TicketApi, "list" | "getVersioned" | "update">;
  comments: Pick<CommentApi, "add">;
}

/** Load canonical project records, then use the pure shared graph. */
export async function workGraph(
  p: WorkGraphProject,
): Promise<WorkGraph<DesignModel>> {
  const tickets = await p.tickets.list({ limit: Infinity });
  const relations = await p.relations.list();
  return buildWorkGraph(tickets, relations, await designModel(p, tickets));
}

export function nextTickets(p: NextProject, options?: NextOptions) {
  return nextTicketsFrom({
    graph: () => workGraph(p),
    resolveTicket: (ref) => p.resolveTicket(ref),
    claimsElsewhere: async (now) =>
      new Set((await claimsElsewhere(p, now)).keys()),
    ticketKey: (ticket) => p.ticketKey ? p.ticketKey(ticket) : null,
  }, options);
}

function workflowHost(p: WorkflowProject): WorkflowHost {
  return {
    root: p.root,
    resolveTicket: (ref) => p.resolveTicket(ref),
    tickets: p.tickets,
    comments: p.comments,
    graph: () => workGraph(p),
    next: (options) => nextTickets(p, options),
  };
}
export const claimTicket = (
  p: WorkflowProject,
  id: string,
  options: ClaimOptions,
) => claimTicketFrom(workflowHost(p), id, options);
export const releaseTicket = (
  p: WorkflowProject,
  id: string,
  options?: ReleaseOptions,
) => releaseTicketFrom(workflowHost(p), id, options);
export const finishTicket = (
  p: WorkflowProject,
  id: string,
  options?: FinishOptions,
) => finishTicketFrom(workflowHost(p), id, options);

export function dependencies(
  p: WorkGraphProject & GraphRefProject,
  options?: DependencyOptions,
) {
  return dependenciesFrom({
    graph: () => workGraph(p),
    resolveTicket: (ref) => p.resolveTicket(ref),
    ticketKey: (ticket) => p.ticketKey(ticket),
  }, options);
}
export function relationGraph(
  p: GraphRefProject,
  options?: RelationGraphOptions,
) {
  return relationGraphFrom({
    tickets: () => p.tickets.list({ limit: Infinity }),
    relations: () => p.relations.list(),
    resolveTicket: (ref) => p.resolveTicket(ref),
    ticketKey: (ticket) => p.ticketKey(ticket),
  }, options);
}
