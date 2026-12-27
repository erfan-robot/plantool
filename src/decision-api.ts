// Canonical decision API. Same-checkout decision mutations share a separate
// lock, with optimistic revisions on record writes. This is not a distributed
// transaction over Git; generic ticket edits are not part of this lock.
import { ConflictError, CycleError, ValidationError } from "./errors.ts";
import {
  type DecisionMetadata,
  type DecisionOwner,
  type DecisionRecommendation,
  type DecisionTransition,
  parseCriteria,
  SIZE_POINTS,
  slug,
  type StoredDecisionCriterion,
  type TicketSize,
  validateCriteria,
  validatePlanningFields,
} from "./decision-model.ts";
import type { Priority, Ticket, TicketPatch } from "./planning-types.ts";
import type { TicketOrigin } from "./checklist-model.ts";
import type { TicketApi, TicketVersion } from "./ticket-api.ts";
import { stableJson } from "./storage-primitives.ts";
import type { RelationshipApi } from "./comment-relation-api.ts";

export interface DecisionOptionInput {
  title: string;
  why?: string;
  pros?: string[];
  cons?: string[];
  scores?: Record<string, number>;
  size?: TicketSize;
  risks?: string[];
  createdBy?: string;
}
export interface DecisionAskOptions {
  parentId?: string | null;
  options?: (string | DecisionOptionInput)[];
  criteria?: string | StoredDecisionCriterion[];
  owner?: DecisionOwner;
  reversible?: boolean;
  decideBy?: string | null;
  why?: string;
  blocks?: string[];
  priority?: Priority;
  createdBy?: string;
  origin?: TicketOrigin;
}
export interface DecisionReasonInput {
  why: string;
  by?: string;
}
export interface DecisionOptionRow {
  id: string;
  key: string | null;
  title: string;
  status: string;
  why: string;
  risks: string[];
  size: TicketSize | null;
  pros: string[];
  cons: string[];
  scores: Record<string, number>;
  rated: number;
  score: number | null;
  effort: number;
  planned: number;
  chosen: boolean;
}
export type DecisionStatus = "open" | "decided" | "cancelled";
export interface DecisionEvaluation {
  id: string;
  key: string | null;
  question: string;
  why: string;
  owner: DecisionOwner;
  reversible: boolean | null;
  decideBy: string | null;
  status: DecisionStatus;
  criteria: StoredDecisionCriterion[];
  options: DecisionOptionRow[];
  ranking: string[];
  suggested: { option: string; title: string; reason: string } | null;
  recommendation: DecisionRecommendation | null;
  chosen: string | null;
  rationale: string;
  decidedBy: string | null;
  decidedAt: string | null;
}
export interface DecisionOutcome extends DecisionEvaluation {
  cancelled: string[];
  activated: Array<{ id: string; key: string | null; title: string }>;
}
export interface DecisionListRow {
  id: string;
  key: string | null;
  question: string;
  owner: DecisionOwner;
  reversible: boolean | null;
  decideBy: string | null;
  status: DecisionStatus;
  options: number;
  suggested: string | null;
  recommendation: string | null;
  path: string[];
  priority: string;
}
export interface DecisionApi {
  ask(
    question: string,
    options?: DecisionAskOptions,
  ): Promise<{ decision: Ticket; options: Ticket[] }>;
  addOption(decisionRef: string, input: DecisionOptionInput): Promise<Ticket>;
  score(
    optionRef: string,
    scores: Record<string, string | number>,
  ): Promise<Ticket>;
  setCriteria(
    decisionRef: string,
    criteria: string | StoredDecisionCriterion[],
  ): Promise<Ticket>;
  recommend(
    decisionRef: string,
    optionRef: string,
    input: DecisionReasonInput,
  ): Promise<DecisionEvaluation>;
  decide(
    decisionRef: string,
    optionRef: string,
    input: DecisionReasonInput,
  ): Promise<DecisionOutcome>;
  reopen(
    decisionRef: string,
    input?: { by?: string },
  ): Promise<DecisionEvaluation>;
  evaluate(ref: string): Promise<DecisionEvaluation>;
  list(options?: { all?: boolean }): Promise<DecisionListRow[]>;
  settle(ticket: Ticket): Promise<void>;
}
export interface DecisionHost {
  tickets: Pick<
    TicketApi,
    "get" | "getVersioned" | "list" | "create" | "update"
  >;
  relations: Pick<RelationshipApi, "add">;
  ticketKey(ticket: Ticket): string | null;
}
export type DecisionLock = <T>(
  key: string,
  action: () => Promise<T>,
) => Promise<T>;
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const text = (x: unknown): x is string => typeof x === "string";
const isOpen = (t: Ticket) => t.status !== "done" && t.status !== "cancelled";
const points = (size: TicketSize | null | undefined, fallback: number) =>
  size && Object.hasOwn(SIZE_POINTS, size) ? SIZE_POINTS[size] : fallback;
function requireObject(x: unknown, label: string) {
  if (!isRecord(x)) throw new ValidationError(`${label} must be an object`);
}
function optionalText(x: unknown, label: string) {
  if (x != null && !text(x)) throw new ValidationError(`${label} must be text`);
}
function requireText(x: unknown, message: string): string {
  if (!text(x) || !x.trim()) throw new ValidationError(message);
  return x.trim();
}
function criteriaOf(
  input: string | StoredDecisionCriterion[],
): StoredDecisionCriterion[] {
  const criteria = typeof input === "string" ? parseCriteria(input) : input;
  validateCriteria(criteria);
  return criteria;
}
function optionInput(input: DecisionOptionInput): DecisionOptionInput {
  requireObject(input, "Option");
  requireText(input.title, "An option needs a title");
  validatePlanningFields({
    option: { pros: input.pros, cons: input.cons, scores: input.scores },
  });
  for (
    const [k, v] of Object.entries({
      why: input.why,
      createdBy: input.createdBy,
    })
  ) optionalText(v, k);
  if (input.size !== undefined && !Object.hasOwn(SIZE_POINTS, input.size)) {
    throw new ValidationError("Invalid option size");
  }
  if (
    input.risks !== undefined &&
    (!Array.isArray(input.risks) || !Array.from(input.risks).every(text))
  ) throw new ValidationError("Option risks must be a list of texts");
  return input;
}
function reasonInput(input: DecisionReasonInput, message: string) {
  requireObject(input, "Decision reason");
  optionalText(input.by, "Decision actor");
  return requireText(input.why, message);
}
function subtree(tickets: readonly Ticket[], id: string): Ticket[] {
  const children = new Map<string, Ticket[]>();
  for (const t of tickets) {
    if (t.parentId) {
      const list = children.get(t.parentId) ?? [];
      list.push(t);
      children.set(t.parentId, list);
    }
  }
  const out: Ticket[] = [], stack = [id], seen = new Set([id]);
  while (stack.length) {
    for (const t of children.get(stack.pop()!) ?? []) {
      if (seen.has(t.id)) {
        throw new CycleError("Existing parent cycle in decision plan", {
          id: t.id,
        });
      }
      seen.add(t.id);
      out.push(t);
      stack.push(t.id);
    }
  }
  return out;
}

export function decisionApi(p: DecisionHost, lock: DecisionLock): DecisionApi {
  const all = () => p.tickets.list({ limit: Infinity });
  async function getDecision(ref: string): Promise<TicketVersion> {
    const current = await p.tickets.getVersioned(ref), t = current.ticket;
    if (t.kind !== "decision") {
      throw new ValidationError(`${p.ticketKey(t) ?? t.id} is not a decision`);
    }
    return current;
  }
  async function locked<T>(
    ref: string,
    fn: (current: TicketVersion) => Promise<T>,
  ): Promise<T> {
    const id = (await getDecision(ref)).ticket.id;
    return lock(`decision-${id}`, async () => {
      const current = await getDecision(id);
      if (current.ticket.decision?.pendingTransition) {
        throw new ConflictError(
          "Decision transition requires recovery; run plantool validate",
          { id },
        );
      }
      return fn(current);
    });
  }
  async function writeDecision(
    current: TicketVersion,
    patch: TicketPatch,
    force = false,
  ) {
    return p.tickets.update(current.ticket.id, patch, {
      expectedRevision: current.revision,
      force,
    });
  }
  type Write = {
    current: TicketVersion;
    status: "cancelled" | "done" | "todo";
  };
  async function snapshot(
    ticket: Ticket,
    status: Write["status"],
  ): Promise<Write> {
    const current = await p.tickets.getVersioned(ticket.id);
    if (
      stableJson(current.ticket) !== stableJson(ticket) ||
      current.ticket.decision?.pendingTransition
    ) {
      throw new ConflictError(
        "Decision plan changed or needs recovery; retry after inspecting Git",
        { id: ticket.id },
      );
    }
    return { current, status };
  }
  async function applyTransition(
    current: TicketVersion,
    operation: DecisionTransition["operation"],
    option: string,
    writes: Write[],
    patch: TicketPatch,
  ) {
    const d = current.ticket;
    const pendingTransition: DecisionTransition = {
      operation,
      option,
      startedAt: new Date().toISOString(),
      writes: writes.map((w) => ({
        id: w.current.ticket.id,
        before: w.current.ticket.status,
        after: w.status,
        revision: w.current.revision,
      })),
    };
    // Persist the recovery marker before touching other canonical records.
    const marked = await writeDecision(current, {
      decision: { ...d.decision, pendingTransition },
    }, true);
    const markedVersion = await getDecision(d.id);
    if (stableJson(markedVersion.ticket) !== stableJson(marked)) {
      throw new ConflictError(
        "Decision changed while marking transition; inspect Git",
        { id: d.id },
      );
    }
    const written: Ticket[] = [];
    for (const w of writes) {
      written.push(
        await p.tickets.update(w.current.ticket.id, { status: w.status }, {
          force: true,
          expectedRevision: w.current.revision,
        }),
      );
    }
    // Do not silently overwrite an ordinary edit to a previously written child.
    for (const w of written) {
      if (stableJson(await p.tickets.get(w.id)) !== stableJson(w)) {
        throw new ConflictError(
          "Decision child changed during transition; inspect Git",
          { id: w.id },
        );
      }
    }
    // Clear the marker only with the final decision commit, using the revision
    // of the exact marked record. Failures deliberately leave it visible.
    await writeDecision(markedVersion, patch, true);
  }
  async function child(ref: string, decision: Ticket): Promise<TicketVersion> {
    const current = await p.tickets.getVersioned(ref);
    if (
      current.ticket.parentId !== decision.id ||
      current.ticket.kind !== "option"
    ) throw new ValidationError("The option does not belong to this decision");
    return current;
  }
  async function addOption(
    d: Ticket,
    raw: DecisionOptionInput,
  ): Promise<Ticket> {
    if (d.decision?.chosen) {
      throw new ConflictError("This decision is already made; reopen it first");
    }
    const {
      title,
      why,
      pros = [],
      cons = [],
      scores = {},
      size,
      risks,
      createdBy,
    } = optionInput(raw);
    return p.tickets.create({
      title,
      why,
      kind: "option",
      parentId: d.id,
      size,
      risks,
      createdBy,
      option: { pros, cons, scores },
    });
  }
  async function evaluate(ref: string): Promise<DecisionEvaluation> {
    const d = (await getDecision(ref)).ticket, tickets = await all();
    const criteria = d.decision?.criteria ?? [];
    const options = tickets.filter((t) =>
      t.parentId === d.id && t.kind === "option"
    );
    // Normalize extreme finite weights to avoid overflow while preserving ratios.
    const rawTotal = criteria.reduce((s, c) => s + Number(c.weight) * 5, 0);
    const scale = Number.isFinite(rawTotal * 1000)
      ? 1
      : criteria.reduce((n, c) => Math.max(n, Number(c.weight)), 0);
    const total = criteria.reduce(
      (s, c) => s + Number(c.weight) / scale * 5,
      0,
    );
    const rows: DecisionOptionRow[] = options.map((o) => {
      const scores = o.option?.scores ?? {};
      const rated = criteria.filter((c) => Number.isFinite(scores[c.id]));
      const score = total && rated.length
        ? Math.round(
          1000 * rated.reduce((s, c) =>
            s + Number(c.weight) / scale * scores[c.id], 0) /
            total,
        ) / 1000
        : null;
      const plan = subtree(tickets, o.id);
      const effort = plan.filter(isOpen).reduce((s, t) =>
        s + points(t.size, 2), 0) + points(o.size, 0);
      return {
        id: o.id,
        key: p.ticketKey(o),
        title: o.title,
        status: o.status,
        why: o.why ?? "",
        risks: o.risks ?? [],
        size: o.size ?? null,
        pros: o.option?.pros ?? [],
        cons: o.option?.cons ?? [],
        scores,
        rated: rated.length,
        score,
        effort,
        planned: plan.length,
        chosen: d.decision?.chosen === o.id,
      };
    });
    const ranked = [...rows].sort((a, b) =>
      (b.score ?? -1) - (a.score ?? -1) || a.effort - b.effort ||
      a.title.localeCompare(b.title)
    );
    const best = ranked.find((r) =>
      r.score !== null && r.status !== "cancelled"
    );
    return {
      id: d.id,
      key: p.ticketKey(d),
      question: d.title,
      why: d.why ?? "",
      owner: d.decision?.owner ?? "agent",
      reversible: d.decision?.reversible ?? null,
      decideBy: d.decision?.decideBy ?? null,
      status: d.decision?.chosen
        ? "decided"
        : d.status === "cancelled"
        ? "cancelled"
        : "open",
      criteria,
      options: rows,
      ranking: ranked.map((r) => r.id),
      suggested: best && best.score !== null
        ? {
          option: best.id,
          title: best.title,
          reason: `highest weighted score (${Math.round(best.score * 100)}%)${
            ranked.filter((r) => r.score === best.score).length > 1
              ? ", tie broken by lower effort"
              : ""
          }`,
        }
        : null,
      recommendation: d.decision?.recommendation ?? null,
      chosen: d.decision?.chosen ?? null,
      rationale: d.decision?.rationale ?? "",
      decidedBy: d.decision?.decidedBy ?? null,
      decidedAt: d.decision?.decidedAt ?? null,
    };
  }
  return {
    evaluate,
    async ask(question, raw = {}) {
      requireObject(raw, "Decision options");
      const title = requireText(question, "A decision needs a question");
      const {
        parentId,
        options = [],
        criteria = [],
        owner = "agent",
        reversible,
        decideBy,
        why,
        blocks = [],
        priority,
        createdBy,
        origin,
      } = raw;
      if (!Array.isArray(options)) {
        throw new ValidationError("Decision options must be a list");
      }
      const prepared = Array.from(
        options,
        (o) => optionInput(typeof o === "string" ? { title: o } : o),
      );
      if (!Array.isArray(blocks) || !Array.from(blocks).every(text)) {
        throw new ValidationError(
          "Decision blocks must be a list of ticket references",
        );
      }
      const targets = await Promise.all(blocks.map((b) => p.tickets.get(b)));
      const decision: DecisionMetadata = {
        owner,
        criteria: criteriaOf(criteria),
        chosen: null,
        ...(reversible !== undefined ? { reversible } : {}),
        ...(decideBy !== undefined ? { decideBy } : {}),
      };
      validatePlanningFields({ decision });
      const d = await p.tickets.create({
        title,
        kind: "decision",
        parentId: parentId ?? null,
        why,
        priority,
        createdBy,
        origin,
        decision,
      });
      const created: Ticket[] = [];
      // The new decision has a stable UUID, so even options added by a
      // second API caller are serialized with its initial option creation.
      await locked(d.id, async ({ ticket }) => {
        for (const o of prepared) created.push(await addOption(ticket, o));
        for (const b of targets) await p.relations.add(d.id, b.id, "blocks");
      });
      return { decision: await p.tickets.get(d.id), options: created };
    },
    addOption(ref, input) {
      return locked(ref, ({ ticket }) => addOption(ticket, input));
    },
    async score(ref, scores) {
      requireObject(scores, "Scores");
      const o = await p.tickets.get(ref);
      if (o.kind !== "option" || !o.parentId) {
        throw new ValidationError("Only options can be scored");
      }
      return locked(o.parentId, async ({ ticket: d }) => {
        const current = await child(o.id, d), crit = d.decision?.criteria ?? [];
        const next = { ...(current.ticket.option?.scores ?? {}) };
        for (const [k, v] of Object.entries(scores)) {
          const c = crit.find((c) =>
            c.id === k || c.id === slug(k) ||
            c.name.toLocaleLowerCase() === k.toLocaleLowerCase()
          );
          if (!c) {
            throw new ValidationError(
              `Unknown criterion "${k}"; known: ${
                crit.map((c) => c.id).join(", ") ||
                "none (add criteria to the decision first)"
              }`,
            );
          }
          if ((!text(v) && typeof v !== "number") || (text(v) && !v.trim())) {
            throw new ValidationError("Scores go from 0 to 5");
          }
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0 || n > 5) {
            throw new ValidationError("Scores go from 0 to 5");
          }
          // Own-property definition also handles valid ids such as "constructor".
          Object.defineProperty(next, c.id, {
            value: n,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        return p.tickets.update(o.id, {
          option: { ...(current.ticket.option ?? {}), scores: next },
        }, { expectedRevision: current.revision });
      });
    },
    async setCriteria(ref, criteria) {
      const value = criteriaOf(criteria);
      return locked(
        ref,
        (current) =>
          writeDecision(current, {
            decision: { ...(current.ticket.decision ?? {}), criteria: value },
          }),
      );
    },
    async recommend(ref, optionRef, input) {
      const why = reasonInput(input, "Explain the recommendation with --why");
      return locked(ref, async (current) => {
        const d = current.ticket, o = (await child(optionRef, d)).ticket;
        await writeDecision(current, {
          decision: {
            ...(d.decision ?? {}),
            recommendation: {
              option: o.id,
              why,
              by: input.by ?? "agent",
              at: new Date().toISOString(),
            },
          },
        });
        return evaluate(d.id);
      });
    },
    async decide(ref, optionRef, input) {
      const why = reasonInput(
        input,
        "Say why with --why; the reason is kept with the decision",
      );
      return locked(ref, async (current) => {
        const d = current.ticket;
        if (d.decision?.chosen) {
          throw new ConflictError(
            "This decision is already made; reopen it to change it",
            { chosen: d.decision.chosen },
          );
        }
        const o = (await child(optionRef, d)).ticket;
        if (o.status === "cancelled") {
          throw new ValidationError("This option was cancelled");
        }
        const decider = input.by ?? "unknown",
          owner = d.decision?.owner ?? "agent";
        if (owner === "human" && decider !== "human") {
          throw new ConflictError(
            "A person decides this. Ask them, then record their answer with --by human",
            { owner, by: decider },
          );
        }
        const tickets = await all();
        const toCancel = tickets.filter((t) =>
          t.parentId === d.id && t.kind === "option" && t.id !== o.id
        ).flatMap((t) => [t, ...subtree(tickets, t.id)]).filter(isOpen);
        const plan = subtree(tickets, o.id).filter(isOpen);
        const writes = await Promise.all(
          toCancel.map((t) => snapshot(t, "cancelled")),
        );
        if (!plan.length) writes.push(await snapshot(o, "done"));
        const cancelled = toCancel.map((t) => t.id);
        await applyTransition(current, "decide", o.id, writes, {
          status: "done",
          decision: {
            ...(d.decision ?? {}),
            chosen: o.id,
            rationale: why,
            decidedBy: decider,
            decidedAt: new Date().toISOString(),
            cancelled,
          },
        });
        return {
          ...await evaluate(d.id),
          cancelled,
          activated: plan.map((t) => ({
            id: t.id,
            key: p.ticketKey(t),
            title: t.title,
          })),
        };
      });
    },
    async reopen(ref, input = {}) {
      requireObject(input, "Reopen options");
      optionalText(input.by, "Decision actor");
      return locked(ref, async (current) => {
        const d = current.ticket, decision = d.decision;
        if (!decision?.chosen) return evaluate(d.id);
        if ((decision.owner ?? "agent") === "human" && input.by !== "human") {
          throw new ConflictError(
            "A person decides this. Ask them before reopening it, then pass --by human",
            { owner: "human", by: input.by ?? "unknown" },
          );
        }
        const writes: Write[] = [];
        for (const id of new Set(decision.cancelled ?? [])) {
          const t = await p.tickets.getVersioned(id);
          if (t.ticket.status === "cancelled") {
            writes.push({ current: t, status: "todo" });
          }
        }
        const chosen = await p.tickets.getVersioned(decision.chosen);
        if (chosen.ticket.status === "done") {
          writes.push({ current: chosen, status: "todo" });
        }
        const {
          chosen: _c,
          rationale: _r,
          decidedBy: _b,
          decidedAt: _a,
          cancelled: _x,
          ...rest
        } = decision;
        await applyTransition(current, "reopen", decision.chosen, writes, {
          status: "todo",
          decision: { ...rest, chosen: null },
        });
        return evaluate(d.id);
      });
    },
    async settle(ticket) {
      // Called while the child ticket write lock is held. Do not acquire a
      // decision mutation lock here (decide may need that child lock).
      if (!ticket.parentId) return;
      const parent = await p.tickets.getVersioned(ticket.parentId).catch(() =>
        null
      );
      if (
        !parent || parent.ticket.kind !== "option" || !isOpen(parent.ticket) ||
        !parent.ticket.parentId
      ) return;
      const d = await p.tickets.get(parent.ticket.parentId).catch(() => null);
      if (
        d?.decision?.pendingTransition ||
        d?.decision?.chosen !== parent.ticket.id
      ) return;
      if (
        (await all()).filter((t) => t.parentId === parent.ticket.id).every(
          (t) => !isOpen(t),
        )
      ) {
        await p.tickets.update(parent.ticket.id, { status: "done" }, {
          force: true,
          expectedRevision: parent.revision,
        }).catch((error) => {
          if (!(error instanceof ConflictError)) throw error;
        });
      }
    },
    async list(input = {}) {
      requireObject(input, "Decision list options");
      const { all: includeDecided = false } = input;
      if (typeof includeDecided !== "boolean") {
        throw new ValidationError("Decision list all must be a boolean");
      }
      const tickets = await all(),
        byId = new Map(tickets.map((t) => [t.id, t])),
        rows: DecisionListRow[] = [];
      for (
        const d of tickets.filter((t) =>
          t.kind === "decision" &&
          (includeDecided || (!t.decision?.chosen && t.status !== "cancelled"))
        )
      ) {
        const e = await evaluate(d.id),
          anc: string[] = [],
          seen = new Set([d.id]);
        let id = d.parentId;
        while (id) {
          const cur = byId.get(id);
          if (!cur) break;
          if (seen.has(id)) {
            throw new CycleError("Existing parent cycle in decision path", {
              id,
            });
          }
          seen.add(id);
          anc.unshift(cur.title);
          id = cur.parentId;
        }
        rows.push({
          id: d.id,
          key: e.key,
          question: e.question,
          owner: e.owner,
          reversible: e.reversible,
          decideBy: e.decideBy,
          status: e.status,
          options: e.options.length,
          suggested: e.suggested?.title ?? null,
          recommendation: e.recommendation
            ? e.options.find((o) => o.id === e.recommendation?.option)?.title ??
              null
            : null,
          path: anc,
          priority: d.priority,
        });
      }
      return rows.sort((a, b) =>
        (a.owner === "human" ? 0 : 1) - (b.owner === "human" ? 0 : 1) ||
        (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) ||
        a.question.localeCompare(b.question)
      );
    },
  };
}
