import type { SemanticApi, SemanticProjectHost } from "./semantic-api-types.ts";
// @deno-types="./semantic-legacy.d.ts"
import {
  hybridSearch,
  relatedByEmbedding,
  semanticSearch,
  semanticStatus,
  similarTickets,
  similarToText,
  updateIndex,
} from "./semantic.js";

export function semanticApi(p: SemanticProjectHost): SemanticApi {
  return {
    status: (o) => semanticStatus(p, o),
    update: (o) => updateIndex(p, o),
    rebuild: (o) => updateIndex(p, { ...o, rebuild: true }),
    search: (q, o) => semanticSearch(p, q, o),
    hybrid: (q, o) => hybridSearch(p, q, o),
    similar: (id, o) => similarTickets(p, id, o),
    similarText: (t, o) => similarToText(p, t, o),
  };
}

// Optional title suggestion helper; the CLI always retains its keyword fallback.
export { relatedByEmbedding };
