import {
  type CliOptions,
  type FlagValue,
  items,
  labels,
  one,
} from "./cli-arguments.ts";
import { TICKET_SIZES } from "./decision-model.ts";
import { PlanError, ValidationError } from "./errors.ts";
import type { TicketPatch } from "./planning-types.ts";
import type { Project } from "./project-api-types.ts";

export type MetadataPatch = Pick<
  TicketPatch,
  | "why"
  | "acceptance"
  | "todos"
  | "files"
  | "size"
  | "assumptions"
  | "refs"
  | "risks"
  | "evaluation"
  | "repro"
>;

// Last scalar wins, as in the original CLI. A switch is not a text value.
function textOption(
  value: FlagValue | undefined,
  flag: string,
): string | undefined {
  const result = one(value);
  if (result === true) throw new Error(`Expected text for ${flag}`);
  return result;
}

function textValues(
  value: FlagValue | undefined,
  flag: string,
): string[] | undefined {
  if (value === undefined) return undefined;
  const values = Array.isArray(value) ? value : [value];
  if (!values.every((v): v is string => typeof v === "string")) {
    throw new Error(`Expected text for ${flag}`);
  }
  return values;
}

const list = (value: FlagValue | undefined, flag: string) =>
  labels(textValues(value, flag));
const sentences = (value: FlagValue | undefined, flag: string) =>
  items(textValues(value, flag));

/** Standard metadata flags shared by ticket create/update. */
export function fieldFlags(opts: CliOptions): MetadataPatch {
  const patch: MetadataPatch = {};
  if (opts.why !== undefined) patch.why = textOption(opts.why, "--why");
  const acceptance = sentences(opts.accept, "--accept");
  if (acceptance !== undefined) {
    patch.acceptance = acceptance.map((text) => ({ text, met: false }));
  }
  const todos = sentences(opts.todo, "--todo");
  if (todos !== undefined) {
    patch.todos = todos.map((text) => ({ text, met: false }));
  }
  // The standalone --files switch belongs to done, not ticket metadata.
  if (opts.files !== undefined && opts.files !== true) {
    patch.files = list(opts.files, "--files");
  }
  if (opts.size !== undefined) {
    const raw = textOption(opts.size, "--size");
    const size = TICKET_SIZES.find((candidate) => candidate === raw);
    if (!size) {
      throw new ValidationError(
        `size: must be one of ${TICKET_SIZES.join(", ")}`,
      );
    }
    patch.size = size;
  }
  if (opts.assume !== undefined) {
    patch.assumptions = sentences(opts.assume, "--assume");
  }
  if (opts.refs !== undefined) patch.refs = list(opts.refs, "--refs");
  if (opts.risks !== undefined) patch.risks = sentences(opts.risks, "--risks");
  if (opts.evaluation) patch.evaluation = true;
  if (opts["no-evaluation"]) patch.evaluation = false;
  const repro: NonNullable<TicketPatch["repro"]> = {};
  if (opts.steps !== undefined) repro.steps = sentences(opts.steps, "--steps");
  if (opts.expected !== undefined) {
    repro.expected = textOption(opts.expected, "--expected");
  }
  if (opts.actual !== undefined) {
    repro.actual = textOption(opts.actual, "--actual");
  }
  if (opts.environment !== undefined) {
    repro.environment = textOption(opts.environment, "--environment");
  }
  if (Object.keys(repro).length) patch.repro = repro;
  return patch;
}

/** --set name=value uses configured fields and preserves unrelated properties. */
export function customFlags(
  project: Pick<Project, "fields">,
  kind: string,
  opts: CliOptions,
  current: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> | undefined {
  const sets = textValues(opts.set, "--set") ?? [];
  if (!sets.length) return undefined;
  const defs = new Map(
    project.fields(kind).filter((d) => d.custom).map((d) => [d.name, d]),
  );
  const props: Record<string, unknown> = { ...current };
  for (const assignment of sets) {
    const i = assignment.indexOf("=");
    if (i < 1) throw new Error("Use --set name=value");
    const name = assignment.slice(0, i);
    const raw = assignment.slice(i + 1);
    const def = defs.get(name);
    if (!def) {
      throw new Error(
        `Unknown custom field "${name}" for ${kind}; see plantool fields ${kind}`,
      );
    }
    let value: unknown;
    if (raw === "") value = undefined;
    else if (def.type === "number") {
      const number = Number(raw);
      if (!Number.isFinite(number)) {
        throw new ValidationError(`properties.${name}: must be a number`);
      }
      value = number;
    } else if (def.type === "bool") {
      if (raw !== "true" && raw !== "false") {
        throw new ValidationError(`properties.${name}: must be true or false`);
      }
      value = raw === "true";
    } else if (def.type === "list") value = items(raw);
    else value = raw;
    // Own property assignment, including names such as constructor.
    Object.defineProperty(props, name, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return props;
}

type LinkSpec =
  & { key: string }
  & (
    | { flag: "--blocked-by"; type: "blocks"; thisIsTarget: true }
    | { flag: "--blocks"; type: "blocks"; thisIsTarget: false }
    | { flag: "--relates"; type: "relates_to"; thisIsTarget: false }
  );
export type ResolvedLink = LinkSpec & { id: string };

export function linkSpecs(opts: CliOptions): LinkSpec[] {
  return [
    ...(list(opts.blocked_by, "--blocked-by") ?? []).map((key): LinkSpec => ({
      key,
      flag: "--blocked-by",
      type: "blocks",
      thisIsTarget: true,
    })),
    ...(list(opts.blocks, "--blocks") ?? []).map((key): LinkSpec => ({
      key,
      flag: "--blocks",
      type: "blocks",
      thisIsTarget: false,
    })),
    ...(list(opts.relates, "--relates") ?? []).map((key): LinkSpec => ({
      key,
      flag: "--relates",
      type: "relates_to",
      thisIsTarget: false,
    })),
  ];
}

// Resolve and check every reference before a ticket mutation takes place.
export async function resolveLinks(
  project: Pick<Project, "resolveTicket">,
  opts: CliOptions,
): Promise<ResolvedLink[]> {
  const links: ResolvedLink[] = [];
  for (const spec of linkSpecs(opts)) {
    links.push({ ...spec, id: await project.resolveTicket(spec.key) });
  }
  const blockedBy = new Set(
    links.filter((s) => s.flag === "--blocked-by").map((s) => s.id),
  );
  const both = links.find((s) => s.flag === "--blocks" && blockedBy.has(s.id));
  if (both) {
    throw new ValidationError(
      `${both.key} is listed in both --blocked-by and --blocks`,
    );
  }
  return links;
}

export async function applyLinks(
  project: Pick<Project, "relations">,
  ticketId: string,
  links: readonly ResolvedLink[],
  format?: FlagValue,
): Promise<void> {
  if (!links.length) return;
  const named: string[] = [];
  for (const spec of links) {
    const [source, target] = spec.thisIsTarget
      ? [spec.id, ticketId]
      : [ticketId, spec.id];
    try {
      await project.relations.add(source, target, spec.type);
      named.push(`${spec.flag} ${spec.key}`);
    } catch (error) {
      if (
        !(error instanceof PlanError) || error.code !== "DUPLICATE_RELATION"
      ) throw error;
      named.push(`${spec.flag} ${spec.key} (already linked)`);
    }
  }
  if (format !== "json") console.error(`Linked: ${named.join(", ")}`);
}
