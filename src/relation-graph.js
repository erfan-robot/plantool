import { relationGraphFrom } from './graph-projections.ts';

export function relationGraph(p, options) {
  return relationGraphFrom({
    tickets: () => p.tickets.list({ limit: Infinity }),
    relations: () => p.relations.list(),
    resolveTicket: ref => p.resolveTicket(ref),
    ticketKey: ticket => p.ticketKey(ticket),
  }, options);
}
