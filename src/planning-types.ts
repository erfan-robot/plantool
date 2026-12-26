// Canonical planning and roadmap contracts. No filesystem, runtime, or third-party imports.
import type { TicketChecklist, TicketOrigin } from "./checklist-model.ts";
import type {
  DecisionMetadata,
  OptionMetadata,
  TicketSize,
} from "./decision-model.ts";
export const DEFAULT_STATUSES = Object.freeze(
  ["todo", "in_planning", "in_progress", "done", "cancelled"] as const,
);
export type DefaultStatus = typeof DEFAULT_STATUSES[number];
// Project configuration may define additional statuses.
export type Status = DefaultStatus | string;
export const TICKET_KINDS = Object.freeze(
  ["task", "feature", "bug", "decision", "option"] as const,
);
export type TicketKind = typeof TICKET_KINDS[number];
export const PRIORITY_RANK = Object.freeze(
  { low: 0, normal: 1, high: 2, urgent: 3 } as const,
);
export type Priority = keyof typeof PRIORITY_RANK;
export const RELATION_TYPES = Object.freeze(
  [
    "blocks",
    "relates_to",
    "duplicates",
    "implements",
    "validates",
    "supersedes",
  ] as const,
);
export type RelationType = typeof RELATION_TYPES[number];
export interface Assignee {
  agent: string;
  claimedAt: string;
  expiresAt: string;
}
export interface NextTicket {
  id: string;
  key: string | null;
  title: string;
  kind: TicketKind;
  status: Status;
  priority: Priority;
  effectivePriority: Priority;
  unblocks: number;
  focus: boolean;
  path: string[];
  createdAt: string;
  reasons: string[];
}
export type Schema = {
  type?:
    | "string"
    | "number"
    | "integer"
    | "boolean"
    | "null"
    | "any"
    | "array"
    | "object";
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  description?: string;
  $ref?: string;
};
/** Shorthand accepted wherever a schema is written: "string", "string[]", "User", ["User"], { field: "string", optional: "string?" } or a full Schema. */
export type SchemaInput = string | SchemaInput[] | Schema | {
  [field: string]: SchemaInput;
};
export interface Component {
  schemaVersion: 1;
  id: string;
  kind: string;
  name: string;
  description: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface TypeHistoryEntry {
  version: number;
  schema: Schema;
  updatedAt: string;
}
export interface ContractHistoryEntry {
  version: number;
  input: Schema;
  output: Schema;
  updatedAt: string;
}
export interface TypeRecord {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  schema: Schema;
  version?: number | null; // Legacy types may omit version/history.
  history?: TypeHistoryEntry[] | null;
  createdAt: string;
  updatedAt: string;
}
export interface Contract {
  schemaVersion: 1;
  id: string;
  componentId: string;
  version: number;
  description: string;
  input: Schema;
  output: Schema;
  history?: ContractHistoryEntry[] | null;
  createdAt: string;
  updatedAt: string;
}
export interface CodePlanEntry {
  component: string;
  requires?: string[];
  provides?: string[];
  stage?: "mock" | "full";
  needs?: "mock" | "full";
}
export interface CodePlan {
  implements?: CodePlanEntry[];
  consumes?: CodePlanEntry[];
  changes?: CodePlanEntry[];
}
export interface Diagnostic {
  code: string;
  message: string;
  ticketId?: string;
  componentId?: string;
  [key: string]: unknown;
}
export interface CheckResult {
  valid: boolean;
  errors: Diagnostic[];
  warnings: Diagnostic[];
  counts: Record<string, number>;
}
export interface Ticket {
  schemaVersion: 1;
  id: string;
  number?: number;
  title: string;
  kind?: TicketKind;
  assignee?: Assignee | null;
  acceptance?: Array<{ text: string; met?: boolean }> | null;
  todos?: Array<{ text: string; met?: boolean }> | null;
  codePlan?: CodePlan | null;
  checklist?: TicketChecklist | null;
  origin?: TicketOrigin | null;
  decision?: DecisionMetadata | null;
  option?: OptionMetadata | null;
  evaluation?: boolean | null;
  size?: TicketSize | null;
  why?: string | null;
  risks?: string[] | null;
  description: string;
  status: Status;
  priority: string;
  labels: string[];
  properties: Record<string, unknown>;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  completedAtSource?: "updatedAt";
  requestKey?: string;
  requestHash?: string;
  [key: string]: unknown;
}
export interface TimelineItem {
  id: string;
  key: string | null;
  title: string;
  kind: string;
  status: "done";
  completedAt: string;
  completionSource: "recorded" | "updatedAt";
  parentId: string | null;
  parentKey: string | null;
  parentTitle: string | null;
  outcome: { summary?: string; changedFiles?: string[] };
}
export interface RoadmapPage<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  snapshot: string;
}
export interface TimelineOptions {
  since?: string;
  until?: string;
  kind?: string | string[];
  kinds?: string | string[];
  status?: string | string[];
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
  snapshot?: string;
}
export interface TreeRow {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  number: number | null;
  key: string | null;
  kind: TicketKind;
  status: Status;
  priority: string;
  labels: string[];
  assignee: string | null;
  childCount: number;
  rollup: string;
  updatedAt: string;
}
export type FullTreeRow = Ticket & { depth: number; rollup: string };
export interface TreeOptions {
  maxDepth?: number;
  limit?: number;
  offset?: number;
  fields?: "full" | "row";
  withTotal?: boolean;
}
export type TreeResult = (TreeRow | FullTreeRow)[] | {
  items: (TreeRow | FullTreeRow)[];
  total: number;
};
export interface RoadmapStructureOptions {
  maxDepth?: number;
  limit?: number;
  offset?: number;
  fields?: "plan" | "row" | "full";
  status?: string | string[];
  hide?: string | string[];
  kind?: string | string[];
  query?: string;
  ready?: boolean;
  blocked?: boolean;
  snapshot?: string;
}
export interface RoadmapBlocker {
  id: string;
  key: string | null;
  title: string;
  via: "blocks" | "provider";
}
export interface DependencyOptions {
  root?: string | null;
  includeFinished?: boolean;
  limit?: number;
  snapshot?: string;
}
export interface DependencyNode {
  id: string;
  key: string | null;
  title: string;
  kind: TicketKind;
  status: Status;
  parentId: string | null;
  contextOnly: boolean;
}
export interface DependencyEdge {
  sourceId: string;
  targetId: string;
  via: "blocks" | "provider";
  inherited: boolean;
  components?: Array<{ id: string; name: string; stage: "mock" | "full" }>;
}
export interface DependencyResult {
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  totalNodes: number;
  totalEdges: number;
  limit: number;
  edgeLimit: number;
  truncated: boolean;
  omittedNodes: number;
  omittedEdges: number;
  rootId: string | null;
  snapshot: string;
}
export interface RelationGraphOptions {
  root?: string | null;
  limit?: number;
}
export interface GraphNode {
  id: string;
  key: string | null;
  title: string;
  kind: TicketKind;
  status: Status;
  layer: number;
  row: number;
}
export interface GraphEdge {
  sourceId: string;
  targetId: string;
  type: string;
}
export interface RelationGraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  layers: number;
  hidden: number;
  totalNodes: number;
  truncated: boolean;
}
export interface RoadmapStructureRow {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  number: number | null;
  key: string | null;
  kind: TicketKind;
  status: Status;
  priority: string;
  labels: string[];
  assignee: string | Assignee | null;
  childCount: number;
  rollup: string;
  updatedAt: string;
  ready: boolean;
  readyReasons: string[];
  blockedBy: RoadmapBlocker[];
  contextOnly?: boolean;
  [key: string]: unknown;
}
/** Writable ticket fields. Keep this explicit: Omit on the record's string
 * index signature would erase its named field types. Legacy extension
 * metadata remains readable on Ticket; project-defined fields use properties. */
export interface TicketPatch {
  title?: string;
  description?: string;
  status?: Status;
  priority?: Priority;
  kind?: TicketKind;
  labels?: string[];
  parentId?: string | null;
  properties?: Record<string, unknown>;
  assignee?: Assignee | null;
  codePlan?: CodePlan | null;
  checklist?: TicketChecklist | null;
  origin?: TicketOrigin | null;
  why?: string | null;
  acceptance?: Array<{ text: string; met?: boolean }> | null;
  todos?: Array<{ text: string; met?: boolean }> | null;
  files?: string[] | null;
  size?: TicketSize | null;
  assumptions?: string[] | null;
  evaluation?: boolean | null;
  decision?: DecisionMetadata | null;
  option?: OptionMetadata | null;
  createdBy?: string | null;
  refs?: string[] | null;
  outcome?: {
    summary?: string;
    verifiedBy?: string;
    changedFiles?: string[];
    commits?: string[];
  } | null;
  repro?: {
    steps?: string[];
    expected?: string;
    actual?: string;
    environment?: string;
  } | null;
  risks?: string[] | null;
  id?: never;
  number?: never;
  schemaVersion?: never;
  createdAt?: never;
  updatedAt?: never;
  completedAt?: never;
  completedAtSource?: never;
  requestKey?: never;
  requestHash?: never;
}
export type TicketCreateInput =
  & Omit<TicketPatch, "title" | "requestKey" | "assignee">
  & {
    title: string;
    requestKey?: string;
    assignee?: never;
  };
