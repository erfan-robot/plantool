import { componentApi } from './component-api.ts';
import { ValidationError } from './errors.ts';
import { typeApi, contractApi } from './schema-record-api.ts';

import { DEFAULT_COMPONENT_KINDS, CODE_PLAN_KEYS, normalizeEntry, qualifiedNames, designModelFrom } from './design-model.ts';
export { DEFAULT_COMPONENT_KINDS, CODE_PLAN_KEYS, CODE_STAGES, qualifiedNames, validateCodePlanShape } from './design-model.ts';
export {normalizeSchema,schemaAt} from "./schema.ts";
const kindsOf = p => p.config.componentKinds ?? DEFAULT_COMPONENT_KINDS;

import { checkDesignFrom, resolvedCodePlanFrom } from './design-diagnostics.ts';
export { diffSchemas } from './schema-impact.ts';

// ---------- records ----------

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
