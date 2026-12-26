import {
  type CheckoutLockHost,
  type TicketLockHost,
  withLock,
  withTicketLock,
} from "../src/checkout-lock.ts";
async function check(p: CheckoutLockHost, host: TicketLockHost) {
  const count: number = await withLock(p, "ticket-number", async () => 1);
  const id: string = await withTicketLock(
    host,
    "PLAN-1",
    (canonicalId) => canonicalId,
  );
  // @ts-expect-error lock id must be a string
  await withLock(p, 42, () => 1);
  // @ts-expect-error action must be a function
  await withTicketLock(host, "PLAN-1", "invalid");
  void [count, id];
}
void check;
