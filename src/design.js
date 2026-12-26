// Compatibility entry point; all canonical design behavior is now TypeScript.
export { attachDesignApi, designModel, checkProject, resolvedCodePlan } from './design-api.ts';
export { DEFAULT_COMPONENT_KINDS, CODE_PLAN_KEYS, CODE_STAGES, qualifiedNames, validateCodePlanShape } from './design-model.ts';
export { normalizeSchema, schemaAt } from './schema.ts';
export { diffSchemas } from './schema-impact.ts';
