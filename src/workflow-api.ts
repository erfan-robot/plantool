import { type TicketLockHost, withTicketLock } from "./checkout-lock.ts";
import { ConflictError, ValidationError } from "./errors.ts";
import { withSharedClaim, withSharedCompletion } from "./shared-claims.ts";
import { leaseActive, readinessOf, type WorkGraph } from "./work-graph.ts";
import type {
  Assignee,
  NextTicket,
  Ticket,
  TicketPatch,
} from "./planning-types.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { CommentApi, CommentRecord } from "./comment-relation-api.ts";
import type { NextOptions } from "./next-ranking.ts";

export interface ClaimOptions {
  agent: string;
  leaseMinutes?: number;
  force?: boolean;
  now?: number;
}
export interface ReleaseOptions {
  agent?: string;
  force?: boolean;
}
export interface FinishOptions extends ReleaseOptions {
  note?: string;
  outcome?: TicketPatch["outcome"];
}
export interface FinishResult {
  ticket: Ticket;
  comment: CommentRecord | null;
  unblocked: NextTicket[];
}
export interface WorkflowHost extends TicketLockHost {
  tickets: Pick<TicketApi, "getVersioned" | "update">;
  comments: Pick<CommentApi, "add">;
  graph(): Promise<WorkGraph>;
  next(options?: NextOptions): Promise<NextTicket[]>;
}
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
function releaseOptions(options: ReleaseOptions) {
  if (!isRecord(options)) {
    throw new ValidationError("Workflow options must be an object");
  }
  if (options.force !== undefined && typeof options.force !== "boolean") {
    throw new ValidationError("force must be a boolean");
  }
  if (
    options.agent !== undefined &&
    (typeof options.agent !== "string" || !options.agent.trim())
  ) throw new ValidationError("Agent name must be nonempty");
  return { agent: options.agent?.trim(), force: options.force ?? false };
}
function claimOptions(options: ClaimOptions) {
  const { agent, force } = releaseOptions(options);
  if (!agent) {
    throw new ValidationError("An agent name is required to claim a ticket");
  }
  const { leaseMinutes = 60, now = Date.now() } = options;
  // Accept the historical decimal string conversion at runtime, but expose a number in the typed API.
  if (
    (typeof leaseMinutes !== "number" && typeof leaseMinutes !== "string") ||
    !Number.isFinite(Number(leaseMinutes)) || Number(leaseMinutes) <= 0
  ) throw new ValidationError("Lease minutes must be a positive number");
  if (
    typeof now !== "number" || !Number.isFinite(now) ||
    !Number.isFinite(new Date(now).getTime())
  ) throw new ValidationError("Claim time must be valid");
  const expiry = now + Number(leaseMinutes) * 60_000;
  if (
    !Number.isFinite(new Date(expiry).getTime()) ||
    new Date(expiry).getTime() <= new Date(now).getTime()
  ) throw new ValidationError("Claim timestamps must be valid and increasing");
  const assignee: Assignee = {
    agent,
    claimedAt: new Date(now).toISOString(),
    expiresAt: new Date(expiry).toISOString(),
  };
  return { agent, force, now, assignee };
}
function finishOptions(options: FinishOptions) {
  const base = releaseOptions(options);
  const { note, outcome } = options;
  if (note !== undefined && typeof note !== "string") {
    throw new ValidationError("Completion note must be a string");
  }
  if (outcome != null) {
    if (!isRecord(outcome)) {
      throw new ValidationError("Outcome must be an object");
    }
    for (const name of ["summary", "verifiedBy"] as const) {
      if (outcome[name] !== undefined && typeof outcome[name] !== "string") {
        throw new ValidationError(`Outcome ${name} must be a string`);
      }
    }
    for (const name of ["changedFiles", "commits"] as const) {
      const value = outcome[name];
      if (
        value !== undefined &&
        (!Array.isArray(value) || !value.every((x) => typeof x === "string"))
      ) throw new ValidationError(`Outcome ${name} must be a list of strings`);
    }
  }
  return { ...base, note, outcome };
}
export async function claimTicketFrom(
  p: WorkflowHost,
  ref: string,
  options: ClaimOptions,
): Promise<Ticket> {
  const { agent, force, now, assignee } = claimOptions(options);
  return withTicketLock(p, ref, async (id) => {
    const { ticket, revision } = await p.tickets.getVersioned(id);
    if (
      ticket.assignee && leaseActive(ticket, now) &&
      ticket.assignee.agent !== agent && !force
    ) {
      throw new ConflictError(
        `Ticket is claimed by ${ticket.assignee.agent} until ${ticket.assignee.expiresAt}`,
        { id, assignee: ticket.assignee },
      );
    }
    const g = await p.graph(),
      r = readinessOf(g, {
        ...ticket,
        assignee: null,
        status: ticket.status === "in_progress" ? "todo" : ticket.status,
      }, now);
    if (!r.ready && !force) {
      throw new ConflictError(`Ticket is not ready: ${r.reasons.join("; ")}`, {
        id,
        reasons: r.reasons,
      });
    }
    return withSharedClaim(
      p,
      ticket.id,
      ticket.assignee,
      assignee,
      { force, now },
      () =>
        p.tickets.update(id, { status: "in_progress", assignee }, {
          expectedRevision: revision,
          force: true,
        }),
      async () => (await p.tickets.getVersioned(id)).revision === revision,
    );
  });
}
export async function releaseTicketFrom(
  p: WorkflowHost,
  ref: string,
  options: ReleaseOptions = {},
): Promise<Ticket> {
  const { agent, force } = releaseOptions(options);
  return withTicketLock(p, ref, async (id) => {
    const { ticket, revision } = await p.tickets.getVersioned(id);
    if (ticket.assignee && agent && ticket.assignee.agent !== agent && !force) {
      throw new ConflictError(
        `Ticket is claimed by ${ticket.assignee.agent}, not ${agent}`,
        { id, assignee: ticket.assignee },
      );
    }
    return withSharedCompletion(
      p,
      ticket.id,
      ticket.assignee,
      { force },
      () =>
        ticket.assignee
          ? p.tickets.update(id, {
            assignee: null,
            status: ticket.status === "in_progress" ? "todo" : ticket.status,
          }, { expectedRevision: revision, force: true })
          : Promise.resolve(ticket),
    );
  });
}
export async function finishTicketFrom(
  p: WorkflowHost,
  ref: string,
  options: FinishOptions = {},
): Promise<FinishResult> {
  const { note, agent, force, outcome } = finishOptions(options);
  const before = new Set((await p.next({ limit: Infinity })).map((x) => x.id));
  const ticket = await withTicketLock(p, ref, async (id) => {
    const { ticket, revision } = await p.tickets.getVersioned(id);
    if (
      ticket.assignee && leaseActive(ticket, Date.now()) &&
      ticket.assignee.agent !== agent && !force
    ) {
      throw new ConflictError(
        `Ticket is claimed by ${ticket.assignee.agent}, not ${agent}`,
        { id, assignee: ticket.assignee },
      );
    }
    return withSharedCompletion(
      p,
      ticket.id,
      ticket.assignee,
      { force },
      () =>
        p.tickets.update(id, {
          status: "done",
          assignee: null,
          ...(outcome ? { outcome } : {}),
        }, { expectedRevision: revision, force }),
    );
  });
  const comment = note?.trim()
    ? await p.comments.add(ticket.id, { body: note, author: agent ?? "local" })
    : null;
  const unblocked = (await p.next({ limit: Infinity })).filter((x) =>
    !before.has(x.id)
  );
  return { ticket, comment, unblocked };
}
