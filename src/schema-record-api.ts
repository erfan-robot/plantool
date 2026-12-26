// Canonical versioned Git JSON type/contract records and their change previews.
import path from "node:path";
import { ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import { NAME_RE, normalizeSchema, PRIMITIVES } from "./schema.ts";
import {
  type AffectedConsumer,
  affectedConsumers,
  diffSchemas,
  type SchemaChange,
  type SchemaImpact,
  summarise,
} from "./schema-impact.ts";
import {
  type CanonicalRecord,
  listJson,
  readJson,
  writeJson,
} from "./record-storage.ts";
import {
  assertSafePath,
  checkId,
  idPath,
  nowIso,
  UUID_RE,
  uuidv7,
} from "./storage-primitives.ts";
import { withLock } from "./checkout-lock.ts";
import type { ProjectState } from "./project-config.ts";
import type { TicketApi } from "./ticket-api.ts";
import type { ComponentApi } from "./component-api.ts";
import type {
  Contract,
  ContractHistoryEntry,
  Schema,
  SchemaInput,
  TypeHistoryEntry,
  TypeRecord,
} from "./planning-types.ts";

export interface TypeSetOptions {
  description?: string;
  dryRun?: boolean;
}
export interface ContractSetInput extends TypeSetOptions {
  input?: SchemaInput;
  output?: SchemaInput;
}
export type TypeSetResult = TypeRecord & {
  version: number;
  history: TypeHistoryEntry[];
  impact: SchemaImpact;
};
export type ContractSetResult = Contract & {
  history: ContractHistoryEntry[];
  impact: SchemaImpact;
};
export interface TypeApi {
  list(): Promise<TypeRecord[]>;
  get(name: string): Promise<TypeRecord>;
  set(
    name: string,
    schema: SchemaInput,
    options?: TypeSetOptions,
  ): Promise<TypeSetResult>;
}
export interface ContractApi {
  list(): Promise<Contract[]>;
  get(component: string): Promise<Contract>;
  set(component: string, input?: ContractSetInput): Promise<ContractSetResult>;
}
export interface SchemaRecordHost extends ProjectState {
  components: Pick<ComponentApi, "resolve">;
  tickets: Pick<TicketApi, "list">;
}
type StoredType = TypeRecord & CanonicalRecord;
type StoredContract = Contract & CanonicalRecord;
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const versionValid = (x: unknown): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 1;
function typeName(name: unknown): asserts name is string {
  if (
    typeof name !== "string" || !NAME_RE.test(name) ||
    PRIMITIVES.some((p) => p === name)
  ) throw new ValidationError(`Invalid type name "${name}"`);
}
const schemaTypes = new Set<string>([...PRIMITIVES, "array", "object"]);
/** Check persisted normalized shape without normalizing history or dropping extensions. */
function assertStoredSchema(
  raw: unknown,
  label: string,
): asserts raw is Schema {
  const pending: unknown[] = [raw];
  while (pending.length) {
    const value = pending.pop();
    const invalid = () =>
      new ValidationError(`Invalid stored schema: ${label}`);
    if (!isRecord(value)) throw invalid();
    if (value.$ref !== undefined) {
      if (
        typeof value.$ref !== "string" || !NAME_RE.test(value.$ref) ||
        value.type !== undefined
      ) throw invalid();
      continue;
    }
    if (typeof value.type !== "string" || !schemaTypes.has(value.type)) {
      throw invalid();
    }
    if (
      value.description !== undefined && typeof value.description !== "string"
    ) throw invalid();
    if (
      value.enum !== undefined &&
      (!Array.isArray(value.enum) || !value.enum.length)
    ) throw invalid();
    if (value.type === "array" && value.items !== undefined) {
      pending.push(value.items);
    }
    if (value.type === "object") {
      const properties = value.properties ?? {};
      if (!isRecord(properties)) throw invalid();
      const required = value.required;
      if (
        required !== undefined &&
        (!Array.isArray(required) ||
          required.some((r) =>
            typeof r !== "string" || !Object.hasOwn(properties, r)
          ))
      ) throw invalid();
      for (const field of Object.values(properties)) pending.push(field);
    }
  }
}
function assertBase(record: CanonicalRecord) {
  checkId(record.id);
  if (
    typeof record.description !== "string" ||
    typeof record.createdAt !== "string" || typeof record.updatedAt !== "string"
  ) throw new ValidationError(`Invalid design record metadata: ${record.id}`);
}
function assertHistory(
  history: unknown,
  version: number,
  id: string,
  fields: readonly ("schema" | "input" | "output")[],
) {
  if (history == null) return;
  if (!Array.isArray(history)) {
    throw new ValidationError(`Invalid design record history: ${id}`);
  }
  let previous = 0;
  for (const entry of history) {
    if (
      !isRecord(entry) || !versionValid(entry.version) ||
      entry.version <= previous || entry.version >= version ||
      typeof entry.updatedAt !== "string"
    ) throw new ValidationError(`Invalid design record history: ${id}`);
    for (const field of fields) {
      assertStoredSchema(
        entry[field],
        `${id} history ${entry.version} ${field}`,
      );
    }
    previous = entry.version;
  }
}
export function decodeType(record: CanonicalRecord): StoredType {
  assertBase(record);
  typeName(record.name);
  const version = record.version ?? 1;
  if (!versionValid(version)) {
    throw new ValidationError(`Invalid type version: ${record.id}`);
  }
  assertStoredSchema(record.schema, record.id);
  assertHistory(record.history, version, record.id, ["schema"]);
  return record as StoredType;
}
export function decodeContract(record: CanonicalRecord): StoredContract {
  assertBase(record);
  if (
    typeof record.componentId !== "string" ||
    !UUID_RE.test(record.componentId) || !versionValid(record.version)
  ) {
    throw new ValidationError(
      `Invalid contract identity or version: ${record.id}`,
    );
  }
  assertStoredSchema(record.input, `${record.id} input`);
  assertStoredSchema(record.output, `${record.id} output`);
  assertHistory(record.history, record.version, record.id, ["input", "output"]);
  return record as StoredContract;
}
const listTypes = async (p: ProjectState) =>
  (await listJson(p, "types")).map(decodeType);
const listContracts = async (p: ProjectState) =>
  (await listJson(p, "contracts")).map(decodeContract);
function unique<T>(
  items: readonly T[],
  match: (x: T) => boolean,
  label: string,
): T | undefined {
  const hits = items.filter(match);
  if (hits.length > 1) {
    throw new ConflictError(`Duplicate design records: ${label}`);
  }
  return hits[0];
}
function options(raw: unknown, allowed: readonly string[]): TypeSetOptions {
  if (!isRecord(raw)) {
    throw new ValidationError("Design set options must be an object");
  }
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      throw new ValidationError(`Unknown design set option: ${key}`);
    }
  }
  if (raw.description !== undefined && typeof raw.description !== "string") {
    throw new ValidationError("Description must be a string");
  }
  if (raw.dryRun !== undefined && typeof raw.dryRun !== "boolean") {
    throw new ValidationError("dryRun must be a boolean");
  }
  return {
    description: raw.description as string | undefined,
    dryRun: (raw.dryRun ?? false) as boolean,
  };
}
async function revisioned(p: ProjectState, folder: string, id: string) {
  const file = idPath(path.join(p.dir, folder), id);
  await assertSafePath(p.dir, file);
  return readJson(file);
}
function nextVersion(current: number, changed: boolean): number {
  const version = current + (changed ? 1 : 0);
  if (!versionValid(version)) {
    throw new ValidationError("Design version exceeds supported integer range");
  }
  return version;
}
/** Both type and contract set share one checkout schema lock so impact reads
 * cannot interleave with another API schema version write. Not a Git-wide CAS. */
export function typeApi(p: SchemaRecordHost): TypeApi {
  return {
    list: () => listTypes(p),
    async get(name) {
      typeName(name);
      const t = unique(await listTypes(p), (x) => x.name === name, name);
      if (!t) throw new NotFoundError(`Type not found: ${name}`);
      return t;
    },
    async set(name, schema, rawOptions = {}) {
      typeName(name);
      const { description, dryRun } = options(rawOptions, [
        "description",
        "dryRun",
      ]);
      const normal = normalizeSchema(schema, name);
      return withLock(p, "design-schema", async () => {
        const all = await listTypes(p),
          found = unique(all, (x) => x.name === name, name),
          now = nowIso();
        if (!found) {
          const rec: StoredType & {
            version: number;
            history: TypeHistoryEntry[];
          } = {
            schemaVersion: 1,
            id: uuidv7(),
            name,
            version: 1,
            description: description ?? "",
            schema: normal,
            history: [],
            createdAt: now,
            updatedAt: now,
          };
          if (!dryRun) await writeJson(p, "types", rec, { create: true });
          return { ...rec, impact: summarise([], []) };
        }
        const { value, revision } = await revisioned(p, "types", found.id),
          current = decodeType(value);
        if (current.name !== name) {
          throw new ConflictError("Type identity changed while reading");
        }
        const changed =
            JSON.stringify(normal) !== JSON.stringify(current.schema),
          oldVersion = current.version ?? 1,
          version = nextVersion(oldVersion, changed);
        const rec: StoredType & {
          version: number;
          history: TypeHistoryEntry[];
        } = {
          ...current,
          version,
          schema: normal,
          description: description ?? current.description,
          history: changed
            ? [...(current.history ?? []), {
              version: oldVersion,
              schema: current.schema,
              updatedAt: current.updatedAt,
            }]
            : (current.history ?? []),
          updatedAt: now,
        };
        const typesBefore = new Map(all.map((x) => [x.name, x]));
        typesBefore.set(name, current);
        const typesAfter = new Map(typesBefore);
        typesAfter.set(name, rec);
        const changes: SchemaChange[] = [], consumers: AffectedConsumer[] = [];
        if (changed) {
          const tickets = await p.tickets.list({ limit: Infinity });
          for (const k of await listContracts(p)) {
            const c = [
              ...diffSchemas(k.input, k.input, {
                side: "input",
                typesBefore,
                typesAfter,
              }),
              ...diffSchemas(k.output, k.output, {
                side: "output",
                typesBefore,
                typesAfter,
              }),
            ].map((x) => ({ ...x, componentId: k.componentId }));
            changes.push(...c);
            consumers.push(
              ...affectedConsumers(tickets, k.componentId, c).map((x) => ({
                ...x,
                componentId: k.componentId,
              })),
            );
          }
        }
        if (!dryRun) {
          await writeJson(p, "types", rec, { expectedRevision: revision });
        }
        return { ...rec, impact: summarise(changes, consumers) };
      });
    },
  };
}
export function contractApi(p: SchemaRecordHost): ContractApi {
  return {
    list: () => listContracts(p),
    async get(ref) {
      const c = await p.components.resolve(ref),
        k = unique(await listContracts(p), (x) => x.componentId === c.id, c.id);
      if (!k) throw new NotFoundError(`No contract for ${ref}`);
      return k;
    },
    async set(ref, rawInput = {}) {
      const { description, dryRun } = options(rawInput, [
        "input",
        "output",
        "description",
        "dryRun",
      ]);
      return withLock(p, "design-schema", async () => {
        const comp = await p.components.resolve(ref),
          found = unique(
            await listContracts(p),
            (x) => x.componentId === comp.id,
            comp.id,
          ),
          now = nowIso();
        const existing = found
          ? await revisioned(p, "contracts", found.id)
          : null;
        const current = existing ? decodeContract(existing.value) : null;
        if (current && current.componentId !== comp.id) {
          throw new ConflictError("Contract identity changed while reading");
        }
        const next = {
          input: normalizeSchema(
            rawInput.input ?? current?.input ?? {},
            "input",
          ),
          output: normalizeSchema(
            rawInput.output ?? current?.output ?? "null",
            "output",
          ),
        };
        if (!current) {
          const rec: StoredContract & { history: ContractHistoryEntry[] } = {
            schemaVersion: 1,
            id: uuidv7(),
            componentId: comp.id,
            version: 1,
            description: description ?? "",
            ...next,
            history: [],
            createdAt: now,
            updatedAt: now,
          };
          if (!dryRun) await writeJson(p, "contracts", rec, { create: true });
          return { ...rec, impact: summarise([], []) };
        }
        const changed = JSON.stringify(next) !==
          JSON.stringify({ input: current.input, output: current.output });
        const types = new Map((await listTypes(p)).map((x) => [x.name, x])),
          ctx = { typesBefore: types, typesAfter: types };
        const changes = changed
          ? [
            ...diffSchemas(current.input, next.input, {
              ...ctx,
              side: "input",
            }),
            ...diffSchemas(current.output, next.output, {
              ...ctx,
              side: "output",
            }),
          ]
          : [];
        const rec: StoredContract & { history: ContractHistoryEntry[] } = {
          ...current,
          ...next,
          description: description ?? current.description,
          version: nextVersion(current.version, changed),
          history: changed
            ? [...(current.history ?? []), {
              version: current.version,
              input: current.input,
              output: current.output,
              updatedAt: current.updatedAt,
            }]
            : (current.history ?? []),
          updatedAt: now,
        };
        const consumers = affectedConsumers(
          await p.tickets.list({ limit: Infinity }),
          comp.id,
          changes,
        );
        if (!dryRun) {
          await writeJson(p, "contracts", rec, {
            expectedRevision: existing!.revision,
          });
        }
        return { ...rec, impact: summarise(changes, consumers) };
      });
    },
  };
}
