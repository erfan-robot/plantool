// Boundary declaration for the six operations consumed by the typed project
// API. The optional JS index/cache internals migrate separately (PLAN-89).
import type {
  IndexOptions,
  SemanticApi,
  SemanticProjectHost,
  SemanticSearchOptions,
  SimilarOptions,
} from "./semantic-api-types.ts";
export function semanticStatus(
  p: SemanticProjectHost,
  ...args: Parameters<SemanticApi["status"]>
): ReturnType<SemanticApi["status"]>;
export function updateIndex(
  p: SemanticProjectHost,
  options?: IndexOptions,
): ReturnType<SemanticApi["update"]>;
export function semanticSearch(
  p: SemanticProjectHost,
  query: string,
  options?: SemanticSearchOptions,
): ReturnType<SemanticApi["search"]>;
export function hybridSearch(
  p: SemanticProjectHost,
  query: string,
  options?: Omit<SemanticSearchOptions, "limit">,
): ReturnType<SemanticApi["hybrid"]>;
export function similarTickets(
  p: SemanticProjectHost,
  ticket: string,
  options?: SimilarOptions,
): ReturnType<SemanticApi["similar"]>;
export function similarToText(
  p: SemanticProjectHost,
  text: string,
  options?: SimilarOptions,
): ReturnType<SemanticApi["similarText"]>;
export function relatedByEmbedding(
  p: SemanticProjectHost,
  ticket: import("./planning-types.ts").Ticket,
  others: import("./planning-types.ts").Ticket[],
): Promise<
  {
    ticket: import("./planning-types.ts").Ticket;
    score: number;
    strength: number;
  }[]
>;
