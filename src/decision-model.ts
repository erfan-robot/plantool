// Canonical decision payload and readiness contracts. No IO or external dependencies.
import { checkId } from "./storage-primitives.ts";
import { ValidationError } from "./errors.ts";
import type { Ticket } from "./planning-types.ts";

export const TICKET_SIZES = Object.freeze(["xs", "s", "m", "l", "xl"] as const);
export type TicketSize = typeof TICKET_SIZES[number];
export const SIZE_POINTS = Object.freeze({ xs: 1, s: 2, m: 3, l: 5, xl: 8 });
export type DecisionOwner = "human" | "agent";
export interface DecisionCriterion {
  id: string;
  name: string;
  weight: number;
}
// The old validator accepted numeric strings. Keep that legacy representation
// readable without coercing or rewriting persisted metadata.
export type StoredDecisionCriterion = Omit<DecisionCriterion, "weight"> & {
  weight: number | string;
};
export interface DecisionRecommendation extends Record<string, unknown> {
  option: string;
  why: string;
  by: string;
  at: string;
}
/** Durable interruption marker, stored in the canonical decision record before
 * the first child write. It describes intended writes, not a transaction log. */
export interface DecisionTransition {
  operation: "decide" | "reopen";
  option: string;
  startedAt: string;
  writes: Array<
    { id: string; before: string; after: string; revision: string }
  >;
}
export interface DecisionMetadata extends Record<string, unknown> {
  owner?: DecisionOwner;
  criteria?: StoredDecisionCriterion[];
  chosen?: string | null;
  reversible?: boolean;
  decideBy?: string | null;
  recommendation?: DecisionRecommendation | null;
  rationale?: string;
  decidedBy?: string | null;
  decidedAt?: string | null;
  cancelled?: string[];
  pendingTransition?: DecisionTransition;
}
export interface OptionMetadata extends Record<string, unknown> {
  pros?: string[];
  cons?: string[];
  scores?: Record<string, number>;
}
const CRIT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isDate = (value: unknown): value is string =>
  isText(value) && Number.isFinite(Date.parse(value));
const strList = (value: unknown, name: string) => {
  if (
    value !== undefined &&
    (!Array.isArray(value) || !Array.from(value).every(isText))
  ) {
    throw new ValidationError(`${name} must be a list of texts`);
  }
};
export const slug = (value: unknown): string =>
  String(value ?? "").toLocaleLowerCase().normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) ||
  "criterion";

export function validateCriteria(
  value: unknown,
): asserts value is StoredDecisionCriterion[] {
  const fail = (): never => {
    throw new ValidationError(
      "decision.criteria must be a list of unique {id, name, weight>0} with finite weights",
    );
  };
  if (!Array.isArray(value)) return fail();
  const ids = new Set<string>();
  for (const criterion of value) {
    if (
      !isRecord(criterion) || !isText(criterion.id) ||
      !CRIT_RE.test(criterion.id) || !isText(criterion.name) ||
      !criterion.name.trim() ||
      !["number", "string"].includes(typeof criterion.weight) ||
      !Number.isFinite(Number(criterion.weight)) ||
      Number(criterion.weight) <= 0 ||
      ids.has(criterion.id)
    ) return fail();
    ids.add(criterion.id);
  }
}
export function validatePlanningFields(
  t: Readonly<Record<string, unknown>>,
): void {
  if (t.decision != null) {
    const d = t.decision;
    if (!isRecord(d)) throw new ValidationError("decision must be an object");
    if (d.owner !== undefined && d.owner !== "human" && d.owner !== "agent") {
      throw new ValidationError("decision.owner must be human or agent");
    }
    if (d.criteria !== undefined) validateCriteria(d.criteria);
    if (d.chosen != null && !isText(d.chosen)) {
      throw new ValidationError("decision.chosen must be an option id");
    }
    if (d.reversible !== undefined && typeof d.reversible !== "boolean") {
      throw new ValidationError("decision.reversible must be true or false");
    }
    if (d.decideBy != null && !isDate(d.decideBy)) {
      throw new ValidationError("decision.decideBy must be a date");
    }
    if (d.rationale !== undefined && !isText(d.rationale)) {
      throw new ValidationError("decision.rationale must be text");
    }
    if (d.decidedBy != null && !isText(d.decidedBy)) {
      throw new ValidationError("decision.decidedBy must be text");
    }
    if (d.decidedAt != null && !isDate(d.decidedAt)) {
      throw new ValidationError("decision.decidedAt must be a date");
    }
    strList(d.cancelled, "decision.cancelled");
    if (d.pendingTransition !== undefined) {
      const m = d.pendingTransition;
      if (
        !isRecord(m) ||
        (m.operation !== "decide" && m.operation !== "reopen") ||
        !isDate(m.startedAt) || !Array.isArray(m.writes)
      ) {
        throw new ValidationError("Invalid decision.pendingTransition");
      }
      checkId(m.option);
      const seen = new Set<string>();
      for (const w of m.writes) {
        if (
          !isRecord(w) || !isText(w.before) ||
          !isText(w.after) ||
          !["cancelled", "done", "todo"].includes(w.after) ||
          !isText(w.revision) || !/^[a-f0-9]{64}$/.test(w.revision)
        ) {
          throw new ValidationError("Invalid decision.pendingTransition write");
        }
        checkId(w.id);
        if (seen.has(w.id)) {
          throw new ValidationError(
            "Duplicate decision.pendingTransition write",
          );
        }
        seen.add(w.id);
      }
    }
    if (d.recommendation != null) {
      const r = d.recommendation;
      if (
        !isRecord(r) || !isText(r.option) || !isText(r.why) || !isText(r.by) ||
        !isDate(r.at)
      ) {
        throw new ValidationError(
          "decision.recommendation must contain option, why, by and date",
        );
      }
    }
  }
  if (t.option != null) {
    const o = t.option;
    if (!isRecord(o)) throw new ValidationError("option must be an object");
    strList(o.pros, "option.pros");
    strList(o.cons, "option.cons");
    if (
      o.scores !== undefined &&
      (!isRecord(o.scores) ||
        Object.entries(o.scores).some(([k, v]) =>
          !CRIT_RE.test(k) || typeof v !== "number" || !Number.isFinite(v) ||
          v < 0 || v > 5
        ))
    ) {
      throw new ValidationError(
        "option.scores must map criteria to numbers from 0 to 5",
      );
    }
  }
}

/** Parses "Performance:3, Team knowledge:2" into canonical numeric criteria. */
export function parseCriteria(
  text: string | null | undefined,
): DecisionCriterion[] {
  if (!text) return [];
  const out: DecisionCriterion[] = [];
  for (
    const part of String(text).split(",").map((s) => s.trim()).filter(Boolean)
  ) {
    const m = /^(.*?)(?::\s*(\d+(?:\.\d+)?))?$/.exec(part);
    if (!m) throw new ValidationError(`Invalid criterion: ${part}`);
    const name = m[1].trim(), weight = m[2] ? Number(m[2]) : 1;
    if (!name || !Number.isFinite(weight) || weight <= 0) {
      throw new ValidationError(`Invalid criterion: ${part}`);
    }
    const id = slug(name);
    if (out.some((c) => c.id === id)) {
      throw new ValidationError(`Duplicate criterion: ${name}`);
    }
    out.push({ id, name, weight });
  }
  return out;
}

type DecisionNode = Pick<
  Ticket,
  "id" | "parentId" | "kind" | "title" | "decision" | "evaluation"
>;
export interface DecisionGraph {
  byId: ReadonlyMap<string, DecisionNode>;
}
/** The legacy readiness policy is preserved. Corrupt parent cycles cannot
 * trap the walker; project validation reports the structural cycle separately. */
export function decisionReasons(
  g: DecisionGraph,
  ticket: DecisionNode,
): string[] {
  const reasons: string[] = [];
  if (ticket.decision?.pendingTransition) {
    reasons.push("decision transition requires recovery (plantool validate)");
  }
  if (ticket.kind === "option") {
    reasons.push("options are answers to a decision, not work items");
  }
  if (
    ticket.kind === "decision" &&
    (ticket.decision?.owner ?? "human") === "human"
  ) reasons.push("a person has to make this decision (plantool decisions)");
  const seen = new Set([ticket.id]);
  let parent = ticket.parentId ? g.byId.get(ticket.parentId) : undefined;
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    if (parent.kind === "option") {
      const decision = parent.parentId
        ? g.byId.get(parent.parentId)
        : undefined;
      if (!decision?.decision?.chosen && !ticket.evaluation) {
        reasons.push(
          `waits for the decision "${
            decision?.title ?? parent.parentId
          }" (option "${parent.title}" is not chosen yet)`,
        );
      }
      break;
    }
    parent = parent.parentId ? g.byId.get(parent.parentId) : undefined;
  }
  return reasons;
}
