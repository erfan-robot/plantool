import { dependenciesFrom } from './graph-projections.ts';
import { workGraph } from './workflow.js';

export function dependencies(p, options) {
  return dependenciesFrom({
    graph: () => workGraph(p),
    resolveTicket: ref => p.resolveTicket(ref),
    ticketKey: ticket => p.ticketKey(ticket),
  }, options);
}
