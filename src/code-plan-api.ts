// Canonical ticket code-plan mutation API.
import { ValidationError } from "./errors.ts";
import {
  CODE_PLAN_KEYS,
  type CodePlanKey,
  type CodeStage,
  normalizeEntry,
} from "./design-model.ts";
import { type TicketLockHost, withTicketLock } from "./checkout-lock.ts";
import type { CodePlan, Ticket } from "./planning-types.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { ComponentApi } from "./component-api.ts";

export interface CodePlanOptionsByKey {
  implements: {
    stage?: CodeStage;
    needs?: never;
    requires?: never;
    provides?: never;
  };
  consumes: {
    needs?: CodeStage;
    requires?: string[];
    provides?: string[];
    stage?: never;
  };
  changes: { stage?: never; needs?: never; requires?: never; provides?: never };
}
export type CodePlanOptions<K extends CodePlanKey = CodePlanKey> =
  CodePlanOptionsByKey[K];
export interface CodePlanApi {
  get(ticketId: string): Promise<CodePlan>;
  add<K extends CodePlanKey>(
    ticketId: string,
    key: K,
    componentRef: string,
    options?: CodePlanOptions<K>,
  ): Promise<Ticket>;
  remove(
    ticketId: string,
    key: CodePlanKey,
    componentRef: string,
  ): Promise<Ticket>;
}
export interface CodePlanHost extends TicketLockHost {
  tickets: Pick<TicketApi, "get" | "getVersioned" | "update">;
  components: Pick<ComponentApi, "resolve">;
}
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
function checkKey(key: unknown): asserts key is CodePlanKey {
  if (!CODE_PLAN_KEYS.some((k) => k === key)) {
    throw new ValidationError(
      `Code plan entry must be one of: ${CODE_PLAN_KEYS.join(", ")}`,
    );
  }
}
function checkedOptions(
  key: CodePlanKey,
  raw: unknown,
): Record<string, unknown> {
  if (!isRecord(raw)) {
    throw new ValidationError("Code plan options must be an object");
  }
  const allowed = key === "implements"
    ? ["stage"]
    : key === "consumes"
    ? ["needs", "requires", "provides"]
    : [];
  const known = ["stage", "needs", "requires", "provides"],
    out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(raw)) {
    if (!known.includes(field)) {
      throw new ValidationError(`Unknown code plan option: ${field}`);
    }
    // CLI passes unselected flags as undefined; omitted flags are not errors.
    if (value === undefined) continue;
    if (!allowed.includes(field)) {
      throw new ValidationError(
        `Code plan option ${field} does not apply to ${key}`,
      );
    }
    out[field] = value;
  }
  return out;
}
export function codePlanApi(p: CodePlanHost): CodePlanApi {
  return {
    async get(ticketId) {
      return (await p.tickets.get(ticketId)).codePlan ?? {};
    },
    async add(ticketId, key, componentRef, options = {}) {
      checkKey(key);
      const input = checkedOptions(key, options);
      return withTicketLock(p, ticketId, async (id) => {
        const comp = await p.components.resolve(componentRef);
        const { ticket, revision } = await p.tickets.getVersioned(id);
        const plan = structuredClone(ticket.codePlan ?? {});
        const entry = normalizeEntry(key, { ...input, component: comp.id });
        plan[key] = [
          ...(plan[key] ?? []).filter((e) => e.component !== comp.id),
          entry,
        ];
        return p.tickets.update(id, { codePlan: plan }, {
          expectedRevision: revision,
          force: true,
        });
      });
    },
    async remove(ticketId, key, componentRef) {
      checkKey(key);
      return withTicketLock(p, ticketId, async (id) => {
        const comp = await p.components.resolve(componentRef);
        const { ticket, revision } = await p.tickets.getVersioned(id);
        const plan = structuredClone(ticket.codePlan ?? {});
        const entries = (plan[key] ?? []).filter((e) =>
          e.component !== comp.id
        );
        if (entries.length) plan[key] = entries;
        else delete plan[key];
        return p.tickets.update(id, {
          codePlan: Object.keys(plan).length ? plan : null,
        }, { expectedRevision: revision, force: true });
      });
    },
  };
}
