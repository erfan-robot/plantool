// Canonical field definitions and validation for untrusted JSON metadata.
// @deno-types="./index.d.ts"
import { ValidationError } from "./errors.ts";
import { TICKET_KINDS, type TicketKind } from "./planning-types.ts";
export type FieldType =
  | "text"
  | "number"
  | "bool"
  | "list"
  | "enum"
  | "checklist"
  | "object";
export type FieldShape = Readonly<Record<string, "text" | "list">>;
interface FieldBase {
  readonly name: string;
  readonly kinds: readonly string[];
  readonly label: string;
  readonly help?: string;
  readonly internal?: boolean;
  readonly custom?: boolean;
  readonly values?: readonly unknown[];
  readonly shape?: FieldShape;
}
export type FieldDefinition =
  & FieldBase
  & (
    | { readonly type: "enum"; readonly values: readonly unknown[] }
    | { readonly type: Exclude<FieldType, "enum"> }
  );
export interface FieldView {
  readonly name: string;
  readonly type: FieldType;
  readonly values?: readonly unknown[];
  readonly label: string;
  readonly help?: string;
  readonly shape?: FieldShape;
  readonly custom: boolean;
}
export interface FieldConfig {
  readonly fields?: unknown;
}
type FieldRecord = Readonly<Record<string, unknown>>;
function isRecord(value: unknown): value is FieldRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const WORK = ["task", "feature", "bug"] as const;
const ALL = TICKET_KINDS;

/** type: text | list | checklist | enum | bool | object; kinds: where the field belongs. */
const definitions: FieldDefinition[] = [
  {
    name: "why",
    type: "text",
    kinds: ALL,
    label: "Why",
    help: "The reason this exists; what breaks or is missing without it.",
  },
  {
    name: "assumptions",
    type: "list",
    kinds: ALL,
    label: "Assumptions",
    help: "What was assumed without asking; a person should confirm these.",
  },
  {
    name: "refs",
    type: "list",
    kinds: ALL,
    label: "References",
    help: "Links, issues, pull requests, designs.",
  },
  {
    name: "createdBy",
    type: "text",
    kinds: ALL,
    label: "Created by",
    help: "Person or agent that created the node.",
  },
  {
    name: "acceptance",
    type: "checklist",
    kinds: WORK,
    label: "Acceptance criteria",
    help: 'Checkable conditions for "done".',
  },
  {
    name: "todos",
    type: "checklist",
    kinds: WORK,
    label: "To do",
    help: "The steps to take, in order; tick them off while working.",
  },
  {
    name: "size",
    type: "enum",
    values: ["xs", "s", "m", "l", "xl"],
    kinds: [...WORK, "option"],
    label: "Size",
    help: "Rough effort; used to compare options.",
  },
  {
    name: "files",
    type: "list",
    kinds: WORK,
    label: "Planned files",
    help: "Files or folders this work is expected to touch.",
  },
  {
    name: "evaluation",
    type: "bool",
    kinds: WORK,
    label: "Evaluation work",
    help:
      "A spike or prototype that helps to decide; ready before the decision is made.",
  },
  {
    name: "outcome",
    type: "object",
    kinds: WORK,
    label: "Outcome",
    help:
      "What was done: summary, how it was verified, changed files and commits.",
    shape: {
      summary: "text",
      verifiedBy: "text",
      changedFiles: "list",
      commits: "list",
    },
  },
  {
    name: "repro",
    type: "object",
    kinds: ["bug"],
    label: "Reproduction",
    help: "Steps, expected and actual behaviour, environment.",
    shape: {
      steps: "list",
      expected: "text",
      actual: "text",
      environment: "text",
    },
  },
  {
    name: "risks",
    type: "list",
    kinds: ["option", "decision", "feature"],
    label: "Risks",
    help: "What could go wrong with this choice or feature.",
  },
  {
    name: "decision",
    type: "object",
    kinds: ["decision"],
    label: "Decision",
    internal: true,
  },
  {
    name: "option",
    type: "object",
    kinds: ["option"],
    label: "Option",
    internal: true,
  },
];
export const FIELD_DEFS = Object.freeze(definitions);
const BY_NAME = new Map(FIELD_DEFS.map((f) => [f.name, f]));
const isText = (v: unknown): v is string => typeof v === "string";
const isList = (v: unknown): v is string[] =>
  Array.isArray(v) && Array.from(v).every(isText);

function checkValue(def: FieldDefinition, v: unknown, where: string): void {
  const fail = (msg: string): never => {
    throw new ValidationError(`${where}: ${msg}`);
  };
  switch (def.type) {
    case "text":
      if (!isText(v)) fail("must be text");
      break;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) {
        fail("must be a number");
      }
      break;
    case "bool":
      if (typeof v !== "boolean") fail("must be true or false");
      break;
    case "list":
      if (!isList(v)) fail("must be a list of texts");
      break;
    case "enum":
      if (!def.values.includes(v)) {
        fail(`must be one of ${def.values.join(", ")}`);
      }
      break;
    case "checklist":
      if (
        !Array.isArray(v) ||
        Array.from(v).some((a) =>
          !isRecord(a) || !isText(a.text) || !a.text.trim() ||
          (a.met !== undefined && typeof a.met !== "boolean")
        )
      ) fail("must be a list of {text, met}");
      break;
    case "object":
      if (!isRecord(v)) return fail("must be an object");
      for (const [k, t] of Object.entries(def.shape ?? {})) {
        if (
          v[k] !== undefined && !(t === "list" ? isList(v[k]) : isText(v[k]))
        ) fail(`${k} must be ${t === "list" ? "a list of texts" : "text"}`);
      }
      break;
    default:
      fail("unknown field type");
  }
}
/** Throws on malformed values. Fields that don't fit a kind are still allowed,
 * and reported as warnings so that kinds can change without data loss. */
export function validateFields(t: FieldRecord, config: FieldConfig = {}): void {
  for (const def of FIELD_DEFS) {
    const v = Object.hasOwn(t, def.name) ? t[def.name] : undefined;
    if (v !== undefined && v !== null && !def.internal) {
      checkValue(def, v, def.name);
    }
  }
  const properties = isRecord(t.properties) ? t.properties : {};
  for (const def of customFields(config)) {
    const v = Object.hasOwn(properties, def.name)
      ? properties[def.name]
      : undefined;
    if (v !== undefined && v !== null) {
      checkValue(def, v, `properties.${def.name}`);
    }
  }
}
/** Project-specific fields are still stored as plain JSON. Validate at the
 * input boundary before returning immutable typed descriptors. */
export function customFields(config: FieldConfig = {}): FieldDefinition[] {
  const list = config.fields ?? [];
  if (!Array.isArray(list)) {
    throw new ValidationError("config.fields must be a list");
  }
  return list.map((raw: unknown): FieldDefinition => {
    if (
      !isRecord(raw) || !isText(raw.name) ||
      !/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(raw.name)
    ) throw new ValidationError("Custom field names must start with a letter");
    const { name, type } = raw;
    if (BY_NAME.has(name)) {
      throw new ValidationError(
        `Custom field ${name} clashes with a built-in field`,
      );
    }
    if (
      type !== "text" && type !== "number" && type !== "bool" &&
      type !== "list" && type !== "enum"
    ) {
      throw new ValidationError(
        `Custom field ${name}: type must be text, number, bool, list or enum`,
      );
    }
    const kinds = raw.kinds ?? ALL;
    if (!isList(kinds)) {
      throw new ValidationError(
        `Custom field ${name}: kinds must be a list of texts`,
      );
    }
    const label = raw.label ?? name;
    if (!isText(label) || (raw.help !== undefined && !isText(raw.help))) {
      throw new ValidationError(
        `Custom field ${name}: label and help must be text`,
      );
    }
    const base = {
      ...raw,
      name,
      kinds,
      label,
      ...(raw.help === undefined ? {} : { help: raw.help }),
      custom: true,
    };
    if (type === "enum") {
      if (!Array.isArray(raw.values) || !raw.values.length) {
        throw new ValidationError(`Custom field ${name}: enum needs values`);
      }
      return { ...base, type, values: raw.values };
    }
    return { ...base, type };
  });
}
export function fieldWarnings(
  t: FieldRecord,
  config: FieldConfig = {},
): string[] {
  const kind = isText(t.kind) ? t.kind : "task", out: string[] = [];
  for (const def of FIELD_DEFS) {
    if (
      Object.hasOwn(t, def.name) && t[def.name] !== undefined &&
      t[def.name] !== null &&
      !def.kinds.includes(kind)
    ) out.push(def.name);
  }
  const props = isRecord(t.properties) ? t.properties : {};
  for (const def of customFields(config)) {
    if (
      Object.hasOwn(props, def.name) && props[def.name] !== undefined &&
      !def.kinds.includes(kind)
    ) {
      out.push(`properties.${def.name}`);
    }
  }
  return out;
}
export function fieldsFor(
  kind: TicketKind | string,
  config: FieldConfig = {},
): FieldView[] {
  return [...FIELD_DEFS.filter((d) => !d.internal), ...customFields(config)]
    .filter((d) => d.kinds.includes(kind)).map((
      { name, type, values, label, help, shape, custom },
    ) => ({ name, type, values, label, help, shape, custom: !!custom }));
}
