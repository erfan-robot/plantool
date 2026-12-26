// Port of the optional legacy embedding implementation. The core project
// does not depend on embedding providers or SQLite implementation details.
import type { HybridSearchResult, SearchHit } from "./semantic-read-types.ts";
import type { ProjectConfig } from "./project-config.ts";
import type { Ticket } from "./planning-types.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { CommentApi, RelationshipApi } from "./comment-relation-api.ts";
import type { DocumentApi } from "./document-api.ts";
import type {
  KeywordSearchHit,
  KeywordSearchOptions,
} from "./keyword-search.ts";

export interface SemanticProjectHost {
  root: string;
  config: ProjectConfig;
  tickets: Pick<TicketApi, "list">;
  comments: Pick<CommentApi, "list">;
  documents: Pick<DocumentApi, "list">;
  relations: Pick<RelationshipApi, "list">;
  resolveTicket(ref: string): Promise<string>;
  ticketKey(ticket?: Ticket | null): string | null;
  search(
    query: string,
    options?: KeywordSearchOptions,
  ): Promise<KeywordSearchHit[]>;
}
export interface Embedder {
  id: string;
  model: string;
  dim: number;
  embed(
    texts: string[],
    options?: { query?: boolean },
  ): Promise<Float32Array[]>;
}
export interface SemanticStatus {
  available: boolean;
  mode: "keyword" | "hybrid";
  reason?: string;
  status?: string;
  generation?: number;
  sources?: number;
  chunks?: number;
  finishedAt?: string | null;
  error?: string | null;
  indexing?: boolean;
  model?: string;
}
export interface IndexOptions {
  embedder?: Embedder;
  rebuild?: boolean;
  onProgress?(progress: { done: number; total: number }): void;
}
export interface IndexResult {
  changed: number;
  embedded: number;
  sources: number;
  chunks: number;
  model: string;
}
export interface SemanticSearchOptions {
  types?: readonly string[];
  limit?: number;
  embedder?: Embedder;
}
export interface SimilarOptions {
  limit?: number;
  minScore?: number;
  minStrength?: number;
  embedder?: Embedder;
}
export interface SemanticSearchResult {
  generation: number;
  hits: Array<
    SearchHit & {
      title: string;
      snippet: string;
      score: number;
      ticketId: string | null;
    }
  >;
}
export interface SimilarHit {
  id: string;
  key: string | null;
  title?: string;
  status?: string;
  score: number;
  strength: number;
  robust: number;
  likelyOverlap: boolean;
  relation: string | null;
}
export interface SemanticApi {
  status(options?: { load?: boolean }): Promise<SemanticStatus>;
  update(options?: IndexOptions): Promise<IndexResult>;
  rebuild(options?: IndexOptions): Promise<IndexResult>;
  search(
    query: string,
    options?: SemanticSearchOptions,
  ): Promise<SemanticSearchResult>;
  hybrid(
    query: string,
    options?: Omit<SemanticSearchOptions, "limit">,
  ): Promise<HybridSearchResult>;
  similar(ticket: string, options?: SimilarOptions): Promise<SimilarHit[]>;
  similarText(text: string, options?: SimilarOptions): Promise<SimilarHit[]>;
}
