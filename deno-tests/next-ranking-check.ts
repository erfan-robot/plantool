import type { NextOptions, NextTicket, Project } from "../src/index.d.ts";
import { type NextHost, nextTicketsFrom } from "../src/next-ranking.ts";
async function check(p: Project, host: NextHost) {
  const options: NextOptions = {
    limit: Infinity,
    includeSharedClaims: false,
    parentId: "PLAN-12",
  };
  const rows: NextTicket[] = await nextTicketsFrom(host, options);
  const key: string | null = (await p.next(options))[0].key;
  // @ts-expect-error claim flag must be boolean
  await p.next({ includeSharedClaims: "false" });
  // @ts-expect-error limit must be numeric
  await p.next({ limit: "10" });
  void [rows, key];
}
void check;
