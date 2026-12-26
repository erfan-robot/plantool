import type { ScopedMutationRoute } from "./http-record-routes.ts";
import type { BlueprintExpectOptions, BlueprintSave } from "./blueprints.ts";
import type { ChecklistApplyOptions } from "./checklists.ts";
import { ValidationError } from "./errors.ts";
import { body, send } from "./http-transport.ts";

function text(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new ValidationError(`${label} must be text`);
  }
  return value;
}
function optionalText(value: unknown, label: string): string | undefined {
  return value === undefined ? undefined : text(value, label);
}
function optionalBool(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ValidationError(`${label} must be true or false`);
  }
  return value;
}
function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}
function blueprintSave(input: Record<string, unknown>): BlueprintSave {
  const { expects, template } = input;
  if (expects !== undefined && !Array.isArray(expects)) {
    throw new ValidationError("expects must be a list");
  }
  return {
    template: optionalText(template, "template"),
    expects: expects?.map((value) => {
      const e = record(value, "Blueprint expectation"), when = e.when;
      if (when !== undefined && when !== "leaf") {
        throw new ValidationError("when must be leaf");
      }
      return {
        field: text(e.field, "field"),
        hint: optionalText(e.hint, "hint"),
        optional: optionalBool(e.optional, "optional"),
        leaf: optionalBool(e.leaf, "leaf"),
        when,
      };
    }),
  };
}
function blueprintExpect(
  input: Record<string, unknown>,
): BlueprintExpectOptions {
  const type = input.type;
  if (
    type !== undefined && type !== "text" && type !== "list" &&
    type !== "number" && type !== "bool" && type !== "enum"
  ) throw new ValidationError("Invalid field type");
  if (input.values !== undefined && !Array.isArray(input.values)) {
    throw new ValidationError("values must be a list");
  }
  return {
    hint: optionalText(input.hint, "hint"),
    optional: optionalBool(input.optional, "optional"),
    leaf: optionalBool(input.leaf, "leaf"),
    before: optionalText(input.before, "before"),
    type,
    values: input.values,
    label: optionalText(input.label, "label"),
  };
}
function checklistApply(input: Record<string, unknown>): ChecklistApplyOptions {
  const { only } = input;
  if (
    only !== undefined &&
    (!Array.isArray(only) || !only.every((x) => typeof x === "string"))
  ) throw new ValidationError("only must be a list of item IDs");
  return {
    only,
    includeOptional: optionalBool(input.includeOptional, "includeOptional"),
    dryRun: optionalBool(input.dryRun, "dryRun"),
  };
}
function nullableNote(value: unknown, label: string): string | null {
  return value === null ? null : text(value === undefined ? "" : value, label);
}
export async function dispatchMethodRoute(
  { method, pathname, context, res, req }: ScopedMutationRoute,
): Promise<boolean> {
  const { blueprints, checklists } = context.project;
  let m = /^\/api\/tickets\/([A-Za-z0-9-]+)\/blueprint$/.exec(pathname);
  if (m && method === "GET") {
    send(res, 200, await blueprints.expected(m[1]));
    return true;
  }
  if (pathname === "/api/blueprints" && method === "GET") {
    send(res, 200, await blueprints.list());
    return true;
  }
  m = /^\/api\/blueprints\/([a-z]+)(\/expect)?$/.exec(pathname);
  if (m) {
    const kind = m[1];
    if (!m[2] && method === "GET") {
      send(res, 200, await blueprints.describe(kind));
      return true;
    }
    if (!m[2] && method === "PUT") {
      send(
        res,
        200,
        await blueprints.save(kind, blueprintSave(await body(req))),
      );
      return true;
    }
    if (!m[2] && method === "DELETE") {
      send(res, 200, await blueprints.reset(kind));
      return true;
    }
    if (m[2] && method === "POST") {
      const input = await body(req);
      send(
        res,
        200,
        await blueprints.expect(
          kind,
          text(input.field, "field"),
          blueprintExpect(input),
        ),
      );
      return true;
    }
  }
  if (pathname === "/api/checklists" && method === "GET") {
    send(res, 200, await checklists.list());
    return true;
  }
  m = /^\/api\/tickets\/([A-Za-z0-9-]+)\/checklist(\/skip)?$/.exec(pathname);
  if (m) {
    const ref = m[1];
    if (!m[2] && method === "GET") {
      const coverage = await checklists.coverage(ref);
      send(res, 200, {
        coverage,
        suggestions: coverage.checklist ? [] : await checklists.suggest(ref),
        checklists: coverage.checklist ? [] : await checklists.list(),
      });
      return true;
    }
    if (!m[2] && method === "POST") {
      const input = await body(req), options = checklistApply(input);
      const r = await checklists.apply(
        ref,
        text(input.name, "Checklist name"),
        options,
      );
      send(res, options.dryRun ? 200 : 201, r);
      return true;
    }
    if (!m[2] && method === "DELETE") {
      await checklists.detach(ref);
      send(res, 200, { detached: true });
      return true;
    }
    if (m[2] && method === "POST") {
      const input = await body(req);
      send(
        res,
        200,
        await checklists.skip(
          ref,
          text(input.item, "Checklist item"),
          nullableNote(input.reason, "reason"),
        ),
      );
      return true;
    }
  }
  m = /^\/api\/tickets\/([A-Za-z0-9-]+)\/checklist\/answer$/.exec(pathname);
  if (m && method === "POST") {
    const input = await body(req);
    send(
      res,
      200,
      await checklists.answer(
        m[1],
        text(input.item, "Checklist item"),
        nullableNote(input.note, "note"),
      ),
    );
    return true;
  }
  return false;
}
