import { componentApi } from './component-api.ts';
import { ValidationError, NotFoundError, uuidv7, _store } from './index.js';

import { DEFAULT_COMPONENT_KINDS, CODE_PLAN_KEYS, normalizeEntry, qualifiedNames, designModelFrom } from './design-model.ts';
export { DEFAULT_COMPONENT_KINDS, CODE_PLAN_KEYS, CODE_STAGES, qualifiedNames, validateCodePlanShape } from './design-model.ts';
import {PRIMITIVES,NAME_RE,normalizeSchema} from "./schema.ts";
export {normalizeSchema,schemaAt} from "./schema.ts";
const kindsOf = p => p.config.componentKinds ?? DEFAULT_COMPONENT_KINDS;

import { checkDesignFrom, resolvedCodePlanFrom } from './design-diagnostics.ts';
import { diffSchemas, affectedConsumers, summarise } from './schema-impact.ts';
export { diffSchemas } from './schema-impact.ts';

// ---------- records ----------

function typeApi(p) {
  const api = {
    async list() { return _store.list(p, 'types'); },
    async get(name) { const t = (await api.list()).find(x => x.name === name); if (!t) throw new NotFoundError(`Type not found: ${name}`); return t; },
    async set(name, schema, { description, dryRun = false } = {}) {
      if (!NAME_RE.test(name ?? '') || PRIMITIVES.includes(name)) throw new ValidationError(`Invalid type name "${name}"`);
      const normal = normalizeSchema(schema, name), all = await api.list(), current = all.find(x => x.name === name), now = new Date().toISOString();
      if (!current) { const rec = { schemaVersion: 1, id: uuidv7(), name, version: 1, description: description ?? '', schema: normal, history: [], createdAt: now, updatedAt: now }; if (!dryRun) await _store.create(p, 'types', rec); return { ...rec, impact: summarise([], []) }; }
      const changed = JSON.stringify(normal) !== JSON.stringify(current.schema), version = (current.version ?? 1) + (changed ? 1 : 0);
      const rec = { ...current, version, schema: normal, description: description ?? current.description, history: changed ? [...(current.history ?? []), { version: current.version ?? 1, schema: current.schema, updatedAt: current.updatedAt }] : (current.history ?? []), updatedAt: now };
      // impact: every contract whose input or output reaches this type
      const typesBefore = new Map(all.map(x => [x.name, x])), typesAfter = new Map(typesBefore); typesAfter.set(name, rec);
      const tickets = await p.tickets.list({ limit: Infinity }), changes = [], consumers = [];
      if (changed) for (const k of await p.contracts.list()) {
        const c = [...diffSchemas(k.input, k.input, { side: 'input', typesBefore, typesAfter }), ...diffSchemas(k.output, k.output, { side: 'output', typesBefore, typesAfter })].map(x => ({ ...x, componentId: k.componentId }));
        changes.push(...c); consumers.push(...affectedConsumers(tickets, k.componentId, c).map(x => ({ ...x, componentId: k.componentId })));
      }
      if (!dryRun) await _store.write(p, 'types', rec);
      return { ...rec, impact: summarise(changes, consumers) };
    },
  };
  return api;
}

function contractApi(p) {
  const api = {
    async list() { return _store.list(p, 'contracts'); },
    async get(componentRef) { const c = await p.components.resolve(componentRef); const k = (await api.list()).find(x => x.componentId === c.id); if (!k) throw new NotFoundError(`No contract for ${componentRef}`); return k; },
    /** Creates or replaces the contract of a component; the version increases when input or output change. */
    async set(componentRef, { input, output, description, dryRun = false } = {}) {
      const comp = await p.components.resolve(componentRef), all = await api.list(), current = all.find(x => x.componentId === comp.id), now = new Date().toISOString();
      const next = { input: normalizeSchema(input ?? current?.input ?? {}, 'input'), output: normalizeSchema(output ?? current?.output ?? 'null', 'output') };
      if (!current) { const rec = { schemaVersion: 1, id: uuidv7(), componentId: comp.id, version: 1, description: description ?? '', ...next, history: [], createdAt: now, updatedAt: now }; if (!dryRun) await _store.create(p, 'contracts', rec); return { ...rec, impact: summarise([], []) }; }
      const changed = JSON.stringify(next) !== JSON.stringify({ input: current.input, output: current.output });
      const types = new Map((await p.types.list()).map(x => [x.name, x])), ctx = { typesBefore: types, typesAfter: types };
      const changes = changed ? [...diffSchemas(current.input, next.input, { ...ctx, side: 'input' }), ...diffSchemas(current.output, next.output, { ...ctx, side: 'output' })] : [];
      const rec = { ...current, ...next, description: description ?? current.description, version: current.version + (changed ? 1 : 0), history: changed ? [...(current.history ?? []), { version: current.version, input: current.input, output: current.output, updatedAt: current.updatedAt }] : (current.history ?? []), updatedAt: now };
      if (!dryRun) await _store.write(p, 'contracts', rec);
      return { ...rec, impact: summarise(changes, affectedConsumers(await p.tickets.list({ limit: Infinity }), comp.id, changes)) };
    },
  };
  return api;
}

// ---------- ticket code plans ----------

function codePlanApi(p) {
  return {
    async get(ticketId) { return (await p.tickets.get(ticketId)).codePlan ?? {}; },
    /** add(ticket, 'consumes', 'UserService.getUser', { requires: ['userId', 'email'], provides: ['userId'] }) */
    async add(ticketId, key, componentRef, options = {}) {
      if (!CODE_PLAN_KEYS.includes(key)) throw new ValidationError(`Code plan entry must be one of: ${CODE_PLAN_KEYS.join(', ')}`);
      const comp = await p.components.resolve(componentRef);
      const { ticket, revision } = await p.tickets.getVersioned(ticketId);
      const plan = structuredClone(ticket.codePlan ?? {});
      const entry = normalizeEntry(key, { ...options, component: comp.id });
      plan[key] = [...(plan[key] ?? []).filter(e => e.component !== comp.id), entry];
      return p.tickets.update(ticketId, { codePlan: plan }, { expectedRevision: revision, force: true });
    },
    async remove(ticketId, key, componentRef) {
      const comp = await p.components.resolve(componentRef);
      const { ticket, revision } = await p.tickets.getVersioned(ticketId);
      const plan = structuredClone(ticket.codePlan ?? {});
      plan[key] = (plan[key] ?? []).filter(e => e.component !== comp.id); if (!plan[key].length) delete plan[key];
      return p.tickets.update(ticketId, { codePlan: Object.keys(plan).length ? plan : null }, { expectedRevision: revision, force: true });
    },
  };
}

// ---------- design model shared by check, readiness and context ----------

export function designModel(p, tickets) {
  return designModelFrom({components:()=>p.components.list(),types:()=>p.types.list(),contracts:()=>p.contracts.list(),tickets:()=>p.tickets.list({limit:Infinity})}, tickets);
}

export function checkProject(p) {
  return checkDesignFrom({model:()=>designModel(p),relations:()=>p.relations.list(),componentKinds:kindsOf(p),ticketKey:t=>p.ticketKey(t),checklistWarnings:async()=>await p.checklists?.check?.()??[],blueprintMissing:async()=>await p.blueprints?.check?.()??[]});
}

export async function resolvedCodePlan(p,ticket) {
  if(!Object.keys(ticket.codePlan??{}).length)return null;
  return resolvedCodePlanFrom(await designModel(p),ticket);
}

export function attachDesignApi(p) {
  p.components = componentApi(p);
  p.types = typeApi(p);
  p.contracts = contractApi(p);
  p.codePlan = codePlanApi(p);
  p.check = () => checkProject(p);
}
