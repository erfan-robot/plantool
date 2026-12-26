import type {
  KeywordSearchHit,
  KeywordSearchPage,
  Project,
} from "../src/index.d.ts";
import {
  type KeywordSearchHost,
  searchPageFrom,
  searchProjectFrom,
} from "../src/keyword-search.ts";
async function check(p: Project, host: KeywordSearchHost) {
  const hits: KeywordSearchHit[] = await searchProjectFrom(host, "hello", {
    types: ["ticket", "comment"],
  });
  const page: KeywordSearchPage = await searchPageFrom(host, "hello", {
    limit: 2,
    snapshot: "a",
  });
  for (const hit of await p.search("hello")) {
    if (hit.type === "ticket") {
      const key: string | null = hit.key;
      void key;
    } else if (hit.type === "comment") {
      const ticketId: string = hit.ticketId;
      void ticketId;
    } else {
      const kind: "goals" | "plans" | "decisions" = hit.kind;
      void kind;
    }
  }
  // @ts-expect-error unknown search type
  await p.search("hello", { types: ["secret"] });
  // @ts-expect-error snapshot must be a string
  await p.searchPage("hello", { snapshot: 4 });
  void [hits, page];
}
void check;
