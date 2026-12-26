// Checklists: reusable lists of parts that expand a ticket into everything it really needs
// ("a header is not just a header": logo, navigation, burger menu, states, accessibility ...).
// Built-in checklists ship with plantool; a project can add or override them in .plan/checklists/<name>.json.
import fs from "node:fs/promises";
import path from "node:path";
import { NotFoundError, PlanError, ValidationError } from "./errors.ts";
import type { Project } from "./project-api-types.ts";
import type { Diagnostic, Ticket } from "./planning-types.ts";

import {
  BUILTIN_CHECKLISTS,
  type ChecklistCriterion,
  type ChecklistDefinition,
  type ChecklistItem,
  NAME_RE,
  type TicketOrigin,
  validateChecklist,
} from "./checklist-model.ts";

export type ChecklistSource = "built-in" | "project";
type SourcedChecklist = ChecklistDefinition & { source: ChecklistSource };
export type ResolvedChecklist = Omit<SourcedChecklist, "items"> & {
  items: (ChecklistItem & { from: string })[];
};
export type ChecklistItemState =
  | "done"
  | "cancelled"
  | "planned"
  | "skipped"
  | "answered"
  | "open";
export interface ChecklistCoverageItem {
  id: string;
  title: string;
  why: string;
  optional: boolean;
  from: string;
  state: ChecklistItemState;
  ticket:
    | { id: string; key: string | null; title: string; status: string }
    | null;
  reason?: string;
  answer?: string;
}
export interface ChecklistCoverage {
  ticketId: string;
  checklist: {
    name: string;
    title?: string;
    source?: ChecklistSource;
    missing?: true;
  } | null;
  error?: string;
  items: ChecklistCoverageItem[];
  missing: string[];
  undecided: string[];
}
export interface ChecklistApplyOptions {
  only?: string[];
  includeOptional?: boolean;
  dryRun?: boolean;
}
export interface ChecklistApplyResult {
  ticketId: string;
  checklist: string;
  created: { item: string; id: string; key: string | null; title: string }[];
  create?: { item: string; title: string; optional: boolean }[];
  coverage?: ChecklistCoverage;
}
export interface ChecklistApi {
  list(): Promise<
    {
      name: string;
      title: string;
      description: string;
      extends: string | null;
      source: ChecklistSource;
      items: number;
    }[]
  >;
  get(name: string): Promise<ResolvedChecklist>;
  suggest(
    ticketRef: string,
    options?: { limit?: number },
  ): Promise<{ name: string; title: string; score: number }[]>;
  coverage(ticketRef: string): Promise<ChecklistCoverage>;
  apply(
    ticketRef: string,
    name: string,
    options?: ChecklistApplyOptions,
  ): Promise<ChecklistApplyResult>;
  skip(
    ticketRef: string,
    itemId: string,
    reason: string | null,
  ): Promise<ChecklistCoverage>;
  answer(
    ticketRef: string,
    itemId: string,
    note: string | null,
  ): Promise<ChecklistCoverage>;
  detach(ticketRef: string): Promise<Ticket>;
  init(
    name: string,
    options?: { from?: string },
  ): Promise<{ name: string; file: string }>;
  check(): Promise<Diagnostic[]>;
}
/** Minimal host contracts keep the API independent of the remaining JS project implementation. */
export interface ChecklistHost {
  root: string;
  dir: string;
  tickets: Pick<Project["tickets"], "get" | "list" | "create" | "update">;
  relations: Pick<Project["relations"], "add">;
  decisions: {
    ask(
      question: string,
      options: {
        parentId: string;
        why?: string;
        options: string[];
        criteria: string | ChecklistCriterion[];
        owner?: "human" | "agent";
        reversible?: boolean;
        origin: TicketOrigin;
      },
    ): Promise<{ decision: Ticket }>;
  };
  ticketKey(ticket: Ticket): string | null;
  checklists?: ChecklistApi;
}
const errorCode = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export {
  BUILTIN_CHECKLISTS,
  validateTicketChecklist,
  validateTicketOrigin,
} from "./checklist-model.ts";

const words = (s: unknown) => String(s ?? "").toLocaleLowerCase();
function matchScore(bp: ChecklistDefinition, ticket: Ticket): number {
  const title = words(ticket.title),
    text = `${title} ${words(ticket.description)}`,
    labels = (ticket.labels ?? []).map(words);
  if (labels.includes(`checklist:${bp.name}`)) return 100;
  let score = 0;
  for (const m of bp.match ?? []) {
    const re = new RegExp(
      `(^|[^a-z0-9])${
        m.toLocaleLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      }s?([^a-z0-9]|$)`,
    );
    if (re.test(title)) score += 3;
    else if (re.test(text)) score += 1;
    if (labels.includes(m.toLocaleLowerCase())) score += 3;
  }
  return score;
}

export function attachChecklistApi<P extends ChecklistHost>(
  p: P,
): P & { checklists: ChecklistApi } {
  const dir = path.join(p.dir, "checklists");
  async function local() {
    let names: string[] = [];
    try {
      names = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
    } catch (e) {
      if (errorCode(e) !== "ENOENT") throw e;
    }
    const out: SourcedChecklist[] = [];
    for (const f of names.sort()) {
      const file = path.join(dir, f);
      let raw: unknown;
      try {
        raw = JSON.parse(await fs.readFile(file, "utf8"));
      } catch (e) {
        throw new ValidationError(
          `Checklist file ${f} is not valid JSON: ${errorMessage(e)}`,
        );
      }
      const bp = validateChecklist(raw, `.plan/checklists/${f}`);
      if (`${bp.name}.json` !== f) {
        throw new ValidationError(
          `Checklist file ${f} must be named ${bp.name}.json`,
        );
      }
      out.push({ ...bp, source: "project" });
    }
    return out;
  }
  async function all() {
    const map = new Map<string, SourcedChecklist>(
      BUILTIN_CHECKLISTS.map((b) => [b.name, { ...b, source: "built-in" }]),
    );
    for (const b of await local()) map.set(b.name, b);
    return map;
  }
  /** Items including inherited ones; a child checklist can override an inherited item by id. */
  function resolve(
    map: ReadonlyMap<string, SourcedChecklist>,
    name: string,
    seen = new Set<string>(),
  ): ResolvedChecklist {
    const bp = map.get(name);
    if (!bp) throw new NotFoundError(`Unknown checklist: ${name}`);
    if (seen.has(name)) {
      throw new ValidationError(`Checklist inheritance cycle at ${name}`);
    }
    seen.add(name);
    const own = bp.items.map((i) => ({ ...i, from: name }));
    const inherited = bp.extends
      ? resolve(map, bp.extends, seen).items.filter((i) =>
        !own.some((o) => o.id === i.id)
      )
      : [];
    return { ...bp, items: [...own, ...inherited] };
  }
  async function coverage(ticketRef: string): Promise<ChecklistCoverage> {
    const ticket = await p.tickets.get(ticketRef);
    if (!ticket.checklist) {
      return {
        ticketId: ticket.id,
        checklist: null,
        items: [],
        missing: [],
        undecided: [],
      };
    }
    const map = await all();
    let bp: ResolvedChecklist;
    try {
      bp = resolve(map, ticket.checklist.name);
    } catch (e) {
      return {
        ticketId: ticket.id,
        checklist: { name: ticket.checklist.name, missing: true },
        error: errorMessage(e),
        items: [],
        missing: [],
        undecided: [],
      };
    }
    const children = (await p.tickets.list({ limit: Infinity })).filter((t) =>
      t.parentId === ticket.id
    );
    const skipped = ticket.checklist.skipped ?? {},
      answered = ticket.checklist.answered ?? {};
    const items = bp.items.map((i): ChecklistCoverageItem => {
      const child = children.find((c) =>
        c.origin?.checklist === bp.name && c.origin?.item === i.id
      ) ?? children.find((c) =>
        c.origin?.item === i.id
      );
      const state = child
        ? (child.status === "done"
          ? "done"
          : child.status === "cancelled"
          ? "cancelled"
          : "planned")
        : skipped[i.id] !== undefined
        ? "skipped"
        : answered[i.id] !== undefined
        ? "answered"
        : "open";
      return {
        id: i.id,
        title: i.title,
        why: i.why ?? "",
        optional: !!i.optional,
        from: i.from,
        state,
        ticket: child
          ? {
            id: child.id,
            key: p.ticketKey(child),
            title: child.title,
            status: child.status,
          }
          : null,
        reason: skipped[i.id],
        answer: answered[i.id],
      };
    });
    return {
      ticketId: ticket.id,
      checklist: { name: bp.name, title: bp.title, source: bp.source },
      items,
      missing: items.filter((i) => i.state === "open" && !i.optional).map((i) =>
        i.id
      ),
      undecided: items.filter((i) => i.state === "open" && i.optional).map(
        (i) => i.id,
      ),
    };
  }
  const checklists: ChecklistApi = {
    async list() {
      return [...(await all()).values()].map((b) => ({
        name: b.name,
        title: b.title ?? b.name,
        description: b.description ?? "",
        extends: b.extends ?? null,
        source: b.source,
        items: b.items.length,
      }));
    },
    async get(name) {
      return resolve(await all(), name);
    },
    async suggest(ticketRef, { limit = 3 } = {}) {
      const ticket = await p.tickets.get(ticketRef);
      return [...(await all()).values()].map((b) => ({
        name: b.name,
        title: b.title ?? b.name,
        score: matchScore(b, ticket) + (ticket.kind === b.name ? 3 : 0),
      })).filter((x) => x.score >= 3).sort((a, b) =>
        b.score - a.score || a.name.localeCompare(b.name)
      ).slice(0, limit);
    },
    coverage,
    /**
     * Attach a checklist and create child tickets for the chosen items (default: all required items not yet covered;
     * `only: []` attaches without creating anything). Whether an item becomes a ticket is the planner's call per item:
     * work becomes a ticket (apply), information is answered on the ticket itself (answer), the rest is skipped (skip).
     */
    async apply(
      ticketRef,
      name,
      { only, includeOptional = false, dryRun = false } = {},
    ) {
      const ticket = await p.tickets.get(ticketRef);
      if (ticket.checklist && ticket.checklist.name !== name) {
        throw new PlanError(
          `Ticket already uses checklist ${ticket.checklist.name}`,
          "CONFLICT",
          { checklist: ticket.checklist.name },
        );
      }
      const bp = resolve(await all(), name);
      if (only) {
        for (const id of only) {
          if (!bp.items.some((i) => i.id === id)) {
            throw new ValidationError(`Checklist ${name} has no item ${id}`);
          }
        }
      }
      const before = ticket.checklist ? await coverage(ticket.id) : null;
      const covered = new Set(
        before
          ? before.items.filter((i) => i.state !== "open").map((i) => i.id)
          : [],
      );
      const chosen = bp.items.filter((i) =>
        !covered.has(i.id) &&
        (only ? only.includes(i.id) : (includeOptional || !i.optional))
      );
      if (dryRun) {
        return {
          ticketId: ticket.id,
          checklist: name,
          create: chosen.map((i) => ({
            item: i.id,
            title: i.title,
            optional: !!i.optional,
          })),
          created: [],
        };
      }
      if (!ticket.checklist) {
        await p.tickets.update(ticket.id, { checklist: { name, skipped: {} } });
      }
      const created: ChecklistApplyResult["created"] = [];
      for (const i of chosen) {
        const description = [
          i.why,
          i.description,
          `From checklist ${
            bp.title ?? bp.name
          } › ${i.id} (parent: ${ticket.title}).`,
        ].filter(Boolean).join("\n\n");
        const child = i.kind === "decision"
          ? (await p.decisions.ask(i.title, {
            parentId: ticket.id,
            why: i.why,
            options: i.options ?? [],
            criteria: i.criteria ?? [],
            owner: i.owner,
            reversible: i.reversible,
            origin: { checklist: name, item: i.id },
          })).decision
          : await p.tickets.create({
            title: i.title,
            description,
            why: i.why || undefined,
            acceptance: i.acceptance?.map((text) => ({ text, met: false })),
            kind: i.kind ?? "task",
            parentId: ticket.id,
            labels: i.labels ?? [],
            origin: { checklist: name, item: i.id },
          });
        created.push({
          item: i.id,
          id: child.id,
          key: p.ticketKey(child),
          title: child.title,
        });
      }
      // `after` on an item makes its ticket wait for the tickets of the listed items (created now or earlier).
      const idOf = new Map(created.map((c) => [c.item, c.id]));
      for (const c of before?.items ?? []) {
        if (c.ticket?.id && !idOf.has(c.id)) idOf.set(c.id, c.ticket.id);
      }
      for (const i of chosen) {
        for (const dep of i.after ?? []) {
          const from = idOf.get(dep), to = idOf.get(i.id);
          if (from && to && from !== to) {
            await p.relations.add(from, to, "blocks").catch((e) => {
              if (errorCode(e) !== "DUPLICATE_RELATION") throw e;
            });
          }
        }
      }
      return {
        ticketId: ticket.id,
        checklist: name,
        created,
        coverage: await coverage(ticket.id),
      };
    },
    /** Record that an item does not apply, with a reason (or remove that decision with reason=null). */
    async skip(ticketRef, itemId, reason) {
      const ticket = await p.tickets.get(ticketRef);
      if (!ticket.checklist) {
        throw new ValidationError(
          "This ticket has no checklist; apply one first",
        );
      }
      const bp = resolve(await all(), ticket.checklist.name);
      if (!bp.items.some((i) => i.id === itemId)) {
        throw new ValidationError(`Checklist ${bp.name} has no item ${itemId}`);
      }
      const skipped = { ...(ticket.checklist.skipped ?? {}) };
      if (reason === null) delete skipped[itemId];
      else {
        if (typeof reason !== "string" || !reason.trim()) {
          throw new ValidationError(
            "Give a short reason why the item does not apply",
          );
        }
        skipped[itemId] = reason.trim();
      }
      const answered = { ...(ticket.checklist.answered ?? {}) };
      if (reason !== null) delete answered[itemId];
      await p.tickets.update(ticket.id, {
        checklist: { ...ticket.checklist, skipped, answered },
      });
      return coverage(ticket.id);
    },
    /** Record that an item is answered on the ticket itself (description, acceptance, files ...) and needs no ticket of its own; note=null removes it. */
    async answer(ticketRef, itemId, note) {
      const ticket = await p.tickets.get(ticketRef);
      if (!ticket.checklist) {
        throw new ValidationError(
          "This ticket has no checklist; attach one first (plantool checklist attach TICKET NAME)",
        );
      }
      const bp = resolve(await all(), ticket.checklist.name);
      if (!bp.items.some((i) => i.id === itemId)) {
        throw new ValidationError(`Checklist ${bp.name} has no item ${itemId}`);
      }
      const answered = { ...(ticket.checklist.answered ?? {}) },
        skipped = { ...(ticket.checklist.skipped ?? {}) };
      if (note === null) delete answered[itemId];
      else {
        if (typeof note !== "string" || !note.trim()) {
          throw new ValidationError(
            "Say where on the ticket the item is answered, or give the answer",
          );
        }
        answered[itemId] = note.trim();
        delete skipped[itemId];
      }
      await p.tickets.update(ticket.id, {
        checklist: { ...ticket.checklist, skipped, answered },
      });
      return coverage(ticket.id);
    },
    async detach(ticketRef) {
      const ticket = await p.tickets.get(ticketRef);
      const { checklist: _b, ...rest } = ticket;
      await p.tickets.update(ticket.id, { checklist: null });
      return rest;
    },
    /** Write a built-in (or new empty) checklist into .plan/checklists/ so the project can customise it. */
    async init(name, { from } = {}) {
      if (typeof name !== "string" || !NAME_RE.test(name)) {
        throw new ValidationError(
          "Checklist name must be lowercase letters, digits and dashes",
        );
      }
      const file = path.join(dir, `${name}.json`);
      const base = from
        ? BUILTIN_CHECKLISTS.find((b) => b.name === from) ??
          (await local()).find((b) => b.name === from)
        : BUILTIN_CHECKLISTS.find((b) => b.name === name);
      if (from && !base) throw new NotFoundError(`Unknown checklist: ${from}`);
      const bp: ChecklistDefinition & { source?: ChecklistSource } = base
        ? { ...structuredClone(base), name, source: undefined }
        : {
          name,
          title: name,
          description: "",
          match: [name],
          items: [{
            id: "first-item",
            title: "Describe what this kind of ticket always needs",
            why: "",
          }],
        };
      delete bp.source;
      validateChecklist(bp);
      await fs.mkdir(dir, { recursive: true });
      try {
        await fs.writeFile(file, `${JSON.stringify(bp, null, 2)}\n`, {
          flag: "wx",
        });
      } catch (e) {
        if (errorCode(e) === "EEXIST") {
          throw new PlanError(
            `Checklist ${name} already exists in .plan/checklists/`,
            "CONFLICT",
          );
        }
        throw e;
      }
      return {
        name,
        file: path.relative(p.root, file).split(path.sep).join("/"),
      };
    },
    /** Project-wide check: tickets with missing checklist items, and tickets that look like a checklist but have none. */
    async check() {
      const tickets = await p.tickets.list({ limit: Infinity });
      const map = await all();
      const warnings: Diagnostic[] = [];
      for (const t of tickets) {
        if (["done", "cancelled"].includes(t.status) || t.origin) continue;
        if (t.checklist) {
          const c = await coverage(t.id);
          if (c.error) {
            warnings.push({
              code: "CHECKLIST_MISSING",
              ticketId: t.id,
              message: `${
                p.ticketKey(t) ?? t.id
              } uses unknown checklist ${t.checklist.name}`,
            });
          }
          if (c.missing.length) {
            warnings.push({
              code: "CHECKLIST_ITEMS_MISSING",
              ticketId: t.id,
              items: c.missing,
              message: `${
                p.ticketKey(t) ?? t.id
              } "${t.title}" is missing ${c.missing.length} ${t.checklist.name} item(s): ${
                c.missing.join(", ")
              }`,
            });
          }
          if (c.undecided.length) {
            warnings.push({
              code: "CHECKLIST_UNDECIDED",
              ticketId: t.id,
              items: c.undecided,
              message: `${
                p.ticketKey(t) ?? t.id
              } "${t.title}" has undecided optional items: ${
                c.undecided.join(", ")
              }`,
            });
          }
        } else {
          const best = [...map.values()].map((
            b,
          ): [SourcedChecklist, number] => [b, matchScore(b, t)]).filter((
            [, s],
          ) => s >= 3).sort((a, b) => b[1] - a[1])[0];
          if (best) {
            warnings.push({
              code: "CHECKLIST_SUGGESTED",
              ticketId: t.id,
              checklist: best[0].name,
              message: `${p.ticketKey(t) ?? t.id} "${t.title}" looks like a ${
                best[0].name
              }; run plantool checklist apply ${p.ticketKey(t) ?? t.id} ${
                best[0].name
              } --dry-run`,
            });
          }
        }
      }
      return warnings;
    },
  };
  return Object.assign(p, { checklists });
}
