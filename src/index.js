import { contextFrom } from "./agent-context.ts";
import { searchProjectFrom, searchPageFrom } from "./keyword-search.ts";
export { SEARCH_TYPES } from "./keyword-search.ts";
import { buildTreeFrom, roadmapStructureFrom } from "./roadmap-structure.ts";
import { timelineFrom, backfillCompletionFrom } from "./roadmap-timeline.ts";
import fs from 'node:fs/promises';
import path from 'node:path';
import { TICKET_KINDS, workGraph, readinessOf, nextTickets, claimTicket, releaseTicket, finishTicket, withLock } from './workflow.js';
export { TICKET_KINDS } from './workflow.js';
import { attachDesignApi, validateCodePlanShape, resolvedCodePlan } from './design.js';
import { semanticStatus, updateIndex, semanticSearch, hybridSearch, similarTickets, similarToText } from './semantic.js';
import { attachChecklistApi } from './checklists.js';
import { attachBlueprintApi } from './blueprints.js';
import { validatePlanningFields } from './decision-model.ts';
import { decisionApi } from './decision-api.ts';
import { fieldsFor } from './fields.js';
import { dependencies } from './roadmap-deps.js';
export { dependencies } from './roadmap-deps.js';
import { relationGraph } from './relation-graph.js';
export { relationGraph } from './relation-graph.js';
export { DEFAULT_COMPONENT_KINDS, normalizeSchema } from './design.js';

import { DEFAULT_STATUSES, RELATION_TYPES } from './planning-types.ts';
export { DEFAULT_STATUSES, RELATION_TYPES } from './planning-types.ts';
import { PlanError, NotFoundError, ValidationError, CycleError, ConflictError } from './errors.ts';
export { PlanError, NotFoundError, ValidationError, CycleError, ConflictError, UnsupportedSchemaVersionError, StorageError, OpenWorkError } from './errors.ts';
import { UUID_RE, KEY_RE, uuidv7, deriveKey, ticketKey, nowIso, validIsoDate, idPath, canonical, hash, checkId, exists, assertSafePath } from './storage-primitives.ts';
export { uuidv7, deriveKey, ticketKey } from './storage-primitives.ts';
import { validateProjectRecords } from './project-validation.ts';
import { ticketInputValidator } from './ticket-model.ts';
import { ticketApi, childIndex, descendants } from './ticket-api.ts';
import { documentApi } from './document-api.ts';
import { commentApi, relationApi } from './comment-relation-api.ts';
import { readJson, writeJson, listJson, _store } from './record-storage.ts';
export { _store } from './record-storage.ts';

import { initProject, findProject, loadProjectState, writeConfig, ticketRef, keysApi, sortRecords, DOCUMENT_FOLDERS as kinds, DESIGN_FOLDERS as designFolders } from './project-config.ts';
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

const validateTicketInput = ticketInputValidator({ validateCodePlanShape, validatePlanningFields });

// Legacy JS assembly adapter; typed projections do not depend on project orchestration.
function roadmapHost(p) {
  return {
    tickets: () => listJson(p,'tickets'),
    relations: () => listJson(p,'relationships'),
    getTicket: ref => p.tickets.get(ref),
    resolveTicket: ref => ticketRef(p,ref),
    ticketKey: ticket => ticketKey(p,ticket),
    graph: () => workGraph(p),
    statuses: p.config.statuses,
    designState: async () => {
      const out=[];
      for(const folder of designFolders)out.push(...(await listJson(p,folder)).map(x=>`${folder}:${x.id}:${x.updatedAt??x.createdAt}`));
      return out;
    },
  };
}
export function buildTree(p,id,options) { return buildTreeFrom(roadmapHost(p),id,options); }
function roadmapStructure(p,id,options) { return roadmapStructureFrom(roadmapHost(p),id,options); }

// Legacy JS assembly adapter; completion IO receives a narrow typed host.
function timelineHost(p) {
  return { tickets: () => listJson(p,'tickets'), ticketKey: ticket => ticketKey(p,ticket) };
}
export function timeline(p,options) { return timelineFrom(timelineHost(p),options); }
function backfillCompletion(p,options) {
  return backfillCompletionFrom({
    ...timelineHost(p),
    lock: (name,fn) => withLock(p,name,fn),
    getVersioned: id => p.tickets.getVersioned(id),
    writeTicket: async (ticket,revision) => { await writeJson(p,'tickets',ticket,{expectedRevision:revision}); },
  },options);
}

export function validateProject(p) {
  return validateProjectRecords(p, validateTicketInput);
}
// Canonical keyword search shares one narrow reader with the CLI and HTTP.
function keywordSearchHost(p) {
  return {
    tickets: () => listJson(p,'tickets'),
    comments: () => listJson(p,'comments'),
    documents: kind => p.documents.list(kind),
    ticketKey: ticket => ticketKey(p,ticket),
    recordPath: (folder,id,ext) => path.relative(p.root,idPath(path.join(p.dir,folder),id,ext)).split(path.sep).join('/'),
  };
}
export function searchProject(p,query,options) { return searchProjectFrom(keywordSearchHost(p),query,options); }
export function searchPage(p,query,options) { return searchPageFrom(keywordSearchHost(p),query,options); }
export function contextFor(p,id,options) {
  return contextFrom({
    ...keywordSearchHost(p),
    resolveTicket: ref => ticketRef(p,ref),
    getTicket: ref => p.tickets.get(ref),
    relationships: ref => p.relations.list(ref),
    comments: ref => p.comments.list(ref),
    readiness: async ticket => readinessOf(await workGraph(p),ticket),
    resolvedCodePlan: ticket => resolvedCodePlan(p,ticket),
    decision: ref => p.decisions.evaluate(ref),
    expected: ref => p.blueprints.expected(ref),
    checklist: ref => p.checklists.coverage(ref),
  },id,options);
}
