import { validateTicketInput, buildTree, roadmapStructure, timeline, backfillCompletion, validateProject, searchProject, searchPage, contextFor } from './project-projections.ts';
export { buildTree, timeline, validateProject, searchProject, searchPage, contextFor } from './project-projections.ts';
export { SEARCH_TYPES } from "./keyword-search.ts";
import { TICKET_KINDS, workGraph, readinessOf, nextTickets, claimTicket, releaseTicket, finishTicket, withLock } from './workflow.js';
export { TICKET_KINDS } from './workflow.js';
import { attachDesignApi } from './design.js';
import { semanticStatus, updateIndex, semanticSearch, hybridSearch, similarTickets, similarToText } from './semantic.js';
import { attachChecklistApi } from './checklists.js';
import { attachBlueprintApi } from './blueprints.js';
import { decisionApi } from './decision-api.ts';
import { fieldsFor } from './fields.js';
import { dependencies } from './roadmap-deps.js';
export { dependencies } from './roadmap-deps.js';
import { relationGraph } from './relation-graph.js';
export { relationGraph } from './relation-graph.js';
export { DEFAULT_COMPONENT_KINDS, normalizeSchema } from './design.js';

export { DEFAULT_STATUSES, RELATION_TYPES } from './planning-types.ts';
export { PlanError, NotFoundError, ValidationError, CycleError, ConflictError, UnsupportedSchemaVersionError, StorageError, OpenWorkError } from './errors.ts';
import { ticketKey } from './storage-primitives.ts';
export { uuidv7, deriveKey, ticketKey } from './storage-primitives.ts';
import { ticketApi } from './ticket-api.ts';
import { documentApi } from './document-api.ts';
import { commentApi, relationApi } from './comment-relation-api.ts';
export { _store } from './record-storage.ts';

import { loadProjectState, writeConfig, ticketRef, keysApi } from './project-config.ts';
export { initProject, findProject } from './project-config.ts';

/** Keep JS project orchestration while the canonical configuration boundary is typed. */
export async function openProject(options = {}) {
  const p = await loadProjectState(options);
  p.ticketKey = t => ticketKey(p, t);
  p.resolveTicket = ref => ticketRef(p, ref);
  p.keys = keysApi(p, withLock);
  p.tickets = ticketApi(p, {
    validate: validateTicketInput,
    lock: (id, fn) => withLock(p, id, fn),
    template: kind => p.blueprints?.template?.(kind),
    graph: () => workGraph(p),
    readiness: readinessOf,
    rollup: async id => (await buildTree(p,id))[0].rollup,
    settle: ticket => p.decisions?.settle?.(ticket)
  }); p.documents = documentApi(p, (id, fn) => withLock(p, id, fn)); p.comments = commentApi(p, id => p.tickets.get(id)); p.relations = relationApi(p, (id, fn) => withLock(p, id, fn));
  p.validate = () => validateProject(p);
  p.search = (query, options) => searchProject(p, query, options);
  p.searchPage = (query, options) => searchPage(p, query, options);
  p.context = (id, options) => contextFor(p, id, options);
  p.tree = (id, options) => {
    const delegated=options&&(options.fields==='plan'||options.status!==undefined||options.hide!==undefined||options.kind!==undefined||options.query!==undefined||options.ready!==undefined||options.blocked!==undefined||options.snapshot!==undefined);
    if(!delegated)return buildTree(p,id,options);
    return roadmapStructure(p,id,options).then(page=>options.withTotal?page:page.items);
  };
  p.timeline = options => timeline(p, options);
  p.deps = options => dependencies(p, options);
  p.relationGraph = options => relationGraph(p, options);
  p.roadmap = {
    deps: p.deps,
    backfillCompletion: options => backfillCompletion(p, options),
    structure: (id, options) => roadmapStructure(p, id, options),
  };
  attachDesignApi(p); p.saveConfig = config => writeConfig(p, config);
  attachChecklistApi(p); attachBlueprintApi(p); p.decisions = decisionApi(p, (id, fn) => withLock(p, id, fn)); p.fields = kind => fieldsFor(kind ?? 'task', p.config);
  p.semantic = { status: o => semanticStatus(p, o), update: o => updateIndex(p, o), rebuild: o => updateIndex(p, { ...o, rebuild: true }), search: (q, o) => semanticSearch(p, q, o), hybrid: (q, o) => hybridSearch(p, q, o), similar: (id, o) => similarTickets(p, id, o), similarText: (t, o) => similarToText(p, t, o) };
  p.next = options => nextTickets(p, options);
  p.claim = (id, options) => claimTicket(p, id, options);
  p.release = (id, options) => releaseTicket(p, id, options);
  p.finish = (id, options) => finishTicket(p, id, options);
  return p;
}
