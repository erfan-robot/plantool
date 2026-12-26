// Narrow semantic read port. The optional embedding implementation is migrated separately.
export interface SearchHit {
  id: string;
  type: string;
  [field: string]: unknown;
}
export interface HybridSearchResult {
  mode: "keyword" | "hybrid";
  fallbackReason?: string | null;
  generation?: unknown;
  hits: SearchHit[];
}
export interface SemanticReadApi {
  hybrid(
    query: string,
    options?: { types?: string[] },
  ): Promise<HybridSearchResult>;
  similar(ticket: string, options?: { limit?: number }): Promise<unknown>;
  similarText(text: string, options?: { limit?: number }): Promise<unknown>;
}
