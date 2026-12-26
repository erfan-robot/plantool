import type { ContextOptions, ContextPacket } from "./agent-context.ts";
import type {
  KeywordSearchHit,
  KeywordSearchOptions,
  KeywordSearchPage,
  KeywordSearchPageOptions,
} from "./keyword-search.ts";
import type {
  CompletionBackfillOptions,
  CompletionBackfillResult,
} from "./roadmap-timeline.ts";
import type {
  DependencyOptions,
  DependencyResult,
  NextTicket,
  RelationGraphOptions,
  RelationGraphResult,
  RoadmapPage,
  RoadmapStructureOptions,
  RoadmapStructureRow,
  Ticket,
  TimelineItem,
  TimelineOptions,
  TreeResult,
} from "./planning-types.ts";
import type { DesignApi } from "./design-api.ts";
import type { BlueprintApi } from "./blueprints.ts";
import type { ChecklistApi } from "./checklists.ts";
import type { ProjectConfig, ProjectKeysApi } from "./project-config.ts";
import type { CommentApi, RelationshipApi } from "./comment-relation-api.ts";
import type { DocumentApi } from "./document-api.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { ProjectValidationResult } from "./project-validation.ts";
import type { DecisionApi } from "./decision-api.ts";
import type { NextOptions } from "./next-ranking.ts";
import type {
  ClaimOptions,
  FinishOptions,
  FinishResult,
  ReleaseOptions,
} from "./workflow-api.ts";
import type { SemanticApi } from "./semantic-api-types.ts";
import type { FieldView } from "./fields.ts";
export interface Project extends DesignApi {
  semantic: SemanticApi;
  fields(kind?: string): FieldView[];
  decisions: DecisionApi;
  saveConfig(config: unknown): Promise<void>;
  checklists: ChecklistApi;
  blueprints: BlueprintApi;
  root: string;
  dir: string;
  config: ProjectConfig;
  key: string;
  ticketKey(ticket?: Ticket | null): string | null;
  resolveTicket(ref: string): Promise<string>;
  timeline(options?: TimelineOptions): Promise<RoadmapPage<TimelineItem>>;
  deps(options?: DependencyOptions): Promise<DependencyResult>;
  relationGraph(options?: RelationGraphOptions): Promise<RelationGraphResult>;
  roadmap: {
    deps(options?: DependencyOptions): Promise<DependencyResult>;
    backfillCompletion(
      options?: CompletionBackfillOptions,
    ): Promise<CompletionBackfillResult>;
    structure(
      id?: string | null,
      options?: RoadmapStructureOptions,
    ): Promise<RoadmapPage<RoadmapStructureRow>>;
  };
  keys: ProjectKeysApi;
  tickets: TicketApi;
  documents: DocumentApi;
  comments: CommentApi;
  relations: RelationshipApi;
  validate(): Promise<ProjectValidationResult>;
  search(
    query: string,
    options?: KeywordSearchOptions,
  ): Promise<KeywordSearchHit[]>;
  searchPage(
    query: string,
    options?: KeywordSearchPageOptions,
  ): Promise<KeywordSearchPage>;
  context(id: string, options?: ContextOptions): Promise<ContextPacket>;
  tree(
    id?: string | null,
    options?: RoadmapStructureOptions & { withTotal?: boolean },
  ): Promise<
    TreeResult | RoadmapStructureRow[] | RoadmapPage<RoadmapStructureRow>
  >;
  next(options?: NextOptions): Promise<NextTicket[]>;
  claim(id: string, options: ClaimOptions): Promise<Ticket>;
  release(id: string, options?: ReleaseOptions): Promise<Ticket>;
  finish(id: string, options?: FinishOptions): Promise<FinishResult>;
}
