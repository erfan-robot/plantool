// Compatibility entry point: the canonical project and domain API are typed.
export { openProject } from './project.ts';
export { buildTree, timeline, validateProject, searchProject, searchPage, contextFor } from './project-projections.ts';
export { SEARCH_TYPES } from './keyword-search.ts';
export { TICKET_KINDS, dependencies, relationGraph } from './workflow.ts';
export { DEFAULT_COMPONENT_KINDS } from './design-model.ts';
export { normalizeSchema } from './schema.ts';
export { DEFAULT_STATUSES, RELATION_TYPES } from './planning-types.ts';
export { PlanError, NotFoundError, ValidationError, CycleError, ConflictError, UnsupportedSchemaVersionError, StorageError, OpenWorkError } from './errors.ts';
export { uuidv7, deriveKey, ticketKey } from './storage-primitives.ts';
export { _store } from './record-storage.ts';
export { initProject, findProject } from './project-config.ts';
