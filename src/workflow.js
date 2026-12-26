import { claimTicketFrom, releaseTicketFrom, finishTicketFrom } from './workflow-api.ts';
export { withLock } from './checkout-lock.ts';
import { designModel } from './design.js';
import { claimsElsewhere } from './claims.js';
import { nextTicketsFrom } from './next-ranking.ts';
import { buildWorkGraph } from './work-graph.ts';
export { isFinished, readinessOf } from './work-graph.ts';

export { TICKET_KINDS, PRIORITY_RANK } from './planning-types.ts';

/** Load canonical project records, then use the pure shared graph. */
export async function workGraph(p) {
  const tickets = await p.tickets.list({ limit: Infinity });
  const relations = await p.relations.list();
  return buildWorkGraph(tickets, relations, await designModel(p, tickets));
}

/** Shared typed ranker; the legacy IO modules provide the narrow loader. */
export async function nextTickets(p, options) {
  return nextTicketsFrom({
    graph: () => workGraph(p),
    resolveTicket: ref => p.resolveTicket(ref),
    claimsElsewhere: async now => new Set((await claimsElsewhere(p, now)).keys()),
    ticketKey: ticket => p.ticketKey ? p.ticketKey(ticket) : null,
  }, options);
}

function workflowHost(p) {
  return {root:p.root,resolveTicket:ref=>p.resolveTicket(ref),tickets:p.tickets,comments:p.comments,graph:()=>workGraph(p),next:options=>nextTickets(p,options)};
}
export const claimTicket = (p,id,options) => claimTicketFrom(workflowHost(p),id,options);
export const releaseTicket = (p,id,options) => releaseTicketFrom(workflowHost(p),id,options);
export const finishTicket = (p,id,options) => finishTicketFrom(workflowHost(p),id,options);
