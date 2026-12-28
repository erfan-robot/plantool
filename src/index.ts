// Canonical public TypeScript API; runtime values and types share this entry.
export type {
  ContextChecklist,
  ContextChecklistItem,
  ContextDocument,
  ContextOmissions,
  ContextOptions,
  ContextPacket,
  ContextReadiness,
  ContextTicket,
  ContextTicketBrief,
} from "./agent-context.ts";
export type {
  KeywordCommentHit,
  KeywordDocumentHit,
  KeywordSearchHit,
  KeywordSearchOptions,
  KeywordSearchPage,
  KeywordSearchPageOptions,
  KeywordSearchType,
  KeywordTicketHit,
} from "./keyword-search.ts";
export { SEARCH_TYPES } from "./keyword-search.ts";
export type {
  CompletionBackfillItem,
  CompletionBackfillOptions,
  CompletionBackfillResult,
  CompletionBackfillSkipped,
} from "./roadmap-timeline.ts";
export type {
  FullTreeRow,
  TreeOptions,
  TreeResult,
  TreeRow,
} from "./planning-types.ts";
export type {
  HybridSearchResult,
  SearchHit,
  SemanticReadApi,
} from "./semantic-read-types.ts";
export type {
  CodePlanApi,
  CodePlanOptions,
  CodePlanOptionsByKey,
} from "./code-plan-api.ts";
export type { CodePlanKey, CodeStage } from "./design-model.ts";
export type { DesignApi } from "./design-api.ts";
export type {
  ComponentApi,
  ComponentCreateInput,
  ComponentPatch,
} from "./component-api.ts";
export type {
  ContractApi,
  ContractSetInput,
  ContractSetResult,
  TypeApi,
  TypeSetOptions,
  TypeSetResult,
} from "./schema-record-api.ts";
export type {
  ContractHistoryEntry,
  TypeHistoryEntry,
} from "./planning-types.ts";
export type {
  AffectedConsumer,
  SchemaChange,
  SchemaChangeKind,
  SchemaDiffOptions,
  SchemaImpact,
  SchemaSide,
} from "./schema-impact.ts";
export type {
  DecisionCriterion,
  DecisionMetadata,
  DecisionOwner,
  DecisionRecommendation,
  OptionMetadata,
  StoredDecisionCriterion,
  TicketSize,
} from "./decision-model.ts";
// Public API declarations; core record types live in planning-types.ts.
export type {
  Assignee,
  CheckResult,
  CodePlan,
  CodePlanEntry,
  Component,
  Contract,
  DefaultStatus,
  DependencyEdge,
  DependencyNode,
  DependencyOptions,
  DependencyResult,
  Diagnostic,
  GraphEdge,
  GraphNode,
  NextTicket,
  Priority,
  RelationGraphOptions,
  RelationGraphResult,
  RelationType,
  RoadmapBlocker,
  RoadmapPage,
  RoadmapStructureOptions,
  RoadmapStructureRow,
  Schema,
  SchemaInput,
  Status,
  Ticket,
  TicketCreateInput,
  TicketKind,
  TicketPatch,
  TimelineItem,
  TimelineOptions,
  TypeRecord,
} from "./planning-types.ts";
export type {
  Blueprint,
  BlueprintApi,
  BlueprintDescription,
  BlueprintExpectation,
  BlueprintExpected,
  BlueprintExpectOptions,
  BlueprintSave,
  SourcedBlueprint,
} from "./blueprints.ts";
export type {
  ChecklistCriterion,
  ChecklistDefinition,
  ChecklistItem,
  TicketChecklist,
  TicketOrigin,
} from "./checklist-model.ts";
export type {
  ChecklistApi,
  ChecklistApplyOptions,
  ChecklistApplyResult,
  ChecklistCoverage,
  ChecklistCoverageItem,
  ChecklistItemState,
  ChecklistSource,
  ResolvedChecklist,
} from "./checklists.ts";
export type {
  InitProjectOptions,
  OpenProjectOptions,
  ProjectConfig,
  ProjectChecks,
  ProjectKeysApi,
  ProjectState,
} from "./project-config.ts";
export type {
  CommentApi,
  CommentInput,
  CommentRecord,
  RelationLock,
  RelationshipApi,
  RelationshipRecord,
} from "./comment-relation-api.ts";
export type {
  DocumentApi,
  DocumentCreateInput,
  DocumentKind,
  DocumentMetadata,
  DocumentPatch,
  DocumentUpdateOptions,
  DocumentUpdateResult,
  DocumentVersion,
  PlanningDocument,
} from "./document-api.ts";
export type {
  TicketApi,
  TicketListOptions,
  TicketReadiness,
  TicketUpdateOptions,
  TicketVersion,
} from "./ticket-api.ts";
export type { ProjectValidationResult } from "./project-validation.ts";
export type {
  DecisionApi,
  DecisionAskOptions,
  DecisionEvaluation,
  DecisionListRow,
  DecisionOptionInput,
  DecisionOptionRow,
  DecisionOutcome,
  DecisionReasonInput,
  DecisionStatus,
} from "./decision-api.ts";
export type { NextOptions } from "./next-ranking.ts";
export type {
  ClaimOptions,
  FinishOptions,
  FinishResult,
  ReleaseOptions,
} from "./workflow-api.ts";
export type { Project } from "./project-api-types.ts";
export type {
  Embedder,
  IndexOptions,
  IndexResult,
  SemanticApi,
  SemanticSearchOptions,
  SemanticSearchResult,
  SemanticStatus,
  SimilarHit,
  SimilarOptions,
} from "./semantic-api-types.ts";
export {
  ConflictError,
  CycleError,
  NotFoundError,
  OpenWorkError,
  PlanError,
  StorageError,
  UnsupportedSchemaVersionError,
  ValidationError,
} from "./errors.ts";
export {
  DEFAULT_STATUSES,
  RELATION_TYPES,
  TICKET_KINDS,
} from "./planning-types.ts";
export { DEFAULT_COMPONENT_KINDS } from "./design-model.ts";
export { normalizeSchema } from "./schema.ts";
export { deriveKey, ticketKey, uuidv7 } from "./storage-primitives.ts";
export { findProject, initProject } from "./project-config.ts";
export { openProject } from "./project.ts";
export {
  buildTree,
  contextFor,
  searchPage,
  searchProject,
  timeline,
  validateProject,
} from "./project-projections.ts";
export { dependencies, relationGraph } from "./workflow.ts";
export { _store } from "./record-storage.ts";

// Former compatibility-path APIs are available directly from the typed modules
// or through this single public facade.
export { attachChecklistApi } from "./checklists.ts";
export { FIELD_DEFS, validateFields } from "./fields.ts";
export { getEmbedder } from "./embedder.ts";
export { workGraph, nextTickets, claimTicket, releaseTicket, finishTicket, withLock, isFinished, readinessOf, PRIORITY_RANK } from "./workflow.ts";

export { batchBytes, nextBatch, unpackBatch } from "./next-batch.ts";
export type { BatchContextEntry, BatchItem, BatchPacket, NextBatchOptions, NextBatchResult } from "./next-batch.ts";
