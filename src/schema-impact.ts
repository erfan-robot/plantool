// Canonical, storage-free schema compatibility and impact classification.
import { deref, describe } from "./schema.ts";
import { stableJson } from "./storage-primitives.ts";
import { ValidationError } from "./errors.ts";
import type { Schema, Ticket, TypeRecord } from "./planning-types.ts";

export type SchemaSide = "input" | "output";
export type SchemaChangeKind =
  | "type"
  | "enum-restricted"
  | "enum-removed"
  | "enum-values-added"
  | "enum-values-removed"
  | "removed"
  | "now-optional"
  | "now-required"
  | "added-required"
  | "added";
export interface SchemaChange {
  side: SchemaSide;
  path: string;
  change: SchemaChangeKind;
  breaking: boolean;
  from?: string;
  to?: string;
  values?: unknown[];
  componentId?: string;
}
export interface AffectedConsumer {
  ticketId: string;
  title: string;
  reasons: string[];
  componentId?: string;
}
export interface SchemaImpact {
  breaking: boolean;
  changes: SchemaChange[];
  affectedConsumers: AffectedConsumer[];
}
export interface SchemaDiffOptions {
  side: SchemaSide;
  typesBefore: ReadonlyMap<string, Pick<TypeRecord, "schema">>;
  typesAfter: ReadonlyMap<string, Pick<TypeRecord, "schema">>;
}
type MaybeSchema = Schema | null | undefined;
const assignable = (from: Schema["type"], to: Schema["type"]) =>
  to === "any" || from === to || (from === "integer" && to === "number");

function enumDifference(
  a: readonly unknown[],
  b: readonly unknown[],
): unknown[] {
  // JSON enums compare values, not the identity of separately loaded objects.
  const keys = new Set(b.map(stableJson));
  return a.filter((x) => !keys.has(stableJson(x)));
}

/** Output values flow toward consumers; input values flow from consumers. */
export function diffSchemas(
  before: MaybeSchema,
  after: MaybeSchema,
  options: SchemaDiffOptions,
): SchemaChange[] {
  const { side, typesBefore, typesAfter } = options;
  if (side !== "input" && side !== "output") {
    throw new ValidationError("Schema diff side must be input or output");
  }
  const changes: SchemaChange[] = [];
  // Arrays keep the same logical field path. Track actual resolved schema
  // pairs at that path so nested inline arrays are not mistaken for cycles.
  const visited = new Map<string, WeakMap<Schema, WeakSet<Schema>>>();
  const alreadyVisited = (path: string, o: Schema, n: Schema) => {
    let pairs = visited.get(path);
    if (!pairs) {
      pairs = new WeakMap();
      visited.set(path, pairs);
    }
    let right = pairs.get(o);
    if (!right) {
      right = new WeakSet();
      pairs.set(o, right);
    }
    if (right.has(n)) return true;
    right.add(n);
    return false;
  };
  function walk(
    old: MaybeSchema,
    next: MaybeSchema,
    path: string,
    depth: number,
  ): void {
    // Keep the historical bounded dotted-field projection for recursive objects.
    if (path.split(".").length > 32) return;
    const o = deref(old, typesBefore), n = deref(next, typesAfter);
    if (!o || !n || alreadyVisited(path, o, n)) return;
    if (depth > 256) {
      throw new ValidationError("Schema diff nesting exceeds supported depth");
    }
    const add = (
      change: SchemaChangeKind,
      breaking: boolean,
      extra: Pick<SchemaChange, "from" | "to" | "values"> = {},
    ) => changes.push({ side, path, change, breaking, ...extra });
    if (o.type !== n.type) {
      const ok = side === "output"
        ? assignable(n.type, o.type)
        : assignable(o.type, n.type);
      add("type", !ok, { from: describe(o), to: describe(n) });
      return;
    }
    if (o.enum || n.enum) {
      const ov = o.enum ?? null, nv = n.enum ?? null;
      const added = nv && ov ? enumDifference(nv, ov) : [],
        removed = ov && nv ? enumDifference(ov, nv) : [];
      if (!ov && nv) add("enum-restricted", side === "input");
      else if (ov && !nv) add("enum-removed", side === "output");
      if (added.length) {
        add("enum-values-added", side === "output", { values: added });
      }
      if (removed.length) {
        add("enum-values-removed", side === "input", { values: removed });
      }
    }
    if (o.type === "array") {
      walk(o.items, n.items, path, depth + 1);
      return;
    }
    if (o.type !== "object") return;
    const op = o.properties ?? {},
      np = n.properties ?? {},
      or = new Set(o.required ?? []),
      nr = new Set(n.required ?? []);
    const at = (k: string) => path ? `${path}.${k}` : k;
    for (const k of Object.keys(op)) {
      if (!Object.hasOwn(np, k)) {
        changes.push({
          side,
          path: at(k),
          change: "removed",
          breaking: side === "output",
        });
        continue;
      }
      if (or.has(k) && !nr.has(k)) {
        changes.push({
          side,
          path: at(k),
          change: "now-optional",
          breaking: side === "output",
        });
      }
      if (!or.has(k) && nr.has(k)) {
        changes.push({
          side,
          path: at(k),
          change: "now-required",
          breaking: side === "input",
        });
      }
      walk(op[k], np[k], at(k), depth + 1);
    }
    for (const k of Object.keys(np)) {
      if (!Object.hasOwn(op, k)) {
        changes.push({
          side,
          path: at(k),
          change: nr.has(k) ? "added-required" : "added",
          breaking: side === "input" && nr.has(k),
        });
      }
    }
  }
  walk(before, after, "", 0);
  return changes;
}

/** Open declared consumers that a component's breaking changes may affect. */
export function affectedConsumers(
  tickets: readonly Ticket[],
  componentId: string,
  changes: readonly SchemaChange[],
): AffectedConsumer[] {
  const breaking = changes.filter((c) => c.breaking);
  if (!breaking.length) return [];
  const out: AffectedConsumer[] = [];
  for (const t of tickets) {
    if (t.status === "done" || t.status === "cancelled") continue;
    for (const e of t.codePlan?.consumes ?? []) {
      if (e.component !== componentId) continue;
      const reasons: string[] = [];
      for (const c of breaking) {
        if (c.side === "output") {
          const hit = (e.requires ?? []).map((r) => r.split(":")[0].trim())
            .filter((r) =>
              !c.path || r === c.path || r.startsWith(`${c.path}.`) ||
              c.path.startsWith(`${r}.`)
            );
          if (hit.length) {
            reasons.push(
              `output.${c.path || "(root)"} ${c.change} (requires ${
                hit.join(", ")
              })`,
            );
          }
        } else if (!e.provides) {
          reasons.push(
            `input.${
              c.path || "(root)"
            } ${c.change} (ticket does not declare provides)`,
          );
        } else if (
          c.change === "added-required" || c.change === "now-required"
            ? !e.provides.includes(c.path)
            : e.provides.some((f) =>
              !c.path || f === c.path || f.startsWith(`${c.path}.`)
            )
        ) reasons.push(`input.${c.path || "(root)"} ${c.change}`);
      }
      if (reasons.length) out.push({ ticketId: t.id, title: t.title, reasons });
    }
  }
  return out;
}
export function summarise(
  changes: SchemaChange[],
  consumers: AffectedConsumer[],
): SchemaImpact {
  return {
    breaking: changes.some((c) => c.breaking),
    changes,
    affectedConsumers: consumers,
  };
}
