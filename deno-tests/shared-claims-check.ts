import {
  type ClaimHost,
  claimsElsewhere,
  type SharedClaim,
  sharedClaim,
  sharedRelease,
} from "../src/shared-claims.ts";
import type { Assignee } from "../src/index.d.ts";
async function check(p: ClaimHost, id: string, a: Assignee) {
  const claimed: SharedClaim | null = await sharedClaim(p, id, a, {
    now: Date.now(),
  });
  const others: Map<string, SharedClaim> = await claimsElsewhere(p);
  await sharedRelease(p, id, { force: false });
  // @ts-expect-error force must be boolean
  await sharedClaim(p, id, a, { force: "true" });
  // @ts-expect-error expiration is an ISO string
  await sharedClaim(p, id, { ...a, expiresAt: 123 });
  void [claimed, others];
}
void check;
