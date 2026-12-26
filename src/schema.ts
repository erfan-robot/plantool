// Canonical supported schema subset and typed reference/path traversal.
// Pure logic; no storage or external dependencies.
// @deno-types="./index.d.ts"
import { ValidationError } from "./errors.ts";
import type { Schema, TypeRecord } from "./planning-types.ts";
export const PRIMITIVES = [
  "string",
  "number",
  "integer",
  "boolean",
  "null",
  "any",
] as const;
const SCHEMA_TYPES = [...PRIMITIVES, "array", "object"] as const;
export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
type SchemaType = NonNullable<Schema["type"]>;
type PrimitiveType = typeof PRIMITIVES[number];
const isPrimitive = (v: unknown): v is PrimitiveType =>
  typeof v === "string" && (PRIMITIVES as readonly string[]).includes(v);
const isSchemaType = (v: unknown): v is SchemaType =>
  typeof v === "string" && (SCHEMA_TYPES as readonly string[]).includes(v);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
// An ordinary own enumerable property preserves the existing JSON shape even
// for a property named "__proto__"; assignment would invoke a prototype setter.
function ownSchemaProperty(
  target: Record<string, Schema>,
  key: string,
  value: Schema,
): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}
export function normalizeSchema(input: unknown, where = "schema"): Schema {
  const fail = (msg: string): never => {
    throw new ValidationError(`${where}: ${msg}`);
  };
  if (typeof input === "string") {
    const s = input.trim();
    if (s.endsWith("?")) fail('"?" marks optional object properties only');
    if (s.endsWith("[]")) {
      return { type: "array", items: normalizeSchema(s.slice(0, -2), where) };
    }
    if (isPrimitive(s)) return { type: s };
    if (NAME_RE.test(s)) return { $ref: s };
    return fail(`unknown type "${input}"`);
  }
  if (Array.isArray(input)) {
    if (input.length !== 1) fail("array shorthand needs exactly one item type");
    return { type: "array", items: normalizeSchema(input[0], `${where}[]`) };
  }
  if (!isRecord(input)) {
    return fail("must be a type name, an array or an object");
  }
  if (typeof input.$ref === "string") {
    if (!NAME_RE.test(input.$ref)) fail(`invalid $ref "${input.$ref}"`);
    return { $ref: input.$ref };
  }
  if (isSchemaType(input.type)) {
    const out: Schema = { type: input.type };
    if (input.description !== undefined) {
      out.description = String(input.description);
    }
    if (input.enum !== undefined) {
      if (!Array.isArray(input.enum) || !input.enum.length) {
        return fail("enum must be a non-empty array");
      }
      out.enum = [...input.enum];
    }
    if (input.type === "array") {
      out.items = normalizeSchema(input.items ?? "any", `${where}[]`);
    }
    if (input.type === "object") {
      const properties = input.properties ?? {};
      if (!isRecord(properties)) return fail("properties must be an object");
      out.properties = {};
      for (const [k, v] of Object.entries(properties)) {
        ownSchemaProperty(
          out.properties,
          k,
          normalizeSchema(v, `${where}.${k}`),
        );
      }
      const req = input.required ?? [];
      if (
        !Array.isArray(req) ||
        Array.from(req).some((x) =>
          typeof x !== "string" || !Object.hasOwn(out.properties!, x)
        )
      ) return fail("required must list existing properties");
      out.required = [...new Set(req as string[])];
    }
    return out;
  }
  const properties: Record<string, Schema> = {}, required: string[] = [];
  for (const [rawKey, v] of Object.entries(input)) {
    let key = rawKey, optional = false, value = v;
    if (typeof v === "string" && v.trim().endsWith("?")) {
      optional = true;
      value = v.trim().slice(0, -1);
    }
    if (key.endsWith("?")) {
      optional = true;
      key = key.slice(0, -1);
    }
    ownSchemaProperty(
      properties,
      key,
      normalizeSchema(value, `${where}.${key}`),
    );
    if (!optional) required.push(key);
  }
  return { type: "object", properties, required };
}
export function refs(
  schema: Schema | null | undefined,
  acc = new Set<string>(),
): Set<string> {
  if (!schema || typeof schema !== "object") return acc;
  if (schema.$ref) acc.add(schema.$ref);
  if (schema.items) refs(schema.items, acc);
  for (const v of Object.values(schema.properties ?? {})) refs(v, acc);
  return acc;
}
type SchemaTypes = ReadonlyMap<string, Pick<TypeRecord, "schema">>;
export function deref(
  schema: Schema | null | undefined,
  types: SchemaTypes,
  seen = new Set<string>(),
): Schema | null | undefined {
  while (schema?.$ref) {
    if (seen.has(schema.$ref)) return null;
    seen.add(schema.$ref);
    schema = types.get(schema.$ref)?.schema ?? null;
  }
  return schema;
}
/** Follows dotted paths through objects, references and implicit array items. */
export function schemaAt(
  schema: Schema | null | undefined,
  path: readonly string[],
  types: SchemaTypes,
): Schema | null | undefined {
  let cur = deref(schema, types);
  for (const seg of path) {
    const seen = new Set<Schema>();
    while (cur?.type === "array") {
      // A recursive array reference with no object to consume is not a path.
      if (seen.has(cur)) return null;
      seen.add(cur);
      cur = deref(cur.items, types);
    }
    if (
      !cur || cur.type !== "object" || !cur.properties ||
      !Object.hasOwn(cur.properties, seg)
    ) return null;
    cur = deref(cur.properties[seg], types);
  }
  return cur;
}
export const compatible = (
  actual: string | undefined,
  wanted: string | undefined,
): boolean =>
  wanted === "any" || actual === "any" || actual === wanted ||
  (wanted === "number" && actual === "integer");
export const describe = (s: Schema | null | undefined): string | undefined =>
  !s
    ? "unknown"
    : s.type === "array"
    ? `${s.items?.$ref ?? describe(s.items)}[]`
    : s.type ?? s.$ref;
