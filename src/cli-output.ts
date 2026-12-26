import type { FlagValue } from "./cli-arguments.ts";
import type { ContextPacket } from "./agent-context.ts";
import type { Ticket } from "./planning-types.ts";
import type { Project } from "./project-api-types.ts";
import type { FieldType } from "./fields.ts";
import type { SchemaImpact } from "./schema-impact.ts";
import { CODE_PLAN_KEYS, qualifiedNames } from "./design-model.ts";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const numbered = (
  value: Record<string, unknown>,
  key?: string,
): string | undefined =>
  key && Number.isInteger(value.number) ? `${key}-${value.number}` : undefined;

export function withKeys(value: unknown, projectKey?: string): unknown {
  if (!projectKey) return value;
  const add = (entry: unknown): unknown => {
    if (!record(entry) || !("id" in entry) || entry.key !== undefined) {
      return entry;
    }
    const key = numbered(entry, projectKey);
    return key ? { key, ...entry } : entry;
  };
  return Array.isArray(value) ? value.map(add) : add(value);
}

function listRow(
  value: unknown,
): value is Record<string, unknown> & { id: string; title: string } {
  return record(value) && typeof value.id === "string" &&
    typeof value.title === "string";
}

// All formatting is per invocation. A formatter for one project can never
// leak its project key into an unrelated CLI call or registry result.
export function renderOutput(
  value: unknown,
  format: FlagValue = "text",
  kind?: string,
  projectKey?: string,
): string[] {
  if (format === "json") {
    return [String(JSON.stringify(withKeys(value, projectKey), null, 2))];
  }
  if (typeof value === "string") return [value];
  if (Array.isArray(value) && value.every(listRow)) {
    if (!value.length) return ["No matching items."];
    return value.map((row) => {
      const key = typeof row.key === "string"
        ? row.key
        : numbered(row, projectKey) ?? row.id.slice(0, 8);
      const depth =
        typeof row.depth === "number" && Number.isSafeInteger(row.depth) &&
          row.depth > 0
          ? row.depth
          : 0;
      return `${key.padEnd(10)}  ${
        String(row.status ?? row.rollup ?? "").padEnd(11)
      }  ${"  ".repeat(depth)}${row.title}`;
    });
  }
  if (record(value) && "id" in value) {
    const key = numbered(value, projectKey);
    return [
      `${kind ?? value.type ?? value.kind ?? "record"} ${
        key ? key + " " : ""
      }${value.id}  ${value.title ?? ""}`.trim(),
    ];
  }
  if (record(value) && "valid" in value) {
    const errors = Array.isArray(value.errors) ? value.errors : [];
    const warnings = Array.isArray(value.warnings) ? value.warnings : [];
    return [
      ...errors.map((error) => `✗ ${error}`),
      ...warnings.map((warning) => `! ${warning}`),
      value.valid
        ? "Project is valid."
        : `Project has ${errors.length} validation error(s).`,
    ];
  }
  return [String(JSON.stringify(value, null, 2))];
}
export function createCliOutput(
  projectKey?: string,
  write: (line: string) => void = console.log,
) {
  return (value: unknown, format?: FlagValue, kind?: string): void => {
    for (const line of renderOutput(value, format, kind, projectKey)) {
      write(line);
    }
  };
}

export async function qualifiedMap(
  project: Pick<Project, "components">,
): Promise<Map<string, string>> {
  return qualifiedNames(await project.components.list());
}

export async function qname(
  project: Pick<Project, "components">,
  id: string,
): Promise<string | undefined> {
  return (await qualifiedMap(project)).get(id);
}

export function renderImpact(
  head: string,
  impact: SchemaImpact,
  dryRun: boolean,
  names: ReadonlyMap<string, string>,
): string[] {
  const lines = [`${dryRun ? "[dry run] " : ""}${head}`];
  for (const c of impact.changes) {
    lines.push(
      `  ${c.breaking ? "✗ breaking" : "· compatible"}  ${
        c.componentId ? names.get(c.componentId) + " " : ""
      }${c.side}.${c.path || "(root)"} ${c.change}${
        c.from ? ` (${c.from} → ${c.to})` : ""
      }`,
    );
  }
  if (impact.affectedConsumers.length) {
    lines.push("  Affected open consumer tickets:");
    for (const a of impact.affectedConsumers) {
      lines.push(
        `    ${a.ticketId}  ${a.title}\n      ${a.reasons.join("; ")}`,
      );
    }
  }
  return lines;
}
export function impactText(
  head: string,
  impact: SchemaImpact,
  dryRun: boolean,
  names: ReadonlyMap<string, string>,
): void {
  for (const line of renderImpact(head, impact, dryRun, names)) {
    console.log(line);
  }
}

export function contextCutLine(r: ContextPacket): string {
  const o = r.omitted, key = r.ticket.key ?? r.ticket.id, parts: string[] = [];
  const labels = {
    comments: ["comment", "comments"],
    relationships: ["relationship", "relationships"],
    documents: ["document", "documents"],
    ancestors: ["ancestor", "ancestors"],
  };
  for (
    const k of ["comments", "relationships", "documents", "ancestors"] as const
  ) {
    const n = o[k] ?? 0;
    if (n > 0) parts.push(`${n} ${n === 1 ? labels[k][0] : labels[k][1]}`);
  }
  const hard = r.descendants.length === 20 && (o.descendants ?? 0) > 0;
  const cutChildren = hard ? 0 : (o.descendants ?? 0);
  if (cutChildren > 0) {
    parts.push(
      `${cutChildren} ${cutChildren === 1 ? "child ticket" : "child tickets"}`,
    );
  }
  if ((o.descriptionBytes ?? 0) > 0) parts.push("the end of the description");
  if ((o.titleBytes ?? 0) > 0) parts.push("the end of the title");
  if ((o.codePlanTypes ?? 0) > 0) parts.push("the types of the code plan");
  if (o.codePlan === true) parts.push("the code plan");
  if (!parts.length) {
    return `Context for ${key} lists only the first 20 child tickets.`;
  }
  return `Context for ${key} was cut to fit ${r.budget} bytes: left out ${
    parts.join(", ")
  }. Use --budget ${
    Math.ceil((r.fullBytes ?? 0) / 1000) * 1000
  } to get all of it${
    hard ? "; child tickets beyond the first 20 stay left out" : ""
  }.`;
}

function fieldLines(label: string, type: FieldType, value: unknown): string[] {
  const lines = ["", label];
  if (type === "checklist" && Array.isArray(value)) {
    value.forEach((entry: unknown, i) => {
      if (record(entry)) {
        lines.push(`  ${entry.met ? "[x]" : "[ ]"} ${i + 1}. ${entry.text}`);
      } else lines.push(`  [ ] ${i + 1}. ${String(entry)}`);
    });
  } else if (Array.isArray(value)) {
    for (const entry of value) lines.push(`  - ${entry}`);
  } else if (record(value)) {
    for (const [k, x] of Object.entries(value)) {
      if (Array.isArray(x) ? x.length : x) {
        lines.push(`  ${k}: ${Array.isArray(x) ? x.join("; ") : x}`);
      }
    }
  } else {
    lines.push(...String(value).split("\n").map((x) => "  " + x));
  }
  return lines;
}

export async function ticketText(
  project: Pick<
    Project,
    "blueprints" | "ticketKey" | "relations" | "tickets" | "context"
  >,
  t: Ticket,
): Promise<string> {
  const e = await project.blueprints.expected(t.id);
  const lines = [
    `${project.ticketKey(t) ?? t.id}  ${t.title}`,
    `${t.kind ?? "task"} · ${t.status}${
      t.priority && t.priority !== "normal" ? " · " + t.priority : ""
    }${t.assignee?.agent ? " · claimed by " + t.assignee.agent : ""}`,
  ];
  for (const i of e.items) {
    if (i.value !== undefined) {
      lines.push(...fieldLines(i.label, i.type, i.value));
    } else if (!i.optional) {
      lines.push("", i.label, `  (missing) ${i.hint}  [${i.flag}]`);
    }
  }
  if (!e.blueprint && t.description) {
    lines.push(...fieldLines("Description", "text", t.description));
  }
  for (const o of e.others) lines.push(...fieldLines(o.label, o.type, o.value));
  const rels = await project.relations.list(t.id);
  if (rels.length) {
    const groups = new Map<string, string[]>();
    for (const r of rels) {
      const isSource = r.sourceId === t.id;
      const o = await project.tickets.get(isSource ? r.targetId : r.sourceId);
      const line = `${project.ticketKey(o) ?? o.id}  ${o.title}  (${o.status})`;
      const label = r.type === "blocks"
        ? (isSource ? "blocks" : "blocked by")
        : r.type.replace(/_/g, " ");
      const group = groups.get(label) ?? [];
      if (!groups.has(label)) groups.set(label, group);
      group.push(line);
    }
    lines.push("", "Relations");
    for (const [label, items] of groups) {
      lines.push(`  ${label}`);
      for (const x of items) lines.push(`    ${x}`);
    }
  }
  const cp = t.codePlan ?? {};
  const kinds = CODE_PLAN_KEYS.filter((k) => (cp[k] ?? []).length);
  if (kinds.length) {
    const resolved = (await project.context(t.id, { budget: 1e9 })).codePlan;
    lines.push("", "Code plan");
    for (const k of kinds) {
      for (const entry of cp[k] ?? []) {
        const id = entry.component, r = resolved?.[k]?.find((x) => x.id === id);
        const name = r?.name ?? id;
        lines.push(
          `  ${k} ${name}${
            r?.kind ? ` (${r.kind})` : ""
          }   plantool contract show ${name}`,
        );
        if (k === "consumes" && entry.requires?.length) {
          lines.push(`    requires ${entry.requires.join(", ")}`);
        }
      }
    }
  }
  return lines.join("\n");
}
